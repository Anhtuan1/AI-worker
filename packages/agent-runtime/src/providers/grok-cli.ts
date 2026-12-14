import { spawn } from 'child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

/**
 * Grok through the locally installed Grok CLI (`grok -p`), using the grok.com login
 * instead of an API key. Model ids: grok-cli/grok-4.7, grok-cli/grok-4.7-build-fast,
 * or grok-cli/<model id from `grok models`>.
 *
 * One headless turn, no tools, no memory, plan permission so the CLI cannot edit the repo.
 * Screenshots are written to temp files and passed with --image.
 */
export const grokCliProvider = {
  providerName: 'grok-cli' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const { args, stdin, images } = buildGrokCliCall(model, messages)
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
      return parseGrokCliOutput(out)
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  },
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

export function buildGrokCliCall(model: string, messages: LLMMessage[]): { args: string[]; stdin: string; images: NonNullable<LLMMessage['images']> } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const chat = messages.filter((m) => m.role !== 'system')
  const last = chat[chat.length - 1]
  const earlier = chat.slice(0, -1).map((m) => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n')
  const text = (earlier ? `Conversation so far:\n${earlier}\n\n` : '') + (last?.content ?? '')
  const id = model.replace(/^grok-cli\/?/, '')
  const args = [
    '--output-format', 'stream-json',
    '--model', !id || id === 'default' ? 'grok-4.7' : id,
    '--max-turns', '1',
    '--no-subagents',
    '--disable-web-search',
    '--no-memory',
    '--tools', '',
    '--permission-mode', 'plan',
    '--cwd', tmpdir(),
    ...(system ? ['--system-prompt-override', system] : []),
    '-p',
  ]
  return { args, stdin: text, images: last?.images ?? [] }
}

export function parseGrokCliOutput(stdout: string): LLMResponse {
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim().startsWith('{'))
  for (let i = lines.length - 1; i >= 0; i--) {
    let j: any
    try { j = JSON.parse(lines[i]) } catch { continue }
    if (j.type !== 'result') continue
    if (j.is_error || j.subtype !== 'success') {
      throw new Error(`grok CLI: ${j.result || j.subtype || 'error'}`)
    }
    const u = j.usage ?? {}
    const n = (a: unknown, b: unknown) => Number(a ?? b ?? 0)
    return {
      content: String(j.result ?? ''),
      tokensUsed: n(u.input_tokens, u.inputTokens) + n(u.output_tokens, u.outputTokens)
        + n(u.cache_creation_input_tokens, u.cacheWriteTokens) + n(u.cache_read_input_tokens, u.cacheReadTokens)
        + n(u.reasoning_tokens, u.reasoningTokens),
    }
  }
  throw new Error(`grok CLI returned no result. Output: ${stdout.slice(-300)}`)
}

function runCli(cmd: string, args: string[], stdin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }
    if (!process.env.GROK_CLI_USE_ENV_KEY) delete env.XAI_API_KEY
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env })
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
