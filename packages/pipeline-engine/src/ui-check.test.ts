import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { fileURLToPath } from 'url'
import { hashText, launchCommand, prepareScenario, priorRulerHashes, publishReport, transcriptGrade } from './ui-check.js'

describe('ui check ruler', () => {
  let dir: string
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('refuses a launch command that is not a local app', () => {
    dir = mkdtempSync(join(tmpdir(), 'ui-launch-'))
    writeFileSync(join(dir, 'server.mjs'), 'console.log(1)\n')
    expect(launchCommand({ cmd: 'node', args: ['server.mjs'] }, dir)).toEqual({ cmd: 'node', args: ['server.mjs'] })
    expect(launchCommand({ cmd: 'pnpm', args: ['run', 'dev'] }, dir)).toEqual({ cmd: 'pnpm', args: ['run', 'dev'] })
    expect(() => launchCommand({ cmd: 'rm', args: ['-rf', '.'] }, dir)).toThrow(/refused/)
    expect(() => launchCommand({ cmd: 'node', args: ['../secret.mjs'] }, dir)).toThrow(/relative/)
    expect(() => launchCommand({ cmd: 'npm', args: ['run', 'test'] }, dir)).toThrow(/dev, start, preview/)
    expect(launchCommand({ cmd: 'pnpm', args: ['run', 'web'] }, dir)).toEqual({ cmd: 'pnpm', args: ['run', 'web'] })
    expect(() => launchCommand({ cmd: 'npm', args: ['run', 'start:dev'] }, dir)).toThrow(/dev, start, preview/)
    mkdirSync(join(dir, 'app'))
    writeFileSync(join(dir, 'app', 'server.mjs'), 'console.log(1)\n')
    expect(launchCommand({ cmd: 'pnpm', args: ['run', 'dev'], dir: 'app' }, dir)).toEqual({ cmd: 'pnpm', args: ['run', 'dev'], cwd: join(dir, 'app') })
    expect(launchCommand({ cmd: 'node', args: ['server.mjs'], dir: 'app' }, dir)).toEqual({ cmd: 'node', args: ['server.mjs'], cwd: join(dir, 'app') })
    expect(() => launchCommand({ cmd: 'pnpm', args: ['run', 'dev'], dir: '../outside' }, dir)).toThrow(/relative/)
  })

  it('runs a scenario that names steps with action and has no acceptance file', () => {
    dir = mkdtempSync(join(tmpdir(), 'ui-action-'))
    const prepared = prepareScenario({
      name: 'home', fileDir: dir, projectRoot: dir,
      launch: { cmd: 'pnpm', args: ['run', 'web'] },
      steps: [{ do: '', action: 'goto', path: '/' }, { do: '', action: 'screenshot', name: 'home' }],
    })
    expect(prepared.acceptance).toBeUndefined()
    expect(prepared.steps.map((step) => step.do)).toEqual(['goto', 'screenshot'])
    expect(prepared.launch).toEqual({ cmd: 'pnpm', args: ['run', 'web'] })
  })

  it('eval: the tester cannot supply the pass line', () => {
    dir = mkdtempSync(join(tmpdir(), 'ui-ruler-'))
    writeFileSync(join(dir, 'acceptance.json'), JSON.stringify({
      feature: 'save-note', authoredBy: 'planner', mustSee: ['Saved'],
    }))
    expect(() => prepareScenario({
      name: 'save-note', fileDir: dir, projectRoot: dir,
      steps: [{ do: 'goto', path: '/' }, { do: 'expect', text: 'Looks fine' }],
    })).toThrow(/does not contain/)
    expect(() => prepareScenario({
      name: 'save-note', fileDir: dir, projectRoot: dir, acceptance: 'missing.json',
      steps: [{ do: 'goto', path: '/' }],
    })).toThrow(/not found inside the project/)
    writeFileSync(join(dir, 'self.json'), JSON.stringify({
      feature: 'save-note', authoredBy: 'tester', mustSee: ['Saved'],
    }))
    expect(() => prepareScenario({
      name: 'save-note', fileDir: dir, projectRoot: dir, acceptance: 'self.json',
      steps: [{ do: 'goto', path: '/' }],
    })).toThrow(/cannot be authored by the tester/)
  })

  it('takes the entry path from the feature map and keeps acceptance checks for after the actions', () => {
    dir = mkdtempSync(join(tmpdir(), 'ui-map-'))
    writeFileSync(join(dir, 'features.map.json'), JSON.stringify({
      features: [{ id: 'save-note', title: 'Save', entry: '/notes', open: [{ do: 'click', text: 'New' }] }],
    }))
    writeFileSync(join(dir, 'acceptance.json'), JSON.stringify({
      feature: 'save-note', authoredBy: 'planner', mustSee: ['Saved'], mustAbsent: ['Could not save'],
      properties: [{ fill: { label: 'Note' }, samples: ['', 'a'], then: { do: 'click', text: 'Save' }, mustSee: 'Saved' }],
    }))
    const prepared = prepareScenario({
      name: 'save-note', feature: 'save-note', fileDir: dir, projectRoot: dir,
      steps: [{ do: 'screenshot', name: 'open' }],
    })
    expect(prepared.steps.map((step) => step.do === 'goto' ? step.path : step.text || step.do)).toEqual(['/notes', 'New', 'screenshot'])
    expect(prepared.checks.map((step) => `${step.do}:${step.text}`)).toEqual(['expect:Saved', 'absent:Could not save'])
    expect(prepared.properties[0].samples.slice(0, 2)).toEqual(['', 'a'])
    expect(prepared.properties[0].samples).toContain('café')
    expect(() => prepareScenario({
      name: 'other', fileDir: dir, projectRoot: dir,
      steps: [{ do: 'goto', path: '/' }],
    })).toThrow(/must name a feature id/)
  })

  it('writes a report folder a person can open', () => {
    dir = mkdtempSync(join(tmpdir(), 'ui-report-'))
    const shot = join(dir, '01-open.png')
    writeFileSync(shot, 'png')
    const published = publishReport({
      projectRoot: dir, name: 'save-note', featureId: 'save-note', ok: false, reproduced: true,
      acceptanceRel: 'acceptance.json', authoredBy: 'planner', launched: 'node server.mjs',
      text: 'scenario: save-note\nRESULT: FAIL\n', json: { ok: false, name: 'save-note' }, shots: [shot],
    })
    expect(published.latest).toBe(join(dir, 'reports', 'ui', 'save-note', 'latest'))
    expect(existsSync(join(dir, 'reports', 'ui', 'save-note', 'before', '01-open.png'))).toBe(true)
    expect(readFileSync(join(published.latest, 'report.md'), 'utf8')).toMatch(/before picture/)
    expect(readFileSync(join(dir, 'reports', 'README.md'), 'utf8')).toMatch(/save-note/)
    publishReport({
      projectRoot: dir, name: 'save-note', featureId: 'save-note', ok: true,
      acceptanceRel: 'acceptance.json', authoredBy: 'planner', text: 'RESULT: PASS\n',
      json: { ok: true }, shots: [shot],
    })
    expect(readFileSync(join(published.latest, 'report.md'), 'utf8')).toMatch(/Before \(bug reproduced/)
  })

  it('grades the transcript, not a RESULT line the model wrote itself', () => {
    const block = (body: string) => `command results (turn 1)\n\`\`\`text\n${body}\n\`\`\`\n`
    expect(transcriptGrade(block('RESULT: PASS')).ok).toBe(false)
    expect(transcriptGrade(block('acceptance: acceptance.json\nselfGraded: no\nruler: abcdef0123456789\nRESULT: PASS')).ok).toBe(true)
    expect(transcriptGrade(block('acceptance: acceptance.json\nselfGraded: no\nRESULT: PASS')).reason).toMatch(/ruler hash/)
    const delivered = block('acceptance: deliverables/acceptance.json\nselfGraded: no\nruler: abcdef0123456789\nRESULT: PASS')
    expect(transcriptGrade(delivered, [], { priorHashes: ['abcdef0123456789'], checkerWroteRuler: false }).ok).toBe(true)
    expect(transcriptGrade(delivered, [], { priorHashes: [], checkerWroteRuler: false }).reason).toMatch(/not delivered by the planner/)
    expect(transcriptGrade(delivered, [], { priorHashes: ['abcdef0123456789'], checkerWroteRuler: true }).reason).toMatch(/tester wrote/)
    const body = '{"feature":"save-note"}\n'
    expect(priorRulerHashes([{ output: '```file:acceptance.json\n' + body + '```' }])).toEqual([hashText(body)])
    expect(transcriptGrade(block('skipped: No page in this task at all.\nRESULT: PASS'), ['acceptance.json']).reason).toMatch(/feature map or acceptance/)
  })

  it('eval: planner owns the ruler and the tester prompt does not', () => {
    const planner = readFileSync(fileURLToPath(new URL('../../../trades/software/agents/planner.md', import.meta.url)), 'utf8')
    const tester = readFileSync(fileURLToPath(new URL('../../../trades/software/agents/tester.md', import.meta.url)), 'utf8')
    expect(planner).toMatch(/acceptance\.json/)
    expect(planner).toMatch(/authoredBy/)
    expect(planner).toMatch(/features\.map\.json/)
    expect(tester).toMatch(/Do not write `acceptance\.json`/)
    expect(tester).toMatch(/features\.map\.json/)
    expect(tester).not.toMatch(/"do": "expect"/)
  })
})

describe('ui check folder layout', () => {
  it('keeps the sample fixture next to the product code path the runner launches', () => {
    const root = fileURLToPath(new URL('../../../fixtures/ui-check/', import.meta.url))
    expect(existsSync(join(root, 'save.scenario.json'))).toBe(true)
    expect(existsSync(join(root, 'acceptance.json'))).toBe(true)
    expect(existsSync(join(root, 'features.map.json'))).toBe(true)
    expect(existsSync(join(root, 'server.mjs'))).toBe(true)
  })
})

describe('acceptance file with several features', async () => {
  const { loadAcceptance } = await import('./ui-check.js')
  const at = mkdtempSync(join(tmpdir(), 'aiw-acc-'))
  const file = join(at, 'acceptance.json')
  writeFileSync(file, JSON.stringify({
    authoredBy: 'planner',
    features: [
      { feature: 'ten-percent', mustSee: ['180.000 đ'], bugSeen: ['-1.800.000 đ'] },
      { feature: 'format', mustSee: ['1.500.000 đ'] },
    ],
  }))
  it('picks the entry for the scenario feature and keeps the top-level author', () => {
    const a = loadAcceptance(file, 'format')
    expect(a.feature).toBe('format')
    expect(a.authoredBy).toBe('planner')
    expect(a.mustSee).toEqual(['1.500.000 đ'])
    expect(loadAcceptance(file, 'ten-percent').bugSeen).toEqual(['-1.800.000 đ'])
  })
  it('says which features exist when the scenario names another', () => {
    expect(() => loadAcceptance(file, 'missing')).toThrow(/no entry for feature "missing".*ten-percent, format/)
    expect(() => loadAcceptance(file)).toThrow(/must name its feature id/)
  })
  it('still refuses a tester-written ruler inside the list', () => {
    writeFileSync(file, JSON.stringify({ authoredBy: 'planner', features: [{ feature: 'x', authoredBy: 'tester', mustSee: ['a'] }] }))
    expect(() => loadAcceptance(file, 'x')).toThrow(/cannot be authored by the tester/)
  })
})
