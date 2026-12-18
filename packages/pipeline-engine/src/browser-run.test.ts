import { describe, it, expect, afterEach } from 'vitest'
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { BaseAgent, getTradePack } from '@ai-worker/agent-runtime'
import type { AgentConfig } from '@ai-worker/shared'
import { PipelineEngine } from './engine.js'
import { browserPassed, ensureBrowserVerdict } from './trade-run.js'
import { refuseReason, shellPolicy } from './shell.js'
import { parseScenario, runScenario, contained, launchEnv, launchFailureDetail, launchUrls } from '../../../trades/software/tools/browser-run.mjs'

const script = fileURLToPath(new URL('../../../trades/software/tools/browser-run.mjs', import.meta.url))

class ScriptedAgent extends BaseAgent {
  inputs: string[] = []
  constructor(config: Partial<AgentConfig> & { id: string }, private replies: string[]) {
    super({ name: config.id, emoji: '•', role: '', model: 'x', provider: 'openai', tools: [], color: '#fff', maxRetries: 1, ...config } as AgentConfig)
  }
  async run(input: string): Promise<string> {
    this.inputs.push(input)
    return this.replies.length > 1 ? this.replies.shift()! : this.replies[0]
  }
}

const transcript = (body: string) => `<!-- shell --> command results (turn 1)\n\`\`\`text\n${body}\n\`\`\`\n`

describe('browser scenario rules', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('accepts action as the step name older scenarios used', () => {
    const parsed = parseScenario(JSON.stringify({
      name: 'prefs',
      baseUrl: 'http://127.0.0.1:8081',
      steps: [{ action: 'goto', path: '/' }, { action: 'screenshot', name: 'home' }],
    }), '/tmp')
    expect(parsed.steps.map((step) => step.do)).toEqual(['goto', 'screenshot'])
  })

  it('parses a local scenario and refuses passwords, payment clicks, and outside hosts', () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-parse-'))
    const ok = parseScenario(JSON.stringify({
      name: 'hello',
      baseUrl: 'http://127.0.0.1:9',
      steps: [
        { do: 'goto', path: '/#/settings' },
        { do: 'expect', text: 'Hello' },
        { do: 'click', text: 'Save' },
        { do: 'fill', label: 'Email', value: 'a@b.co' },
      ],
    }), dir)
    expect(ok.steps[0]).toMatchObject({ path: '/#/settings' })
    expect(() => parseScenario(JSON.stringify({
      name: 'login', baseUrl: 'http://127.0.0.1:9',
      steps: [{ do: 'fill', selector: '#password', value: 'secret' }],
    }), dir)).toThrow(/password/)
    expect(() => parseScenario(JSON.stringify({
      name: 'pay', baseUrl: 'http://127.0.0.1:9',
      steps: [{ do: 'click', text: 'Pay now' }],
    }), dir)).toThrow(/pay/)
    expect(() => parseScenario(JSON.stringify({
      name: 'remote', baseUrl: 'https://example.com',
      steps: [{ do: 'goto', path: '/' }],
    }), dir)).toThrow(/localhost/)
    expect(() => parseScenario(JSON.stringify({ name: 'x', skip: 'too short' }), dir)).toThrow(/20 characters/)
  })

  it('runs steps against a stand-in page and saves a screenshot per step', async () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-fake-'))
    const scenario = parseScenario(JSON.stringify({
      name: 'hello',
      baseUrl: 'http://127.0.0.1:9',
      steps: [
        { do: 'goto', path: '/' },
        { do: 'expect', text: 'Hello' },
        { do: 'click', text: 'Save' },
        { do: 'screenshot', name: 'done' },
      ],
    }), dir) as { shotsDir?: string }
    scenario.shotsDir = join(dir, 'shots')
    const urls: string[] = []
    const result = await runScenario(scenario, {
      async goto(url: string) { urls.push(url) },
      async click() {},
      async fill() {},
      async hasText(text: string) { return text === 'Hello' },
      async screenshot(file: string) { writeFileSync(file, 'png') },
      async consoleErrors() { return [] },
    })
    expect(result.ok).toBe(true)
    expect(urls).toEqual(['http://127.0.0.1:9/'])
    expect(existsSync(join(dir, 'shots', '04-done.png'))).toBe(true)
  })

  it('stops on the first missing text and still keeps the failure shot', async () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-fail-'))
    const scenario = parseScenario(JSON.stringify({
      name: 'hello', baseUrl: 'http://127.0.0.1:9',
      steps: [{ do: 'goto', path: '/' }, { do: 'expect', text: 'Missing' }, { do: 'click', text: 'Save' }],
    }), dir) as { shotsDir?: string }
    scenario.shotsDir = join(dir, 'shots')
    let clicks = 0
    const result = await runScenario(scenario, {
      async goto() {},
      async click() { clicks++ },
      async fill() {},
      async hasText() { return false },
      async screenshot(file: string) { writeFileSync(file, 'png') },
      async consoleErrors() { return [] },
    })
    expect(result.ok).toBe(false)
    expect(result.steps[1].error).toMatch(/Missing/)
    expect(clicks).toBe(0)
    expect(readdirSync(join(dir, 'shots')).some((n) => n.includes('fail'))).toBe(true)
  })

  it('trusts only a planner-graded RESULT line that the runner printed', () => {
    expect(browserPassed('RESULT: PASS\nVERDICT: APPROVE')).toBe(false)
    expect(browserPassed(transcript('scenario: hi\nRESULT: PASS'))).toBe(false)
    expect(browserPassed(transcript('scenario: hi\nacceptance: acceptance.json\nselfGraded: no\nruler: abcdef0123456789\nRESULT: PASS'))).toBe(true)
    expect(browserPassed(transcript('scenario: hi\nacceptance: acceptance.json\nselfGraded: no\nRESULT: PASS'))).toBe(false)
    expect(browserPassed(transcript('acceptance: acceptance.json\nselfGraded: yes\nRESULT: PASS'))).toBe(false)
    expect(browserPassed(transcript('skipped: No page in this task at all.\nRESULT: PASS'), ['ui/index.html'])).toBe(false)
    const forced = ensureBrowserVerdict(transcript('RESULT: FAIL\n') + 'VERDICT: APPROVE', ['browser'])
    expect(forced).toMatch(/VERDICT: REJECT\s*$/)
    expect(ensureBrowserVerdict(forced, ['browser'])).toMatch(/interface is not verified/)
    const ungraded = ensureBrowserVerdict(transcript('scenario: hi\nRESULT: PASS') + 'VERDICT: APPROVE', ['browser'])
    expect(ungraded).toMatch(/acceptance\.json/)
    const skipped = ensureBrowserVerdict(transcript('skipped: No page in this task at all.\nRESULT: PASS'), ['browser'], ['ui/index.html'])
    expect(skipped).toMatch(/HTML page was delivered/)
    expect(ensureBrowserVerdict(transcript('RESULT: PASS'), ['text'])).not.toMatch(/Browser check/)
  })

  it('refuses a serve folder outside the project', () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-out-'))
    writeFileSync(join(dir, 'bad.scenario.json'), JSON.stringify({
      name: 'escape', serve: '/etc', steps: [{ do: 'goto', path: '/' }],
    }))
    const r = spawnSync(process.execPath, [script, 'run', 'bad.scenario.json', 'shots'], { cwd: dir, encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/outside the project/)
    expect(r.stdout).toMatch(/RESULT: FAIL/)
    expect(contained(dir, join(dir, 'shots'))).toBe(true)
  })
})

describe('software tester loop', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('allows only the browser runner, then sends a failed check back to the coder', async () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-loop-'))
    const pack = getTradePack('software')
    expect(pack.pipeline).toEqual(['pm', 'planner', 'coder', 'reviewer', 'tester'])
    const policy = shellPolicy(pack.shell!, dir)
    expect(refuseReason('node {pack}/tools/browser-run.mjs find', policy)).toBeNull()
    expect(refuseReason(`node {pack}/tools/browser-run.mjs run ${join(dir, 'a.scenario.json')} {output}/browser`, policy)).toBeNull()
    expect(refuseReason('node {pack}/tools/browser-run.mjs run a.json && rm -rf /', policy)).toMatch(/operators|allowlist/)
    expect(pack.agents.find((a) => a.id === 'planner')).toMatchObject({ from: ['pm'] })
    expect(pack.agents.find((a) => a.id === 'coder')).toMatchObject({ from: ['planner'] })
    expect(pack.agents.find((a) => a.id === 'reviewer')).toMatchObject({ receivesChecks: true, sendBackTo: 'coder', from: ['planner', 'coder'] })
    expect(pack.agents.find((a) => a.id === 'tester')).toMatchObject({ receivesChecks: true, sendBackTo: 'coder', from: ['planner', 'coder'], hands: expect.arrayContaining(['browser', 'shell']) })

    writeFileSync(join(dir, 'bad.scenario.json'), JSON.stringify({
      name: 'remote', baseUrl: 'https://example.com', steps: [{ do: 'goto', path: '/' }],
    }))
    writeFileSync(join(dir, 'ok.scenario.json'), JSON.stringify({
      name: 'api-only', skip: 'No page, no HTML, and no local URL in this task.',
    }))
    const bad = join(dir, 'bad.scenario.json')
    const ok = join(dir, 'ok.scenario.json')
    const coder = new ScriptedAgent({ id: 'coder', name: 'Coder', hands: ['repo'] }, [
      '```file:note.txt\nhello\n```',
      '```file:note.txt\nfixed\n```',
    ])
    const tester = new ScriptedAgent({
      id: 'tester', name: 'Tester', hands: ['browser', 'shell', 'text'], receivesChecks: true, sendBackTo: 'coder',
    }, [
      `Checking.\n\`\`\`run\nnode {pack}/tools/browser-run.mjs run ${bad} {output}/browser\n\`\`\`\nVERDICT: APPROVE`,
      'The page looked fine.\nVERDICT: APPROVE',
      `\`\`\`run\nnode {pack}/tools/browser-run.mjs run ${ok} {output}/browser\n\`\`\`\n`,
      'No interface in this task.\nVERDICT: APPROVE',
    ])
    const result = await new PipelineEngine().startTrade({
      pack, task: 'Add a health endpoint', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, projectRoot: dir, agents: [coder, tester],
    })
    expect(tester.inputs[1]).toMatch(/only localhost/)
    expect(tester.inputs[1]).toMatch(/RESULT: FAIL/)
    expect(coder.inputs).toHaveLength(2)
    expect(coder.inputs[1]).toMatch(/Browser check/)
    expect(coder.inputs[1]).toMatch(/VERDICT: REJECT/)
    expect(result.verdict).toBe('approved')
    expect(readFileSync(join(result.outputDir, 'deliverables', 'note.txt'), 'utf8')).toContain('fixed')
    const passed = readFileSync(join(result.outputDir, 'browser', 'report.txt'), 'utf8')
    expect(passed).toMatch(/RESULT: PASS/)
    expect(passed).toMatch(/skipped:/)
  })
})

describe('browser simulator', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('serves a page, clicks through a scenario, and writes screenshots', () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-live-'))
    mkdirSync(join(dir, 'ui'))
    writeFileSync(join(dir, 'ui', 'index.html'), `<!doctype html>
<html><body>
  <h1>Hello</h1>
  <button type="button">Save</button>
  <p id="out"></p>
  <script>document.querySelector('button').onclick = () => { document.querySelector('#out').textContent = 'Saved' }</script>
</body></html>`)
    writeFileSync(join(dir, 'acceptance.json'), JSON.stringify({
      feature: 'hello', authoredBy: 'planner', mustSee: ['Hello', 'Saved'],
    }))
    writeFileSync(join(dir, 'home.scenario.json'), JSON.stringify({
      name: 'hello',
      acceptance: 'acceptance.json',
      serve: 'ui',
      steps: [
        { do: 'goto', path: '/' },
        { do: 'expect', text: 'Hello' },
        { do: 'click', text: 'Save' },
        { do: 'expect', text: 'Saved' },
        { do: 'screenshot', name: 'after-save' },
      ],
    }))
    const shots = join(dir, 'browser')
    const r = spawnSync(process.execPath, [script, 'run', 'home.scenario.json', shots], { cwd: dir, encoding: 'utf8', timeout: 60000 })
    expect(r.stderr + r.stdout, r.stdout).toMatch(/RESULT: PASS/)
    expect(r.status).toBe(0)
    const pngs = readdirSync(shots).filter((n) => n.endsWith('.png'))
    expect(pngs.length).toBeGreaterThanOrEqual(5)
    expect(pngs).toContain('05-after-save.png')
    expect(readFileSync(join(shots, 'report.txt'), 'utf8')).toMatch(/shot:/)
    expect(r.stdout).toMatch(/selfGraded: no/)
    expect(r.stdout).toMatch(/acceptance: acceptance.json/)
    expect(existsSync(join(dir, 'reports', 'ui', 'hello', 'latest', 'report.md'))).toBe(true)
    expect(existsSync(join(dir, 'reports', 'README.md'))).toBe(true)
  }, 70000)

  it('rejects a pass line the acceptance file does not contain', () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-ruler-'))
    writeFileSync(join(dir, 'acceptance.json'), JSON.stringify({
      feature: 'hello', authoredBy: 'planner', mustSee: ['Saved'],
    }))
    writeFileSync(join(dir, 'easy.scenario.json'), JSON.stringify({
      name: 'easy', acceptance: 'acceptance.json', baseUrl: 'http://127.0.0.1:9',
      steps: [{ do: 'goto', path: '/' }, { do: 'expect', text: 'Anything counts' }],
    }))
    const r = spawnSync(process.execPath, [script, 'run', 'easy.scenario.json', 'shots'], { cwd: dir, encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(r.stdout).toMatch(/does not contain/)
    expect(r.stdout).toMatch(/selfGraded: yes/)
    expect(r.stdout).toMatch(/RESULT: FAIL/)
    expect(existsSync(join(dir, 'reports', 'README.md'))).toBe(true)
  })

  it('quotes the dependency error instead of the end of the pnpm stack', () => {
    const stack = [
      '[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: esbuild@0.28.2',
      'Command failed with exit code 1: pnpm install',
      ...Array.from({ length: 12 }, (_, i) => `    at frame${i} (file:///pnpm.mjs:${i}:1)`),
    ].join('\n')
    const detail = launchFailureDetail(stack)
    expect(detail).toContain('ERR_PNPM_IGNORED_BUILDS')
    expect(detail).toContain('Command failed with exit code 1')
    expect(detail).not.toContain('frame11')
    expect(launchUrls(18080, ['http://localhost:8081', 'http://127.0.0.1:18080'], new Set([8081]))).toEqual([
      'http://127.0.0.1:18080/',
    ])
  })

  it('tells pnpm not to reinstall before a launched script', () => {
    const previous = process.env.pnpm_config_verify_deps_before_run
    process.env.pnpm_config_verify_deps_before_run = 'install'
    expect(launchEnv(9, 'pnpm').pnpm_config_verify_deps_before_run).toBe('false')
    if (previous == null) delete process.env.pnpm_config_verify_deps_before_run
    else process.env.pnpm_config_verify_deps_before_run = previous
  })

  // The stand-in pnpm is a /bin/sh script found through a ':'-separated PATH
  it.skipIf(process.platform === 'win32')('starts a pnpm script without letting pnpm reinstall first', () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-pnpm-'))
    writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\necho "VERIFY:$pnpm_config_verify_deps_before_run"\nexit 1\n')
    chmodSync(join(dir, 'pnpm'), 0o755)
    writeFileSync(join(dir, 'app.scenario.json'), JSON.stringify({
      name: 'pnpm-env',
      launch: { cmd: 'pnpm', args: ['run', 'web'] },
      steps: [{ do: 'goto', path: '/' }],
    }))
    const r = spawnSync(process.execPath, [script, 'run', 'app.scenario.json', 'shots'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    })
    expect(r.stdout).toContain('VERIFY:false')
    expect(r.stdout).toMatch(/app exited 1/)
    expect(r.stdout).toMatch(/RESULT: FAIL/)
  })

  it('launches a local app, fuzzes inputs, and writes the report folder', () => {
    dir = mkdtempSync(join(tmpdir(), 'browser-launch-'))
    mkdirSync(join(dir, 'ui'))
    writeFileSync(join(dir, 'ui', 'index.html'), `<!doctype html>
<html><body>
  <h1>Notes</h1>
  <label>Note <input id="note" /></label>
  <button type="button">Save</button>
  <p id="out"></p>
  <script>document.querySelector('button').onclick = () => { document.querySelector('#out').textContent = 'Saved' }</script>
</body></html>`)
    writeFileSync(join(dir, 'server.mjs'), `import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
const port = Number(process.env.PORT)
createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(readFileSync(new URL('./ui/index.html', import.meta.url)))
}).listen(port, '127.0.0.1')
`)
    writeFileSync(join(dir, 'features.map.json'), JSON.stringify({
      features: [{ id: 'save-note', title: 'Save a note', entry: '/', open: [] }],
    }))
    writeFileSync(join(dir, 'acceptance.json'), JSON.stringify({
      feature: 'save-note',
      authoredBy: 'planner',
      mustSee: ['Saved'],
      mustAbsent: ['Could not save'],
      bugSeen: ['Could not save'],
      properties: [{ fill: { label: 'Note' }, samples: ['', 'a', 'a'.repeat(80)], then: { do: 'click', text: 'Save' }, mustSee: 'Saved' }],
    }))
    writeFileSync(join(dir, 'save.scenario.json'), JSON.stringify({
      name: 'save-note',
      feature: 'save-note',
      acceptance: 'acceptance.json',
      featureMap: 'features.map.json',
      launch: { cmd: 'node', args: ['server.mjs'] },
      steps: [{ do: 'goto', path: '/' }, { do: 'screenshot', name: 'open' }],
    }))
    const r = spawnSync(process.execPath, [script, 'run', 'save.scenario.json', 'browser'], { cwd: dir, encoding: 'utf8', timeout: 60000 })
    expect(r.stderr + r.stdout, r.stdout).toMatch(/RESULT: PASS/)
    expect(r.stdout).toMatch(/launched: node server.mjs/)
    expect(r.stdout).toMatch(/properties: 7\/7/)
    expect(r.stdout).toMatch(/ruler: [a-f0-9]{16}/)
    expect(r.stdout).toMatch(/reproduced: no/)
    expect(r.status).toBe(0)
    const latest = join(dir, 'reports', 'ui', 'save-note', 'latest')
    expect(readdirSync(latest).filter((n) => n.endsWith('.png')).length).toBeGreaterThanOrEqual(4)
    expect(readFileSync(join(latest, 'report.md'), 'utf8')).toMatch(/PASS/)
    expect(readFileSync(join(dir, 'reports', 'README.md'), 'utf8')).toMatch(/save-note/)
  }, 70000)
})
