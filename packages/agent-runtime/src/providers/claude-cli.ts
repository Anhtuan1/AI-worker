import { spawn } from 'child_process'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'
import { tmpdir } from 'os'
import { sessionCwd, sessionIdOf, type CliCall } from '../cli-call.js'
import { trackModelProcess } from './live-process.js'

/**
 * Claude through the locally installed Claude Code CLI (`claude -p`), using the user's
 * Claude login/subscription instead of an API key. Model ids: claude-cli/sonnet,
 * claude-cli/opus, claude-cli/haiku, or claude-cli/<full model id>.
 *
 * Runs headless with no tools and no saved session: the CLI is used as a plain model.
 * Images (screenshots) are sent as base64 content blocks over stream-json input.
 */
export const claudeCliProvider = {
  providerName: 'claude-cli' as const,
  async complete(model: string, messages: LLMMessage[], call?: CliCall): Promise<LLMResponse> {
    const { args, stdin } = buildClaudeCliCall(model, messages, call)
    // Not the server's own folder: the model would take it for the project (it has no tools to look anyway)
    const out = await runCli(process.env.CLAUDE_CLI_PATH || 'claude', args, stdin, sessionCwd(call?.cwd, tmpdir()))
    const parsed = parseClaudeCliOutput(out)
    const sessionId = parsed.sessionId || sessionIdOf(call?.resumeSessionId) || sessionIdOf(call?.newSessionId)
    return sessionId ? { ...parsed, sessionId } : parsed
  },
}

export function buildClaudeCliCall(model: string, messages: LLMMessage[], call?: CliCall): { args: string[]; stdin: string } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const chat = messages.filter((m) => m.role !== 'system')
  const last = chat[chat.length - 1]
  // Earlier turns are folded into the prompt: each CLI call is a fresh, stateless session
  const earlier = chat.slice(0, -1).map((m) => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n')
  const text = (earlier ? `Conversation so far:\n${earlier}\n\n` : '') + (last?.content ?? '')
  const content: unknown[] = [
    ...(last?.images ?? []).map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } })),
    { type: 'text', text },
  ]
  const resume = sessionIdOf(call?.resumeSessionId)
  const fresh = sessionIdOf(call?.newSessionId)
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', model.replace(/^claude-cli\//, '') || 'sonnet',
    '--tools', '',
    ...(resume || fresh ? [] : ['--no-session-persistence']),
    '--setting-sources', '',
    ...(resume ? ['--resume', resume] : fresh ? ['--session-id', fresh] : []),
    ...(system ? ['--system-prompt', system] : []),
  ]
  const stdin = JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n'
  return { args, stdin }
}

export function parseClaudeCliOutput(stdout: string): LLMResponse {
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
      throw new Error(`claude CLI: ${j.result || j.subtype || 'error'}${j.api_error_status ? ` (HTTP ${j.api_error_status})` : ''}`)
    }
    const u = j.usage ?? {}
    const parsed: LLMResponse = {
      content: String(j.result ?? ''),
      tokensUsed: (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
    }
    return sessionId ? { ...parsed, sessionId } : parsed
  }
  throw new Error(`claude CLI returned no result. Output: ${stdout.slice(-300)}`)
}

function runCli(cmd: string, args: string[], stdin: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // Use the CLI's own login: API-key variables loaded from .env (often placeholders) would override it
    const env = { ...process.env }
    if (!process.env.CLAUDE_CLI_USE_ENV_KEY) {
      for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']) delete env[k]
    }
    const child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env })
    trackModelProcess(child)
    let out = '', err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => reject(new Error(
      (e as NodeJS.ErrnoException).code === 'ENOENT'
        ? 'claude CLI not found. Install Claude Code and run "claude" once to log in, or set CLAUDE_CLI_PATH.'
        : e.message)))
    child.on('close', (code) => {
      if (code === 0 || out.includes('"type":"result"')) resolve(out)
      else reject(new Error(`claude CLI exited ${code}: ${(err || out).slice(-400)}`))
    })
    child.stdin.end(stdin)
  })
}
