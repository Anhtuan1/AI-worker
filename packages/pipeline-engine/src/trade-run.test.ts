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
