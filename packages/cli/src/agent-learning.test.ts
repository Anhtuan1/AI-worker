import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { skillsForTask } from '@ai-worker/pipeline-engine'
import { machineFacts, recordSession, rememberPastRuns } from './agent-learning.js'
import { readAgentOverrides } from './company.js'

const peek = (root: string) => [
  'Looked through the tree.',
  'error: no such folder: aicc-center/backend/src/auth',
  'nearest folder: aicc-center/backend/src/',
  'inside it:',
  'aicc-center/backend/src/modules/',
  'same name:',
  'aicc-center/backend/src/modules/auth/',
  `error: no such file or directory, stat '${join(root, 'aicc-center/backend/gone.ts')}'`,
  'The password is P@ss-word9 and the mail is owner@example.com.',
  'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.not-a-real-signature',
  '```file:notes/map.md',
  'hello',
  '```',
  'report: reports/ui/home/latest',
  'acceptance: (missing)',
  'RESULT: FAIL',
  'VERDICT: REJECT',
].join('\n')

const task = [
  'password: P@ss-word9',
  'UNIQUE_BODY_SHOULD_NOT_LEAK owner@example.com',
  'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.not-a-real-signature',
].join('\n')

describe('session knowledge', () => {
  let configDir: string
  afterEach(() => rmSync(join(configDir, '..'), { recursive: true, force: true }))

  it('keeps a confirmed path and drops secrets, with no model call', () => {
    configDir = join(mkdtempSync(join(tmpdir(), 'aiw-learn-')), '.ai-worker')
    const root = join(configDir, '..')
    const outputDir = join(configDir, 'output', '202612170739-team-eb7284be')
    mkdirSync(outputDir, { recursive: true })
    const note = recordSession(configDir, {
      task,
      verdict: 'rejected',
      outputDir,
      outputs: {
        tester: peek(root),
        'tester#1': 'VERDICT: APPROVE',
        reviewer: 'Skipped by the user. The other agents continue.',
        router: 'Assign tester to look at aicc-center/backend/src/auth',
      },
      team: [{ id: 'tester', name: 'Tester' }, { id: 'reviewer', name: 'Reviewer' }],
    })
    expect(note).toBe('Saved project knowledge for Tester')
    const personal = readFileSync(join(configDir, 'skills', 'exp-tester.md'), 'utf8')
    const shared = readFileSync(join(configDir, 'skills', 'project-knowledge.md'), 'utf8')
    for (const text of [personal, shared]) {
      expect(text).toContain('aicc-center/backend/src/modules/auth/')
      expect(text).toContain('aicc-center/backend/src/auth')
      expect(text).toContain('aicc-center/backend/gone.ts')
      expect(text).toContain('Delivered `notes/map.md`')
      expect(text).not.toContain('P@ss-word9')
      expect(text).not.toContain('UNIQUE_BODY_SHOULD_NOT_LEAK')
      expect(text).not.toContain('owner@example.com')
      expect(text).not.toContain('eyJzdWIiOiJ4In0')
      expect(text).not.toContain('/Users/')
      expect(text).not.toContain('use `aicc-center/backend/src/modules/`')
    }
    expect(personal).toContain('## Last checked result')
    expect(personal).toContain('RESULT: FAIL')
    expect(personal).toContain('VERDICT: APPROVE')
    expect(personal).toContain('reports/ui/home/latest')
    expect(personal).not.toContain('acceptance: (missing)')
    expect(personal).toMatch(/description: Use when Tester continues earlier work/)
    expect(personal).toMatch(/Last checked result: RESULT: FAIL/)
    expect(shared).toMatch(/description: Use when the task names a path/)
    expect(personal).toContain('(request kept private)')
    expect(existsSyncSafe(join(configDir, 'skills', 'exp-reviewer.md'))).toBe(false)
    expect(existsSyncSafe(join(configDir, 'skills', 'exp-router.md'))).toBe(false)
    const saved = JSON.parse(readFileSync(join(configDir, 'agents', 'tester.json'), 'utf8'))
    expect(saved.skills).toEqual(['project-knowledge', 'exp-tester'])
    const update = readFileSync(join(outputDir, 'skill-update.md'), 'utf8')
    expect(update).toContain('modules/auth/')
    expect(update).not.toContain('P@ss-word9')
  })

  it('keeps the earlier session when a later run adds a fact', () => {
    configDir = join(mkdtempSync(join(tmpdir(), 'aiw-learn-')), '.ai-worker')
    const root = join(configDir, '..')
    const run = (id: string, output: string, verdict: string) => recordSession(configDir, {
      task: 'Check the member preferences screen',
      verdict,
      outputDir: join(configDir, 'output', id),
      outputs: { tester: output },
      team: [{ id: 'tester', name: 'Tester' }],
    })
    mkdirSync(join(configDir, 'output', '202612150101-team-aaaa'), { recursive: true })
    mkdirSync(join(configDir, 'output', '202612170900-team-bbbb'), { recursive: true })
    run('202612150101-team-aaaa', peek(root), 'rejected')
    run('202612170900-team-bbbb', '```file:notes/next.md\nnext\n```\nRESULT: PASS', 'approved')
    const text = readFileSync(join(configDir, 'skills', 'exp-tester.md'), 'utf8')
    expect(text.indexOf('202612170900-team-bbbb')).toBeLessThan(text.indexOf('202612150101-team-aaaa'))
    expect(text).toContain('modules/auth/')
    expect(text).toContain('Delivered `notes/next.md`')
    expect(text).toContain('RESULT: PASS')
    const standing = text.split('## Confirmed structure')[0]
    expect(standing).toContain('RESULT: PASS')
    expect(standing).toContain('VERDICT: REJECT')
    expect(standing).not.toContain('RESULT: FAIL')
    expect(text).toContain('Check the member preferences screen')
  })

  it('reads earlier run folders once, then injects the skill into every agent', () => {
    configDir = join(mkdtempSync(join(tmpdir(), 'aiw-learn-')), '.ai-worker')
    const root = join(configDir, '..')
    const past = join(configDir, 'output', '202612160200-team-cccc')
    mkdirSync(join(past, 'steps'), { recursive: true })
    writeFileSync(join(past, 'run.json'), JSON.stringify({
      status: 'done', verdict: 'rejected', task, agents: [{ id: 'coder', name: 'Coder' }],
    }))
    writeFileSync(join(past, 'steps', '01-coder.md'), peek(root))
    mkdirSync(join(configDir, 'agents'), { recursive: true })
    mkdirSync(join(configDir, 'skills'), { recursive: true })
    writeFileSync(join(configDir, 'agents', 'coder.json'), JSON.stringify({ id: 'coder', model: 'gpt-4o', skills: ['web-security'] }))
    writeFileSync(join(configDir, 'skills', 'exp-coder.md'), '---\nname: Experience: Coder\ndescription: old\ntags: experience\n---\n\nCall 0901234567 before editing.\nKeep the auth module under modules.\n')
    expect(rememberPastRuns(configDir)).toBe(1)
    expect(rememberPastRuns(configDir)).toBe(1)
    const personal = readFileSync(join(configDir, 'skills', 'exp-coder.md'), 'utf8')
    expect(personal).toContain('modules/auth/')
    expect(personal).toContain('## Earlier notes')
    expect(personal).not.toContain('0901234567')
    expect(personal).not.toContain('P@ss-word9')
    expect(personal).not.toContain('UNIQUE_BODY_SHOULD_NOT_LEAK')
    const agent = JSON.parse(readFileSync(join(configDir, 'agents', 'coder.json'), 'utf8'))
    expect(agent.model).toBe('gpt-4o')
    expect(agent.skills).toEqual(expect.arrayContaining(['web-security', 'project-knowledge', 'exp-coder']))
    const overrides = readAgentOverrides(configDir, ['coder', 'tester'])
    expect(overrides.coder.model).toBe('gpt-4o')
    expect(overrides.coder.skillsText).toMatch(/Web security/)
    expect(overrides.coder.skillsText).toMatch(/Use when/)
    expect(overrides.coder.skillsText).not.toContain('modules/auth/')
    expect(overrides.coder.skillCards?.some((c) => c.body.includes('modules/auth/'))).toBe(true)
    expect(overrides.tester.skills).toEqual(['project-knowledge'])
    expect(overrides.tester.skillsText).not.toContain('modules/auth/')
    expect(skillsForTask(overrides.coder.skillCards, 'read aicc-center/backend/src/modules/auth')).toContain('modules/auth/')
    expect(skillsForTask(overrides.coder.skillCards, 'write a haiku')).not.toContain('modules/auth/')
    expect(readAgentOverrides(configDir).tester).toBeUndefined()
  })

  it('imports a crashed run left marked running, and skips one still being written', () => {
    configDir = join(mkdtempSync(join(tmpdir(), 'aiw-learn-')), '.ai-worker')
    const root = join(configDir, '..')
    const stale = join(configDir, 'output', '202612170739-team-stale')
    const fresh = join(configDir, 'output', '202612170747-team-fresh')
    for (const dir of [stale, fresh]) {
      mkdirSync(join(dir, 'steps'), { recursive: true })
      writeFileSync(join(dir, 'run.json'), JSON.stringify({ status: 'running', task, agents: [{ id: 'tester', name: 'Tester' }] }))
      writeFileSync(join(dir, 'steps', '01-tester.md'), peek(root))
    }
    const old = new Date(Date.now() - 10 * 60 * 1000)
    utimesSync(join(stale, 'run.json'), old, old)
    expect(rememberPastRuns(configDir)).toBe(1)
    const text = readFileSync(join(configDir, 'skills', 'exp-tester.md'), 'utf8')
    expect(text).toContain('202612170739-team-stale')
    expect(text).not.toContain('202612170747-team-fresh')
    expect(text).not.toContain('P@ss-word9')
    const titled = join(configDir, 'output', '202612180101-team-title')
    mkdirSync(titled, { recursive: true })
    recordSession(configDir, {
      task: 'Account list\npassword: P@ss-word9',
      verdict: 'rejected',
      outputDir: titled,
      outputs: { tester: peek(root) },
      team: [{ id: 'tester', name: 'Tester' }],
    })
    const titledText = readFileSync(join(configDir, 'skills', 'exp-tester.md'), 'utf8')
    expect(titledText).toContain('(request kept private)')
    expect(titledText).not.toContain('Account list')
  })

  it('turns a peek miss into a relative fact', () => {
    const root = '/tmp/proj'
    const facts = machineFacts([
      'error: no such folder: aicc-center/backend/src/auth',
      'nearest folder: aicc-center/backend/src/',
      'same name:',
      'aicc-center/backend/src/modules/auth/',
      `error: no such file or directory, stat '${root}/aicc-center/backend/gone.ts'`,
      'error: private file',
    ].join('\n'), root)
    expect(facts[0]).toContain('Use `aicc-center/backend/src/modules/auth/` instead')
    expect(facts.some((f) => f.includes('/tmp/proj'))).toBe(false)
    expect(facts).toContain('`aicc-center/backend/gone.ts` does not exist.')
    expect(facts).toContain('A private file was refused. Do not try to read it.')
  })
})

function existsSyncSafe(file: string): boolean {
  try { readFileSync(file); return true } catch { return false }
}
