import { describe, expect, it, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { listSessions, resetSession, resumeSession, saveSession, sessionHome } from './cli-sessions.js'

const ID = '11111111-1111-4111-8111-111111111111'

describe('cli sessions', () => {
  let root: string
  afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }) })

  it('resumes only in the same project directory', () => {
    root = mkdtempSync(join(tmpdir(), 'aiw-sess-'))
    const dir = join(root, '.ai-worker')
    const project = join(root, 'app')
    saveSession(dir, { agentId: 'coder', provider: 'grok-cli', cwd: project, sessionId: ID })
    expect(resumeSession(dir, 'coder', 'grok-cli', project)).toBe(ID)
    expect(resumeSession(dir, 'coder', 'grok-cli', join(root, 'other'))).toBeUndefined()
    expect(resumeSession(dir, 'coder', 'claude-cli', project)).toBeUndefined()
    expect(listSessions(dir, project)).toEqual([{ agentId: 'coder', provider: 'grok-cli' }])
    saveSession(dir, { agentId: 'coder', provider: 'grok-cli', cwd: project, sessionId: 'not-a-uuid' })
    expect(resumeSession(dir, 'coder', 'grok-cli', project)).toBe(ID)
    expect(resetSession(dir, 'coder')).toBe(1)
    expect(resumeSession(dir, 'coder', 'grok-cli', project)).toBeUndefined()
  })

  it('makes an empty home folder and refuses a bad agent id', () => {
    root = mkdtempSync(join(tmpdir(), 'aiw-sess-'))
    const home = sessionHome(root, 'codex-cli', 'tester')
    expect(home).toContain(`${join('cli-home', 'codex-cli', 'tester')}`)
    expect(() => sessionHome(root, 'codex-cli', '../etc')).toThrow(/agent/)
  })
})
