import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { BaseAgent, getTradePack } from '@ai-worker/agent-runtime'
import type { AgentConfig } from '@ai-worker/shared'
import { PipelineEngine } from './engine.js'

/** Agent that answers from a script and records its inputs. */
class ScriptedAgent extends BaseAgent {
  inputs: string[] = []
  constructor(config: Partial<AgentConfig> & { id: string }, private replies: string[]) {
    super({ name: config.id, emoji: '•', role: '', model: 'x', provider: 'openai', tools: [], color: '#fff', maxRetries: 1, ...config } as AgentConfig)
  }
  async run(input: string): Promise<string> {
    this.inputs.push(input)
    this.setStatus('running')
    const r = this.replies.length > 1 ? this.replies.shift()! : this.replies[0]
    this.setStatus('done')
    return r
  }
}

describe('PipelineEngine.startTrade', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('runs the agents in order, writes deliverables, and revises once after a REJECT', async () => {
    dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    const pack = getTradePack('accounting')
    const intake = new ScriptedAgent({ id: 'intake', name: 'Intake' }, ['| R1 | rent | 100 |'])
    const bookkeeper = new ScriptedAgent({ id: 'bookkeeper', name: 'Bookkeeper' }, [
      '```file:journal.csv\nentry_id,date,account,description,debit,credit,source_id\nE1,,642,rent,100,,R1\nE1,,111,rent,,90,R1\n```',
      'Fixed.\n```file:journal.csv\nentry_id,date,account,description,debit,credit,source_id\nE1,,642,rent,100,,R1\nE1,,111,rent,,100,R1\n```',
    ])
    const reviewer = new ScriptedAgent({ id: 'accounting-reviewer', name: 'Reviewer', receivesChecks: true }, [
      'E1 does not balance.\nVERDICT: REJECT',
      'Balanced now.\nVERDICT: APPROVE',
    ])

    const engine = new PipelineEngine()
    const logs: string[] = []
    engine.on('log', ({ line }) => logs.push(line))
    const result = await engine.startTrade({
      pack, task: 'Book the November rent', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, agents: [intake, bookkeeper, reviewer],
    })

    expect(result.verdict).toBe('approved')
    // Reviewer saw the failing check on round 1 and the passing check on round 2
    expect(reviewer.inputs[0]).toMatch(/FAIL balanced-journal \[journal.csv\]: entry E1: debit 100.00 ≠ credit 90.00/)
    expect(reviewer.inputs[1]).toMatch(/PASS balanced-journal/)
    // The bookkeeper got the review as feedback, and saw the intake output
    expect(bookkeeper.inputs[0]).toContain('| R1 | rent | 100 |')
    expect(bookkeeper.inputs[1]).toContain('# Reviewer feedback to address\nE1 does not balance.')
    expect(logs.some((l) => l.includes('rejected — Bookkeeper revises (round 1)'))).toBe(true)

    const csv = readFileSync(join(result.outputDir, 'deliverables', 'journal.csv'), 'utf8')
    expect(csv).toContain('E1,,111,rent,,100,R1')
    expect(result.checks.find((c) => c.id === 'balanced-journal')!.status).toBe('pass')
    expect(readdirSync(join(result.outputDir, 'steps'))).toEqual([
      '01-intake.md', '02-bookkeeper.md', '03-accounting-reviewer.md', '04-bookkeeper-rev1.md', '05-accounting-reviewer-rev1.md',
    ])
    const summary = readFileSync(join(result.outputDir, 'SUMMARY.md'), 'utf8')
    expect(summary).toContain('**Verdict:** approved')
    expect(summary).toContain('Preview trade — not built yet: ledger')
    expect(existsSync(join(result.outputDir, 'checks.json'))).toBe(true)
    expect(engine.getState()).toMatchObject({ trade: 'accounting', status: 'done' })
    expect(engine.getState()!.agents.bookkeeper).toMatchObject({ name: 'Bookkeeper' })
  })

  it('stops revising after maxRevisions and reports rejected', async () => {
    dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    const writer = new ScriptedAgent({ id: 'writer' }, ['```file:posts/a.md\nhi\n```'])
    const editor = new ScriptedAgent({ id: 'content-editor', receivesChecks: true }, ['VERDICT: REJECT'])
    const r = await new PipelineEngine().startTrade({
      pack: getTradePack('content'), task: 't', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, agents: [writer, editor], maxRevisions: 2,
    })
    expect(r.verdict).toBe('rejected')
    expect(editor.inputs).toHaveLength(3)
    expect(writer.inputs).toHaveLength(3)
  })

  it('keeps every reason when a continuous run revises past the round cap, and stop ends it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    const engine = new PipelineEngine()
    const writer = new ScriptedAgent({ id: 'writer' }, ['```file:posts/a.md\nhi\n```'])
    const editor = new ScriptedAgent({ id: 'content-editor', receivesChecks: true }, [
      '- The title is missing from the post.\nVERDICT: REJECT',
      '- The opening sentence is too vague to publish.\nVERDICT: APPROVE',
    ])
    let calls = 0
    const run = writer.run.bind(writer)
    writer.run = async (input: string) => {
      calls++
      if (calls === 2) engine.stop()
      return run(input)
    }
    await expect(engine.startTrade({
      pack: getTradePack('content'), task: 't', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, agents: [writer, editor], maxRevisions: 1, continuous: true,
    })).rejects.toThrow(/Stopped by the user/)
    rmSync(dir, { recursive: true, force: true })

    dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    const writer2 = new ScriptedAgent({ id: 'writer' }, ['```file:posts/a.md\nhi\n```'])
    const editor2 = new ScriptedAgent({ id: 'content-editor', receivesChecks: true }, [
      '- The title is missing from the post.\nVERDICT: REJECT',
      '- The opening sentence is too vague to publish.\nVERDICT: REJECT',
      'VERDICT: APPROVE',
    ])
    const done = await new PipelineEngine().startTrade({
      pack: getTradePack('content'), task: 't', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, agents: [writer2, editor2], maxRevisions: 1, continuous: true,
    })
    expect(done.verdict).toBe('approved')
    expect(editor2.inputs).toHaveLength(3)
    expect(writer2.inputs[2]).toContain('The title is missing from the post.')
    expect(writer2.inputs[2]).toContain('The opening sentence is too vague to publish.')
    expect(writer2.inputs[2]).toContain('Keep every earlier reason.')
  })

  it('stops on a usage limit instead of calling the model again', async () => {
    dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    let calls = 0
    const writer = new ScriptedAgent({ id: 'writer' }, ['```file:posts/a.md\nhi\n```'])
    writer.run = async () => {
      calls++
      throw new Error("claude CLI: You've hit your limit · resets 7:30pm (Asia/Saigon)")
    }
    await expect(new PipelineEngine().startTrade({
      pack: getTradePack('content'), task: 't', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, agents: [writer],
    })).rejects.toThrow(/hit your limit/)
    expect(calls).toBe(1)
  })
})

describe('PipelineEngine.startTrade failure', () => {
  it('writes SUMMARY.md before emitting error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    try {
      class Broken extends ScriptedAgent { async run(): Promise<string> { throw new Error('fetch failed') } }
      const engine = new PipelineEngine()
      let summaryAtError = false
      engine.on('error', ({ outputDir }) => { summaryAtError = existsSync(join(outputDir, 'SUMMARY.md')) })
      await expect(engine.startTrade({
        pack: getTradePack('content'), task: 't', models: { reasoning: 'x', fast: 'x' },
        configDir: join(dir, 'cfg'), outputRoot: dir, agents: [new Broken({ id: 'strategist' }, [''])],
      })).rejects.toThrow('fetch failed')
      expect(summaryAtError).toBe(true)
      expect(engine.getState()!.status).toBe('error')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('composeInput rules', () => {
  it('gives the agent the owner rules', async () => {
    const { composeInput } = await import('./trade-run.js')
    const agent = { config: { name: 'Coder' } } as any
    const s = composeInput('Do X', [], agent, undefined, undefined, undefined, ['No secrets', 'Keep URLs'])
    expect(s).toContain('# Rules you must follow (set by the owner)\n- No secrets\n- Keep URLs')
    expect(composeInput('Do X', [], agent)).not.toContain('Rules you must follow')
  })
})

describe('lessons from rejections', () => {
  it('keeps the points of a REJECT and reminds the producer in the next run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    try {
      const { readLessons, extractLessons } = await import('./lessons.js')
      const cfg = join(dir, 'cfg')
      const run = (writer: ScriptedAgent, editor: ScriptedAgent) => new PipelineEngine().startTrade({
        pack: getTradePack('content'), task: 't', models: { reasoning: 'x', fast: 'x' },
        configDir: cfg, outputRoot: dir, agents: [writer, editor], maxRevisions: 1,
      })
      const review = 'Problems:\n- The meta description is missing on posts/a.md\n- **Heading levels** skip from h1 to h3 in the intro\nVERDICT: REJECT'
      await run(new ScriptedAgent({ id: 'writer' }, ['```file:posts/a.md\nhi\n```']),
        new ScriptedAgent({ id: 'content-editor', receivesChecks: true }, [review, 'VERDICT: APPROVE']))
      const kept = readLessons(cfg)
      expect(kept.map((l) => l.text)).toEqual(['The meta description is missing on posts/a.md', 'Heading levels skip from h1 to h3 in the intro'])
      expect(kept[0]).toMatchObject({ trade: 'content', agent: 'writer', reviewer: 'content-editor', hits: 1 })

      // Next run: the writer is reminded, the reviewer is not; the same point again only counts up
      const writer2 = new ScriptedAgent({ id: 'writer' }, ['```file:posts/b.md\nhi\n```'])
      const editor2 = new ScriptedAgent({ id: 'content-editor', receivesChecks: true }, [review, 'VERDICT: APPROVE'])
      await run(writer2, editor2)
      expect(writer2.inputs[0]).toContain('# Lessons from earlier reviews')
      expect(writer2.inputs[0]).toContain('- The meta description is missing on posts/a.md')
      expect(editor2.inputs[0]).not.toContain('Lessons from earlier reviews')
      expect(readLessons(cfg)).toHaveLength(2)
      expect(readLessons(cfg)[0].hits).toBe(2)

      expect(extractLessons('Looks fine overall.\nVERDICT: APPROVE')).toEqual([])
      expect(extractLessons('The form posts to an endpoint that does not exist anymore. VERDICT: REJECT')).toEqual(['The form posts to an endpoint that does not exist anymore.'])
      expect(extractLessons('- The form posts to a missing endpoint now\n- shell/browser runner không được cung cấp như công cụ thực thi hiện tại và không có ảnh\nVERDICT: REJECT')).toEqual(['The form posts to a missing endpoint now'])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('flow connections', () => {
  it('an agent reads only the agents it is connected to; a reviewer sends back to the chosen agent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    try {
      const a = new ScriptedAgent({ id: 'strategist' }, ['PLAN-A'])
      const b = new ScriptedAgent({ id: 'researcher' }, ['NOTES-B'])
      const w = new ScriptedAgent({ id: 'writer', from: ['strategist'] }, ['```file:posts/a.md\nv1\n```', '```file:posts/a.md\nv2\n```'])
      const s = new ScriptedAgent({ id: 'researcher2' }, ['```file:x.md\nhi\n```'])
      const ed = new ScriptedAgent({ id: 'content-editor', receivesChecks: true, sendBackTo: 'writer' }, ['- wrong tone in the intro paragraph\nVERDICT: REJECT', 'VERDICT: APPROVE'])
      const r = await new PipelineEngine().startTrade({
        pack: getTradePack('content'), task: 't', models: { reasoning: 'x', fast: 'x' },
        configDir: join(dir, 'cfg'), outputRoot: dir, agents: [a, b, w, s, ed], maxRevisions: 1,
      })
      expect(r.verdict).toBe('approved')
      expect(w.inputs[0]).toContain('PLAN-A')
      expect(w.inputs[0]).not.toContain('NOTES-B')
      // The writer (not the nearest producer researcher2) was sent back
      expect(w.inputs).toHaveLength(2)
      expect(s.inputs).toHaveLength(1)
      expect(w.inputs[1]).toContain('wrong tone')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('software check loop', () => {
  const pass = [
    'The button is on the page.',
    'VERDICT: APPROVE',
    '',
    'command results (turn 1)',
    '```text',
    'RESULT: PASS',
    'acceptance: reports/ui/home/acceptance.json',
    'ruler: 0123456789abcdef',
    '```',
  ].join('\n')

  const watch = (agent: ScriptedAgent, order: string[]) => {
    const run = agent.run.bind(agent)
    agent.run = async (input: string) => {
      order.push(agent.config.id)
      return run(input)
    }
  }

  async function runLoop(reviewAgain: string, maxRevisions = 1) {
    const dir = mkdtempSync(join(tmpdir(), 'trade-run-'))
    const order: string[] = []
    const pm = new ScriptedAgent({ id: 'pm' }, ['PM-SCOPE'])
    const planner = new ScriptedAgent({ id: 'planner', from: ['pm'], hands: ['shell', 'repo'] }, ['PLAN'])
    const coder = new ScriptedAgent({ id: 'coder', from: ['planner'] }, ['```file:app.txt\nv1\n```', '```file:app.txt\nv2\n```'])
    const reviewer = new ScriptedAgent({
      id: 'reviewer', receivesChecks: true, sendBackTo: 'coder', from: ['planner', 'coder'], hands: ['text'],
    }, ['VERDICT: APPROVE', reviewAgain])
    const tester = new ScriptedAgent({
      id: 'tester', hands: ['browser', 'text'], receivesChecks: true, sendBackTo: 'coder', from: ['planner', 'coder'],
    }, ['The button is missing from the preferences screen.\nVERDICT: REJECT', pass])
    for (const agent of [pm, planner, coder, reviewer, tester]) watch(agent, order)
    try {
      const result = await new PipelineEngine().startTrade({
        pack: getTradePack('software'), task: 'Keep the preferences button.', models: { reasoning: 'x', fast: 'x' },
        configDir: join(dir, 'cfg'), outputRoot: dir, projectRoot: dir,
        agents: [pm, planner, coder, reviewer, tester], maxRevisions,
      })
      return { result, order, pm, planner, coder, reviewer, tester }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }

  it('one rejection fixes once, then the code reviewer and the tester both check again', async () => {
    const { result, order, planner, coder, reviewer, tester } = await runLoop('DIFF-ONLY-REVIEW\nVERDICT: APPROVE')
    expect(result.verdict).toBe('approved')
    expect(order).toEqual(['pm', 'planner', 'coder', 'reviewer', 'tester', 'coder', 'reviewer', 'tester'])
    expect(planner.inputs[0]).toContain('PM-SCOPE')
    expect(coder.inputs[0]).toContain('PLAN')
    expect(coder.inputs[0]).not.toContain('PM-SCOPE')
    expect(coder.inputs[1]).toContain('The button is missing')
    expect(coder.inputs).toHaveLength(2)
    expect(reviewer.inputs).toHaveLength(2)
    expect(tester.inputs).toHaveLength(2)
    expect(tester.inputs[0]).not.toContain('DIFF-ONLY-REVIEW')
    expect(tester.inputs[1]).not.toContain('DIFF-ONLY-REVIEW')
  })

  it('stops the pass when the code reviewer still rejects after the one fix', async () => {
    const { result, coder } = await runLoop('The diff drops the login check.\nVERDICT: REJECT', 2)
    expect(result.verdict).toBe('rejected')
    expect(coder.inputs).toHaveLength(2)
  })
})
