import { spawn } from 'child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'
import { sessionCwd, sessionIdOf, type CliCall } from '../cli-call.js'
import { trackModelProcess } from './live-process.js'

/**
 * Codex through the locally installed Codex CLI (`codex exec`), using the ChatGPT
 * login instead of an API key. Model ids: codex-cli/gpt-6-luna, codex-cli/gpt-5.6-luna,
 * or codex-cli/<model id from `codex debug models`>.
 *
 * A plain completion: built-in tools are disabled, the sandbox is read-only, and the
 * working directory is a fresh temp folder. User config and MCP servers are not loaded.
 * Screenshots are written to temp files and passed with -i.
 */
export const codexCliProvider = {
  providerName: 'codex-cli' as const,
  async complete(model: string, messages: LLMMessage[], call?: CliCall): Promise<LLMResponse> {
    const dir = mkdtempSync(join(tmpdir(), 'ai-worker-codex-'))
    if (call?.cwd) mkdirSync(call.cwd, { recursive: true })
    try {
      const { args, stdin, images } = buildCodexCliCall(model, messages, dir, call)
      for (let i = 0; i < images.length; i++) {
        const img = images[i]
        const ext = EXT[img.mediaType] ?? 'png'
        const file = join(dir, `img-${i}.${ext}`)
        writeFileSync(file, Buffer.from(img.data, 'base64'))
        const at = args.lastIndexOf('-')
        args.splice(at, 0, '-i', file)
      }
      const out = await runCli(process.env.CODEX_CLI_PATH || 'codex', args, stdin)
      const parsed = parseCodexCliOutput(out)
      const sessionId = parsed.sessionId || sessionIdOf(call?.resumeSessionId) || sessionIdOf(call?.newSessionId)
      return sessionId ? { ...parsed, sessionId } : parsed
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** Built-in Codex tools. Leaving these on makes exec edit files and run shell commands. */
const DISABLED_FEATURES = [
  'shell_tool', 'unified_exec', 'web_search_request', 'browser_use', 'computer_use', 'multi_agent', 'goals', 'view_image',
]

export function buildCodexCliCall(model: string, messages: LLMMessage[], cwd = tmpdir(), call?: CliCall): { args: string[]; stdin: string; images: NonNullable<LLMMessage['images']> } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const chat = messages.filter((m) => m.role !== 'system')
  const last = chat[chat.length - 1]
  const earlier = chat.slice(0, -1).map((m) => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n')
  const text = (system ? `Follow these instructions:\n${system}\n\n` : '')
    + (earlier ? `Conversation so far:\n${earlier}\n\n` : '')
    + (last?.content ?? '')
  const id = model.replace(/^codex-cli\/?/, '')
  const resume = sessionIdOf(call?.resumeSessionId)
  const fresh = sessionIdOf(call?.newSessionId)
  const work = sessionCwd(call?.cwd, cwd)
  const args = [
    'exec',
    ...(resume ? ['resume', resume, '--all'] : []),
    '--json',
    '--color', 'never',
    ...(resume || fresh ? [] : ['--ephemeral']),
    '--skip-git-repo-check',
    '--ignore-user-config',
    '--ignore-rules',
    '--sandbox', 'read-only',
    '-C', work,
    '-m', !id || id === 'default' ? 'gpt-6-luna' : id,
    ...DISABLED_FEATURES.flatMap((f) => ['--disable', f]),
    '-',
  ]
  return { args, stdin: text, images: last?.images ?? [] }
}

export function parseCodexCliOutput(stdout: string): LLMResponse {
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim().startsWith('{'))
  let text = ''
  let usage = 0
  let failed = ''
  let sessionId: string | undefined
  for (const line of lines) {
    let j: any
    try { j = JSON.parse(line) } catch { continue }
    sessionId = sessionIdOf(j.thread_id) || sessionIdOf(j.session_id) || sessionIdOf(j.sessionId) || sessionId
    if (j.type === 'error') failed = String(j.message || j.error || 'error')
    if (j.type === 'turn.failed') failed = String(j.error?.message || j.message || 'turn failed')
    if (j.type === 'item.completed' && j.item?.type === 'agent_message') text = String(j.item.text ?? '')
    if (j.type === 'turn.completed') {
      const u = j.usage ?? {}
      const n = (v: unknown) => Number(v ?? 0)
      usage = n(u.input_tokens) + n(u.cached_input_tokens) + n(u.output_tokens) + n(u.reasoning_output_tokens)
    }
  }
  if (failed) throw new Error(`codex CLI: ${failed}`)
  if (!text) throw new Error(`codex CLI returned no result. Output: ${stdout.slice(-300)}`)
  return sessionId ? { content: text, tokensUsed: usage, sessionId } : { content: text, tokensUsed: usage }
}

function runCli(cmd: string, args: string[], stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }
    if (!process.env.CODEX_CLI_USE_ENV_KEY) {
      delete env.OPENAI_API_KEY
      delete env.CODEX_API_KEY
    }
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env })
    trackModelProcess(child)
    let out = '', err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => reject(new Error(
      (e as NodeJS.ErrnoException).code === 'ENOENT'
        ? 'codex CLI not found. Install Codex and run "codex login" once, or set CODEX_CLI_PATH.'
        : e.message)))
    child.on('close', (code) => {
      if (code === 0 || out.includes('"type":"turn.completed"')) resolve(out)
      else reject(new Error(`codex CLI exited ${code}: ${(err || out).slice(-400)}`))
    })
    child.stdin.end(stdin)
  })
}
