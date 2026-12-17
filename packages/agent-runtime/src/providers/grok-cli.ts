import { spawn } from 'child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'
import { sessionCwd, sessionIdOf, type CliCall } from '../cli-call.js'
import { trackModelProcess } from './live-process.js'

/**
 * Grok through the locally installed Grok CLI (`grok -p`), using the grok.com login
 * instead of an API key. Model ids: grok-cli/grok-4.7, grok-cli/grok-4.7-build-fast,
 * or grok-cli/<model id from `grok models`>.
 *
 * A plain completion: plan mode is off (it starts the Grok Build agent and its tools)
 * and every built-in tool is disallowed. A max of one turn stops the run at
 * "max turns reached" as soon as the model tries a tool, before it can write the
 * answer, so a few turns are allowed for that recovery.
 * Screenshots are written to temp files and passed with --image.
 */
export const grokCliProvider = {
  providerName: 'grok-cli' as const,
  async complete(model: string, messages: LLMMessage[], call?: CliCall): Promise<LLMResponse> {
    if (call?.cwd) mkdirSync(call.cwd, { recursive: true })
    const { args, stdin, images } = buildGrokCliCall(model, messages, call)
    const dir = images.length ? mkdtempSync(join(tmpdir(), 'ai-worker-grok-')) : ''
    try {
      for (let i = 0; i < images.length; i++) {
        const img = images[i]
        const ext = EXT[img.mediaType] ?? 'png'
        const file = join(dir, `img-${i}.${ext}`)
        writeFileSync(file, Buffer.from(img.data, 'base64'))
        const at = args.lastIndexOf('-p')
        args.splice(at, 0, '--image', file)
      }
      const out = await runCli(process.env.GROK_CLI_PATH || 'grok', args, stdin)
      return withSession(parseGrokCliOutput(out), call)
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  },
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** Built-in Grok tools. An empty `--tools` does not remove these; plan mode turns them on. */
const BUILTIN_TOOLS = [
  'run_terminal_command', 'read_file', 'search_replace', 'list_dir', 'grep', 'write',
  'kill_command_or_subagent', 'todo_write', 'get_command_or_subagent_output',
  'scheduler_create', 'scheduler_delete', 'scheduler_list', 'monitor',
  'search_tool', 'use_tool', 'workflow', 'enter_plan_mode', 'exit_plan_mode',
  'ask_user_question', 'send_feedback', 'image_gen', 'image_edit', 'image_to_video', 'reference_to_video',
].join(',')

export function buildGrokCliCall(model: string, messages: LLMMessage[], call?: CliCall): { args: string[]; stdin: string; images: NonNullable<LLMMessage['images']> } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const chat = messages.filter((m) => m.role !== 'system')
  const last = chat[chat.length - 1]
  const earlier = chat.slice(0, -1).map((m) => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n')
  const text = (earlier ? `Conversation so far:\n${earlier}\n\n` : '') + (last?.content ?? '')
  const id = model.replace(/^grok-cli\/?/, '')
  const resume = sessionIdOf(call?.resumeSessionId)
  const fresh = sessionIdOf(call?.newSessionId)
  const args = [
    '--output-format', 'stream-json',
    '--model', !id || id === 'default' ? 'grok-4.7' : id,
    '--max-turns', '4',
    '--no-subagents',
    '--no-plan',
    '--disable-web-search',
    '--no-memory',
    '--verbatim',
    '--disallowed-tools', BUILTIN_TOOLS,
    '--cwd', sessionCwd(call?.cwd, tmpdir()),
    ...(resume ? ['--resume', resume] : fresh ? ['--session-id', fresh] : []),
    ...(system ? ['--system-prompt-override', system] : []),
    '-p',
  ]
  return { args, stdin: text, images: last?.images ?? [] }
}

export function parseGrokCliOutput(stdout: string): LLMResponse {
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim().startsWith('{'))
  let sessionId: string | undefined
  for (const line of lines) {
    try {
      const j = JSON.parse(line)
      sessionId = sessionIdOf(j.session_id) || sessionIdOf(j.sessionId) || sessionId
    } catch { /* the result loop reports a bad line */ }
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    let j: any
    try { j = JSON.parse(lines[i]) } catch { continue }
    if (j.type !== 'result') continue
    if (j.is_error || j.subtype !== 'success') {
      throw new Error(`grok CLI: ${j.result || j.subtype || 'error'}`)
    }
    const u = j.usage ?? {}
    const n = (a: unknown, b: unknown) => Number(a ?? b ?? 0)
    const parsed: LLMResponse = {
      content: String(j.result ?? ''),
      tokensUsed: n(u.input_tokens, u.inputTokens) + n(u.output_tokens, u.outputTokens)
        + n(u.cache_creation_input_tokens, u.cacheWriteTokens) + n(u.cache_read_input_tokens, u.cacheReadTokens)
        + n(u.reasoning_tokens, u.reasoningTokens),
    }
    return sessionId ? { ...parsed, sessionId } : parsed
  }
  throw new Error(`grok CLI returned no result. Output: ${stdout.slice(-300)}`)
}

function withSession(parsed: LLMResponse, call?: CliCall): LLMResponse {
  const sessionId = parsed.sessionId || sessionIdOf(call?.resumeSessionId) || sessionIdOf(call?.newSessionId)
  return sessionId ? { ...parsed, sessionId } : parsed
}

function runCli(cmd: string, args: string[], stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }
    if (!process.env.GROK_CLI_USE_ENV_KEY) delete env.XAI_API_KEY
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env })
    trackModelProcess(child)
    let out = '', err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => reject(new Error(
      (e as NodeJS.ErrnoException).code === 'ENOENT'
        ? 'grok CLI not found. Install Grok and run "grok login" once, or set GROK_CLI_PATH.'
        : e.message)))
    child.on('close', (code) => {
      if (code === 0 || out.includes('"type":"result"')) resolve(out)
      else reject(new Error(`grok CLI exited ${code}: ${(err || out).slice(-400)}`))
    })
    child.stdin.end(stdin)
  })
}
