import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { BaseAgent, getTradePack } from '@ai-worker/agent-runtime'
import type { AgentConfig } from '@ai-worker/shared'
import { PipelineEngine } from './engine.js'
import { scanSecrets } from './test-run.js'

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

describe('delivered tests', () => {
  let dir: string
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('scans delivered files for secret-shaped text', () => {
    expect(scanSecrets([{ path: 'a.ts', content: 'const key = "sk-abcdefghijklmnopqrstuvwxyz"' }]).status).toBe('fail')
    expect(scanSecrets([{ path: 'a.ts', content: 'const name = "notes"' }]).status).toBe('pass')
  })

  it('rejects an approval when the delivered unit test fails, then accepts the fix', async () => {
    dir = mkdtempSync(join(tmpdir(), 'test-run-'))
    const pack = getTradePack('software')
    const fail = '```file:math.test.mjs\nimport test from "node:test"\nimport assert from "node:assert/strict"\ntest("add", () => { assert.equal(1, 2) })\n```'
    const pass = '```file:math.test.mjs\nimport test from "node:test"\nimport assert from "node:assert/strict"\ntest("add", () => { assert.equal(1, 1) })\n```'
    const coder = new ScriptedAgent({ id: 'coder', name: 'Coder', hands: ['repo'] }, [fail, pass])
    const reviewer = new ScriptedAgent({
      id: 'reviewer', name: 'Reviewer', receivesChecks: true, sendBackTo: 'coder', hands: ['text'],
    }, ['The code looks fine.\nVERDICT: APPROVE', 'VERDICT: APPROVE'])
    const result = await new PipelineEngine().startTrade({
      pack, task: 'Add a unit test', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, projectRoot: dir, agents: [coder, reviewer],
    })
    expect(reviewer.inputs[0]).toMatch(/test-run/)
    expect(reviewer.inputs[0]).toMatch(/fail|exit 1/)
    expect(coder.inputs[1]).toMatch(/Machine check/)
    expect(coder.inputs[1]).toMatch(/VERDICT: REJECT/)
    expect(result.verdict).toBe('approved')
    expect(readFileSync(join(result.outputDir, 'deliverables', 'math.test.mjs'), 'utf8')).toContain('equal(1, 1)')
  })
})
