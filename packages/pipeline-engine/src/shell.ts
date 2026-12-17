import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { isAbsolute, resolve } from 'path'
import { fileURLToPath } from 'url'
import type { ShellPolicySpec } from '@ai-worker/shared'

/** The runner imports this built module. Vitest executes the TypeScript source, so the dist file is the fallback. */
function uiCheckModule(): string | undefined {
  const beside = fileURLToPath(new URL('./ui-check.js', import.meta.url))
  if (existsSync(beside)) return beside
  const built = fileURLToPath(new URL('../dist/ui-check.js', import.meta.url))
  if (existsSync(built)) return built
  return undefined
}

/**
 * The "shell" hand: an agent writes ```run blocks (one command per line); the engine runs
 * each command in the pack's working folder if it matches the pack's allowlist, then shows
 * the agent the output so it can continue. No shell is involved: commands are split into
 * arguments and spawned directly, and shell metacharacters are refused outright.
 */
export interface ShellPolicy {
  cwd: string
  allow: RegExp[]
  timeoutMs: number
  maxTurns: number
}

export interface CommandResult {
  cmd: string
  code: number | null
  output: string
  refused?: string
}

const META = /[;&|<>`$\r\n]|%[a-z_]+%/i
const MAX_OUTPUT = 6000

export function shellPolicy(spec: ShellPolicySpec, projectRoot: string): ShellPolicy {
  return {
    cwd: isAbsolute(spec.cwd) ? spec.cwd : resolve(projectRoot, spec.cwd),
    allow: spec.allow.map((r) => new RegExp(`^(?:${r})$`)),
    timeoutMs: (spec.timeoutSec ?? 600) * 1000,
    maxTurns: spec.maxTurns ?? 6,
  }
}

/** Commands in ```run blocks, one per non-empty line (lines starting with # are comments). */
export function extractRuns(output: string): string[] {
  const out: string[] = []
  for (const m of output.matchAll(/```run[^\n]*\n([\s\S]*?)```/g)) {
    for (const line of m[1].split('\n')) {
      const l = line.trim()
      if (l && !l.startsWith('#')) out.push(l)
    }
  }
  return out
}

/** Split on spaces, honouring "double" and 'single' quotes. */
export function splitArgs(cmd: string): string[] {
  const args: string[] = []
  let cur = '', quote = '', has = false
  for (const ch of cmd) {
    if (quote) { if (ch === quote) quote = ''; else cur += ch }
    else if (ch === '"' || ch === "'") { quote = ch; has = true }
    else if (/\s/.test(ch)) { if (cur || has) args.push(cur); cur = ''; has = false }
    else cur += ch
  }
  if (quote) throw new Error('unclosed quote')
  if (cur || has) args.push(cur)
  return args
}

/** Why a command may not run, or null when it may. */
export function refuseReason(cmd: string, policy: ShellPolicy): string | null {
  if (META.test(cmd)) return 'shell operators (; & | < > ` $ %VAR%) are not allowed: run one plain command per line'
  if (!policy.allow.some((r) => r.test(cmd))) return 'not on this trade\'s command allowlist'
  return null
}

export function runCommand(cmd: string, policy: ShellPolicy, vars: Record<string, string> = {}, track?: (kill: () => void) => void): Promise<CommandResult> {
  const why = refuseReason(cmd, policy)
  if (why) return Promise.resolve({ cmd, code: null, output: '', refused: why })
  let argv: string[]
  try {
    argv = splitArgs(cmd).map((a) => a.replace(/\{(\w+)\}/g, (all, k: string) => vars[k] ?? all))
  } catch (e) {
    return Promise.resolve({ cmd, code: null, output: '', refused: (e as Error).message })
  }
  // npm/npx/pnpm are .cmd files on Windows and need cmd.exe; metacharacters were refused above
  const viaCmd = process.platform === 'win32' && /^(npm|npx|pnpm)$/i.test(argv[0])
  return new Promise((done) => {
    let out = ''
    const uiCheck = uiCheckModule()
    const child = spawn(argv[0], argv.slice(1), {
      cwd: policy.cwd, windowsHide: true, shell: viaCmd,
      env: { ...process.env, FORCE_COLOR: '0', ...(uiCheck ? { AI_WORKER_UI_CHECK: uiCheck } : {}) },
    })
    track?.(() => { if (child.exitCode === null && !child.killed) child.kill('SIGTERM') })
    const add = (b: Buffer) => { out += b.toString('utf8'); if (out.length > 4 * MAX_OUTPUT) out = out.slice(-2 * MAX_OUTPUT) }
    child.stdout.on('data', add)
    child.stderr.on('data', add)
    const timer = setTimeout(() => { out += `\n(stopped after ${policy.timeoutMs / 1000}s)`; child.kill() }, policy.timeoutMs)
    child.on('error', (e) => { clearTimeout(timer); done({ cmd, code: null, output: String(e.message) }) })
    child.on('close', (code) => {
      clearTimeout(timer)
      // eslint-disable-next-line no-control-regex
      const clean = out.replace(/\x1b\[[0-9;]*m/g, '').trim()
      done({ cmd, code, output: clean.length > MAX_OUTPUT ? '…' + clean.slice(-MAX_OUTPUT) : clean })
    })
  })
}

export function formatResults(results: CommandResult[]): string {
  return results.map((r) => r.refused
    ? `$ ${r.cmd}\n(REFUSED: ${r.refused})`
    : `$ ${r.cmd}\n(exit ${r.code})\n${r.output || '(no output)'}`).join('\n\n')
}
