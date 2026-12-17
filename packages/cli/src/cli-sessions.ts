// Saved CLI session per agent and provider. Resume only when the project directory is unchanged.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { sessionIdOf } from '@ai-worker/agent-runtime'

export interface CliSession {
  agentId: string
  provider: string
  cwd: string
  sessionId: string
}

const AGENT = /^[a-z0-9][a-z0-9-]{0,60}$/
const PROVIDER = /^(grok-cli|claude-cli|codex-cli)$/

function fileOf(configDir: string): string { return join(configDir, 'cli-sessions.json') }

function norm(cwd: string): string {
  return resolve(cwd).replace(/[\\/]+$/, '')
}

function load(configDir: string): CliSession[] {
  try {
    const raw = JSON.parse(readFileSync(fileOf(configDir), 'utf8')) as { sessions?: unknown }
    const list = Array.isArray(raw) ? raw : raw.sessions
    if (!Array.isArray(list)) return []
    return list.filter((s): s is CliSession => {
      const row = s as CliSession
      return !!row && AGENT.test(row.agentId) && PROVIDER.test(row.provider) && typeof row.cwd === 'string' && !!sessionIdOf(row.sessionId)
    })
  } catch { return [] }
}

function save(configDir: string, sessions: CliSession[]): void {
  mkdirSync(configDir, { recursive: true })
  writeFileSync(fileOf(configDir), JSON.stringify({ sessions: sessions.slice(-100) }, null, 2) + '\n')
}

export function resumeSession(configDir: string, agentId: string, provider: string, cwd: string): string | undefined {
  const row = load(configDir).find((s) => s.agentId === agentId && s.provider === provider && norm(s.cwd) === norm(cwd))
  return row ? sessionIdOf(row.sessionId) : undefined
}

export function saveSession(configDir: string, row: CliSession): void {
  const sessionId = sessionIdOf(row.sessionId)
  if (!sessionId || !AGENT.test(row.agentId) || !PROVIDER.test(row.provider)) return
  const next = load(configDir).filter((s) => !(s.agentId === row.agentId && s.provider === row.provider))
  next.push({ agentId: row.agentId, provider: row.provider, cwd: norm(row.cwd), sessionId })
  save(configDir, next)
}

/** Drop a saved session. Omit the agent to drop every session in this project. */
export function resetSession(configDir: string, agentId?: string, provider?: string): number {
  const prev = load(configDir)
  const next = prev.filter((s) => {
    if (!agentId) return false
    if (s.agentId !== agentId) return true
    if (!provider) return false
    return s.provider !== provider
  })
  save(configDir, next)
  return prev.length - next.length
}

export function listSessions(configDir: string, cwd: string): Array<{ agentId: string; provider: string }> {
  return load(configDir).filter((s) => norm(s.cwd) === norm(cwd)).map(({ agentId, provider }) => ({ agentId, provider }))
}

/** Empty folder used as the CLI working directory. Not the project source tree. */
export function sessionHome(configDir: string, provider: string, agentId: string): string {
  if (!AGENT.test(agentId) || !PROVIDER.test(provider)) throw new Error('No session folder for this agent')
  const dir = join(configDir, 'cli-home', provider, agentId)
  mkdirSync(dir, { recursive: true })
  return dir
}

export function sessionHook(configDir: string, projectCwd: string) {
  return {
    resume: (agentId: string, provider: string) => resumeSession(configDir, agentId, provider, projectCwd),
    save: (agentId: string, provider: string, sessionId: string) => saveSession(configDir, { agentId, provider, cwd: projectCwd, sessionId }),
    forget: (agentId: string, provider: string) => { resetSession(configDir, agentId, provider) },
    home: (agentId: string, provider: string) => sessionHome(configDir, provider, agentId),
  }
}

export function sessionsFileExists(configDir: string): boolean {
  return existsSync(fileOf(configDir))
}
