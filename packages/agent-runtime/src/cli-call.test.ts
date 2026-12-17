import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { sessionCwd } from './cli-call.js'
import { buildClaudeCliCall } from './providers/claude-cli.js'

describe('sessionCwd', () => {
  it('keeps absolute POSIX and Windows folders', () => {
    expect(sessionCwd('/home/a/.ai-worker/cli-home/claude-cli/coder', '/tmp')).toBe('/home/a/.ai-worker/cli-home/claude-cli/coder')
    expect(sessionCwd('C:\\p\\.ai-worker\\cli-home\\claude-cli\\coder', 'T')).toBe('C:\\p\\.ai-worker\\cli-home\\claude-cli\\coder')
    expect(sessionCwd('d:/p/x', 'T')).toBe('d:/p/x')
  })
  it('falls back for relative, empty or climbing paths', () => {
    for (const bad of [undefined, '', 'rel/dir', '/a/../b', 'C:\\a\\..\\b', 'C:rel']) expect(sessionCwd(bad, 'T')).toBe('T')
  })
})

describe('claude CLI call', () => {
  it('turns its own tools off: the engine is the only hand', () => {
    const { args } = buildClaudeCliCall('claude-cli/sonnet', [{ role: 'user', content: 'hi' }])
    expect(args[args.indexOf('--tools') + 1]).toBe('')
  })
})

describe('software pack', () => {
  const root = join(import.meta.dirname, '../../../trades')
  const pack = JSON.parse(readFileSync(join(root, 'software/trade.json'), 'utf8'))
  const allow: RegExp[] = pack.shell.allow.map((r: string) => new RegExp(`^(?:${r})$`))
  const ok = (cmd: string) => allow.some((r) => r.test(cmd))

  it('lets the planner, coder and reviewer read the project (a "repo" hand alone gives them nothing)', () => {
    for (const id of ['planner', 'coder', 'reviewer']) {
      expect(pack.agents.find((a: { id: string }) => a.id === id).hands).toContain('shell')
    }
    expect(ok('node {pack}/tools/peek.mjs read src/price.js')).toBe(true)
    expect(ok('node {pack}/tools/peek.mjs tree src')).toBe(true)
    expect(ok('npm test')).toBe(true)
    expect(ok('node --test')).toBe(true)
    expect(ok('git diff')).toBe(true)
  })
  it('keeps the browser runner for the tester only (a planner probe wrote reports into the project)', () => {
    for (const id of ['planner', 'coder', 'reviewer']) {
      const own: RegExp[] = pack.agents.find((a: { id: string }) => a.id === id).shellAllow.map((r: string) => new RegExp(`^(?:${r})$`))
      expect(own.some((r) => r.test('node {pack}/tools/browser-run.mjs find'))).toBe(false)
      expect(own.some((r) => r.test('node {pack}/tools/peek.mjs read src/a.js'))).toBe(true)
      expect(own.some((r) => r.test('npm test'))).toBe(true)
    }
    expect(pack.agents.find((a: { id: string }) => a.id === 'tester').shellAllow).toBeUndefined()
    expect(ok('node {pack}/tools/browser-run.mjs find')).toBe(true)
  })
  it('still refuses installs, pushes and climbing paths', () => {
    for (const cmd of ['npm install left-pad', 'git push', 'git commit -m x', 'node ../x.js', 'npm run test ../../x']) expect(ok(cmd)).toBe(false)
  })
  it('ships the same peek tool as the PO pack', () => {
    const a = readFileSync(join(root, 'software/tools/peek.mjs'), 'utf8').replace(/\r\n/g, '\n')
    const b = readFileSync(join(root, 'po/tools/peek.mjs'), 'utf8').replace(/\r\n/g, '\n')
    expect(a).toBe(b)
  })
})

describe('agents/<id>.json written before the shell hand existed', async () => {
  const { tradeAgentConfigs, getTradePack } = await import('./trades/index.js')
  it('still lets a "repo" agent read the project', () => {
    const pack = getTradePack('software')
    const old = { coder: { hands: ['repo'] }, reviewer: { hands: ['text', 'repo'] }, pm: { hands: ['text', 'ticket'] } }
    const cfgs = tradeAgentConfigs(pack, { reasoning: 'claude-cli/sonnet', fast: 'claude-cli/haiku' }, old as any)
    const hands = (id: string) => cfgs.find((c) => c.id === id)!.hands
    expect(hands('coder')).toEqual(['repo', 'shell'])
    expect(hands('reviewer')).toEqual(['text', 'repo', 'shell'])
    expect(hands('pm')).toEqual(['text', 'ticket'])
  })
})
