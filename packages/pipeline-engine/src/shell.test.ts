import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { BaseAgent, getTradePack } from '@ai-worker/agent-runtime'
import type { AgentConfig, TradePack } from '@ai-worker/shared'
import { PipelineEngine } from './engine.js'
import { extractRuns, splitArgs, refuseReason, runCommand, shellPolicy } from './shell.js'
import { projectLayout, rejected, scenarioPaths, scenariosForTask } from './trade-run.js'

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

const policy = (cwd: string) => shellPolicy({ cwd, allow: ['node -e "[^"]*"', 'node --version'], timeoutSec: 20 }, cwd)

describe('shell hand helpers', () => {
  it('extracts commands from run blocks, skipping comments', () => {
    expect(extractRuns('x\n```run\nnode a.js\n# note\n\nnode b.js\n```\n```js\nno()\n```')).toEqual(['node a.js', 'node b.js'])
  })

  it('splits arguments with quotes', () => {
    expect(splitArgs('node tool.js patch x "C:\\a b\\p.json"')).toEqual(['node', 'tool.js', 'patch', 'x', 'C:\\a b\\p.json'])
    expect(splitArgs(`node -e 'console.log(1)' ""`)).toEqual(['node', '-e', 'console.log(1)', ''])
    expect(() => splitArgs('node "x')).toThrow(/quote/)
  })

  it('stops the child when the caller kills it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shell-kill-'))
    try {
      let kill: (() => void) | undefined
      const pending = runCommand('node -e "setInterval(function(){}, 1000)"', policy(dir), {}, (k) => { kill = k })
      await new Promise((r) => setTimeout(r, 80))
      expect(typeof kill).toBe('function')
      kill!()
      const result = await pending
      expect(result.code).not.toBe(0)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('refuses shell operators and commands off the allowlist', () => {
    const p = policy(tmpdir())
    expect(refuseReason('node --version', p)).toBeNull()
    expect(refuseReason('node --version && del x', p)).toMatch(/operators/)
    expect(refuseReason('node --version > x', p)).toMatch(/operators/)
    expect(refuseReason('echo %PATH%', p)).toMatch(/operators/)
    expect(refuseReason('node --versionx', p)).toMatch(/allowlist/) // patterns are anchored
    expect(refuseReason('git push', p)).toMatch(/allowlist/)
  })

  it('runs a command and returns exit code and output', async () => {
    const r = await runCommand('node -e "console.log(40+2), process.exit(3)"', policy(tmpdir()))
    expect(r).toMatchObject({ code: 3, output: '42' })
    expect((await runCommand('git push', policy(tmpdir()))).refused).toBeTruthy()
  })

  it('takes the last verdict', () => {
    expect(rejected('VERDICT: REJECT … later … VERDICT: APPROVE')).toBe(false)
    expect(rejected('VERDICT: APPROVE then VERDICT: REJECT')).toBe(true)
    expect(rejected('no verdict')).toBe(false)
  })
})

describe('startTrade with the shell hand', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('runs the agent\'s commands, feeds back output, and refuses the rest', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-run-'))
    const base = getTradePack('content')
    const pack: TradePack = {
      ...base, checks: [],
      shell: { cwd: dir, allow: ['node -e "[^"]*"', 'node -p "[^"]*" \\{deliverables\\}'], maxTurns: 2 },
    }
    const worker = new ScriptedAgent({ id: 'worker', name: 'Worker', hands: ['shell'] }, [
      'Checking.\n```file:note.txt\nhello\n```\n```run\nnode -e "console.log(6*7)"\nrm -rf /\n```',
      '```run\nnode -p "require(\'fs\').readdirSync(process.argv[1]).join()" {deliverables}\n```',
      'Done: answer is 42.',
    ])
    const reviewer = new ScriptedAgent({ id: 'rev', name: 'Rev', receivesChecks: true }, ['ok\nVERDICT: APPROVE'])
    const r = await new PipelineEngine().startTrade({ pack, task: 't', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [worker, reviewer] })

    expect(worker.inputs).toHaveLength(3)
    expect(worker.inputs[0]).toContain('# Shell hand')
    expect(worker.inputs[1]).toMatch(/\(exit 0\)\n42/)
    expect(worker.inputs[1]).toMatch(/rm -rf \/\n\(REFUSED/)
    expect(worker.inputs[2]).toContain('note.txt') // {deliverables} was substituted
    expect(worker.inputs[2]).toContain('last turn')
    expect(r.outputs.worker).toContain('Done: answer is 42.')
    expect(r.verdict).toBe('approved')
    expect(readFileSync(join(r.outputDir, 'deliverables', 'note.txt'), 'utf8').trim()).toBe('hello')
    expect(reviewer.inputs[0]).not.toContain('# Shell hand') // reviewer has no shell hand
  })
})

describe('per-agent shellAllow', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))
  it('narrows the pack allowlist for one agent', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-own-'))
    const pack: TradePack = { ...getTradePack('content'), checks: [], shell: { cwd: dir, allow: ['node -e "[^"]*"', 'node --version'] } }
    const a = new ScriptedAgent({ id: 'a', name: 'A', hands: ['shell'], shellAllow: ['node --version'] }, ['```run\nnode -e "1"\nnode --version\n```', 'ok'])
    await new PipelineEngine().startTrade({ pack, task: 't', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [a] })
    expect(a.inputs[1]).toMatch(/node -e "1"\n\(REFUSED: not on/)
    expect(a.inputs[1]).toMatch(/node --version\n\(exit 0\)\nv\d+/)
  })
})

describe('shell reminder when a model skips the runner', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('asks once for a run block, then runs the command', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-nudge-'))
    const pack: TradePack = { ...getTradePack('content'), checks: [], shell: { cwd: dir, allow: ['node --version'], maxTurns: 2 } }
    const worker = new ScriptedAgent({ id: 'worker', name: 'Worker', hands: ['shell'] }, [
      'Không thể chạy app, e2e hay chụp ảnh: shell/browser runner không được cung cấp như công cụ thực thi hiện tại.',
      '```run\nnode --version\n```',
      'Ran it.',
    ])
    await new PipelineEngine().startTrade({ pack, task: 't', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [worker] })
    expect(worker.inputs).toHaveLength(3)
    expect(worker.inputs[0]).toContain('Do not report that the runner is missing')
    expect(worker.inputs[1]).toContain('Write the ```run block now')
    expect(worker.inputs[1]).toContain(dir)
    expect(worker.inputs[2]).toMatch(/node --version\n\(exit 0\)/)
  })

  it('asks again when the new excuse says run and browser-run are unavailable', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-excuse-'))
    const pack: TradePack = { ...getTradePack('content'), checks: [], shell: { cwd: dir, allow: ['node --version'], maxTurns: 3 } }
    const excuse = 'Chưa thể chạy app, script e2e hoặc chụp ảnh: trong phiên này không có công cụ `run`/shell hay browser-run khả dụng. Vì vậy chưa có kết quả kiểm thử hoặc ảnh để báo cáo.'
    const worker = new ScriptedAgent({ id: 'worker', name: 'Worker', hands: ['shell'] }, [
      excuse,
      '```run\nnode --version\n```',
      excuse,
      '```run\nnode --version\n```',
      'Ran it.',
    ])
    await new PipelineEngine().startTrade({ pack, task: 't', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [worker] })
    expect(worker.inputs[1]).toContain('Write the ```run block now')
    expect(worker.inputs[2]).toMatch(/\(exit 0\)/)
    expect(worker.inputs[3]).toContain('The command runner is this conversation')
    expect(worker.inputs[4]).toMatch(/\(exit 0\)/)
  })

  it('leaves a finished shell reply alone', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-quiet-'))
    const pack: TradePack = { ...getTradePack('content'), checks: [], shell: { cwd: dir, allow: ['node --version'] } }
    const worker = new ScriptedAgent({ id: 'worker', name: 'Worker', hands: ['shell'] }, ['No commands this time. The report is done.'])
    await new PipelineEngine().startTrade({ pack, task: 't', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [worker] })
    expect(worker.inputs).toHaveLength(1)
  })

  it('asks a browser checker that never wrote a command', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-browser-'))
    const pack: TradePack = { ...getTradePack('content'), checks: [], shell: { cwd: dir, allow: ['node --version'], maxTurns: 1 } }
    const tester = new ScriptedAgent({ id: 'tester', name: 'Tester', hands: ['browser', 'shell'], receivesChecks: true }, [
      'I looked at the source and approved it.',
      '```run\nnode --version\n```',
      'VERDICT: REJECT',
    ])
    await new PipelineEngine().startTrade({ pack, task: 't', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [tester] })
    expect(tester.inputs[1]).toContain('browser-run.mjs find')
    expect(tester.inputs[2]).toMatch(/\(exit 0\)/)
  })

  it('runs browser-run itself when the model says the tools were not provided', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-autorun-'))
    mkdirSync(join(dir, 'tools'))
    writeFileSync(join(dir, 'tools', 'browser-run.mjs'), [
      'const [cmd, file] = process.argv.slice(2)',
      'if (cmd === "find") { console.log("scenarios/member-preferences.scenario.json"); process.exit(0) }',
      'if (cmd === "run") { console.log("scenario: " + file); console.log("RESULT: FAIL"); process.exit(1) }',
      'process.exit(2)',
    ].join('\n'))
    const excuse = 'Chưa thể chạy backend, Expo web app hoặc hai kịch bản preference trong phiên này: công cụ `shell` và `browser-run` không được cung cấp ở đây. Vì vậy chưa có kết quả PASS hay ảnh chụp để báo cáo; tôi không thể xác nhận các tính năng đã hoạt động.'
    const pack: TradePack = {
      ...getTradePack('content'), checks: [], dir,
      shell: {
        cwd: dir, maxTurns: 2,
        allow: [
          'node \\{pack\\}/tools/browser-run\\.mjs find',
          'node \\{pack\\}/tools/browser-run\\.mjs run [^ ]+( [^ ]+)?',
        ],
      },
    }
    const worker = new ScriptedAgent({ id: 'dev', name: 'Dev', hands: ['browser', 'shell'] }, [excuse, 'The scenario failed.'])
    const result = await new PipelineEngine().startTrade({ pack, task: 'Check the member preferences screen', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [worker] })
    expect(worker.inputs).toHaveLength(1)
    const written = Object.values(result.outputs).join('\n')
    expect(written).toContain('scenarios/member-preferences.scenario.json')
    expect(written).toContain('RESULT: FAIL')
    expect(written).not.toContain('Write the ```run block now')
    expect(written).not.toContain('The scenario failed.')
  })

  it('does not run a scenario whose name is a different feature', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-skip-scenario-'))
    mkdirSync(join(dir, 'tools'))
    writeFileSync(join(dir, 'tools', 'browser-run.mjs'), [
      'const [cmd, file] = process.argv.slice(2)',
      'if (cmd === "find") { console.log("scenarios/member-app-full.scenario.json"); console.log("scenarios/member-preferences.scenario.json"); process.exit(0) }',
      'if (cmd === "run") { console.log("scenario: " + file); console.log("RESULT: FAIL"); process.exit(1) }',
      'process.exit(2)',
    ].join('\n'))
    const excuse = 'Chưa thể chạy backend, Expo web app hoặc hai kịch bản preference trong phiên này: công cụ `shell` và `browser-run` không được cung cấp ở đây.'
    const pack: TradePack = {
      ...getTradePack('content'), checks: [], dir,
      shell: {
        cwd: dir, maxTurns: 2,
        allow: [
          'node \\{pack\\}/tools/browser-run\\.mjs find',
          'node \\{pack\\}/tools/browser-run\\.mjs run [^ ]+( [^ ]+)?',
        ],
      },
    }
    const worker = new ScriptedAgent({ id: 'dev', name: 'Dev', hands: ['browser', 'shell'] }, [excuse, 'Looked at aicc-center only.'])
    const result = await new PipelineEngine().startTrade({ pack, task: 'Add a member in aicc-center on localhost:8020', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [worker] })
    expect(worker.inputs).toHaveLength(2)
    expect(worker.inputs[1]).toContain('do not match this task')
    expect(worker.inputs[1]).toContain('scenarios/member-preferences.scenario.json')
    const written = Object.values(result.outputs).join('\n')
    expect(written).not.toContain('scenario:')
    expect(written).toContain('Looked at aicc-center only.')
  })

  it('asks a shell agent to write a command instead of launching the UI', async () => {
    dir = mkdtempSync(join(tmpdir(), 'shell-nobrowser-'))
    mkdirSync(join(dir, 'tools'))
    writeFileSync(join(dir, 'tools', 'browser-run.mjs'), 'process.exit(2)\n')
    const pack: TradePack = {
      ...getTradePack('content'), checks: [], dir,
      shell: { cwd: dir, maxTurns: 2, allow: ['node \\{pack\\}/tools/browser-run\\.mjs find'] },
    }
    const worker = new ScriptedAgent({ id: 'dev', name: 'Dev', hands: ['shell'] }, [
      'Không thể chạy app trong phiên này: không có shell hay browser runner khả dụng.',
      'No command.',
    ])
    const result = await new PipelineEngine().startTrade({ pack, task: 't', models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir, agents: [worker] })
    expect(worker.inputs).toHaveLength(2)
    expect(worker.inputs[1]).toContain('Write the ```run block now')
    expect(Object.values(result.outputs).join('\n')).not.toContain('browser-run.mjs find')
  })
})

describe('scenario paths from find output', () => {
  it('keeps relative scenario files and drops escapes', () => {
    const text = 'scenarios/member-preferences.scenario.json\n../secret.scenario.json\n/tmp/x.scenario.json\nnotes.txt'
    expect(scenarioPaths(text)).toEqual(['scenarios/member-preferences.scenario.json'])
  })

  it('runs a scenario only when its name is the feature in the task', () => {
    const listed = 'scenarios/member-app-full.scenario.json\nscenarios/member-preferences.scenario.json'
    expect(scenariosForTask(listed, 'Add a member in aicc-center on localhost:8020')).toEqual([])
    expect(scenariosForTask(listed, 'Check the member preferences screen')).toEqual(['scenarios/member-preferences.scenario.json'])
  })
})

describe('project layout', () => {
  it('names top-level folders and leaves private key files out', () => {
    const dir = mkdtempSync(join(tmpdir(), 'layout-'))
    try {
      mkdirSync(join(dir, 'aicc-center'))
      writeFileSync(join(dir, 'id_ed25519'), 'secret')
      const text = projectLayout(dir)
      expect(text).toContain('aicc-center/')
      expect(text).not.toContain('id_ed25519')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
