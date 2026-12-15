// Sign-in for the dashboard: CLI login opens on this computer; API keys go into .env and are never returned.
import { spawn } from 'child_process'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'fs'
import { resolve } from 'path'
import { fileURLToPath } from 'url'
import { claudeCliInstalled, codexCliInstalled, grokCliInstalled } from '@ai-worker/agent-runtime'

/** Provider id → the one env var the dashboard may write. */
export const PROVIDER_SECRET: Record<string, string> = {
  deepseek: 'DEEPSEEK_API_KEY',
  xai: 'XAI_API_KEY',
  'ai-proxy': 'AI_PROXY_BASE_URL',
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GOOGLE_API_KEY',
}

const ALLOWED = new Set(Object.values(PROVIDER_SECRET))

/** `.env` next to the AI-Worker repo (same file the CLI loads). `src/` and bundled `dist/` are both three levels down. */
export function workerEnvFile(): string {
  return resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '.env')
}

function envLine(name: string, value: string): string {
  if (/[\s#"'\\]/.test(value)) return `${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  return `${name}=${value}`
}

/** Write allowed env vars in one pass. Values are not included in the error text. */
export function writeEnvVars(updates: Record<string, string>, allow: Set<string>, file = workerEnvFile()): void {
  const entries = Object.entries(updates)
  if (!entries.length) throw new Error('Paste a key first')
  for (const [name, value] of entries) {
    if (!allow.has(name)) throw new Error('This value cannot be saved')
    const v = value.trim()
    if (!v) throw new Error('Paste a key first')
    if (v.length > 2000) throw new Error('That value is too long')
    if (/[\r\n\0]/.test(v)) throw new Error('The key cannot contain a new line')
    updates[name] = v
  }
  let body = (existsSync(file) ? readFileSync(file, 'utf8') : '').replace(/\s*$/, '')
  for (const [name, value] of Object.entries(updates)) {
    const line = new RegExp(`^${name}=.*$`, 'm')
    const next = envLine(name, value)
    body = line.test(body) ? body.replace(line, next) : `${body}${body ? '\n' : ''}${next}`
    process.env[name] = value
  }
  writeFileSync(file, body + '\n', { mode: 0o600 })
  try { chmodSync(file, 0o600) } catch { /* Windows may refuse the mode */ }
}

/** Write one allowed env var. The value is not included in the error text. */
export function saveEnvSecret(name: string, value: string, file = workerEnvFile()): void {
  if (!ALLOWED.has(name)) throw new Error('This AI does not use a key')
  writeEnvVars({ [name]: value }, ALLOWED, file)
}

const LOGIN: Record<string, { bin: string; pathEnv: string; args: string[]; installed: () => boolean; missing: string }> = {
  'claude-cli': {
    bin: 'claude', pathEnv: 'CLAUDE_CLI_PATH', args: ['auth', 'login'], installed: claudeCliInstalled,
    missing: 'Claude CLI is not installed. Install Claude Code, then sign in.',
  },
  'grok-cli': {
    bin: 'grok', pathEnv: 'GROK_CLI_PATH', args: ['login', '--oauth'], installed: grokCliInstalled,
    missing: 'Grok CLI is not installed. Install Grok, then sign in.',
  },
  'codex-cli': {
    bin: 'codex', pathEnv: 'CODEX_CLI_PATH', args: ['login'], installed: codexCliInstalled,
    missing: 'Codex CLI is not installed. Install Codex, then sign in.',
  },
}

/** Open the provider's own sign-in on this computer. Does not wait for it to finish. */
export function startProviderLogin(id: string): Promise<{ message: string }> {
  const spec = LOGIN[id]
  if (!spec) return Promise.reject(new Error('This AI uses a key. Paste it and click Save key.'))
  if (!spec.installed()) return Promise.reject(new Error(spec.missing))
  const cmd = process.env[spec.pathEnv] || spec.bin
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, spec.args, { detached: true, stdio: 'ignore', windowsHide: true })
    const done = (err?: Error) => {
      clearTimeout(timer)
      if (err) reject(err)
      else { child.unref(); resolve({ message: 'A sign-in window opened on this computer. Finish it there, then click Refresh.' }) }
    }
    const timer = setTimeout(() => done(), 500)
    child.on('error', (e) => done(new Error(
      (e as NodeJS.ErrnoException).code === 'ENOENT' ? spec.missing : e.message,
    )))
  })
}
