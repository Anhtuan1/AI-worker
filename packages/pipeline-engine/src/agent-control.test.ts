import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { BaseAgent, getTradePack } from '@ai-worker/agent-runtime'
import type { AgentConfig } from '@ai-worker/shared'
import { PipelineEngine } from './engine.js'

class Reply extends BaseAgent {
  inputs: string[] = []
  constructor(config: Partial<AgentConfig> & { id: string }, private body: () => Promise<string> | string) {
    super({ name: config.name ?? config.id, emoji: '•', role: '', model: 'x', provider: 'openai', tools: [], color: '#fff', maxRetries: 1, ...config } as AgentConfig)
  }
  async run(input: string): Promise<string> {
    this.inputs.push(input)
    this.setStatus('running')
    const out = await this.body()
    this.setStatus('done')
    return out
  }
}

const until = async (pred: () => boolean) => {
  for (let i = 0; i < 40; i++) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('timed out')
}

describe('per-agent live control', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  const run = (engine: PipelineEngine, agents: BaseAgent[]) => {
    dir = mkdtempSync(join(tmpdir(), 'agent-control-'))
    return engine.startTrade({
      pack: getTradePack('content'), task: 't', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, agents,
    })
  }

  it('skips the running agent and still runs the next one', async () => {
    const engine = new PipelineEngine()
    const writer = new Reply({ id: 'writer', name: 'Writer' }, async () => {
      engine.skip('writer')
      await new Promise((r) => setTimeout(r, 50))
      return 'LEAK'
    })
    const editor = new Reply({ id: 'content-editor', name: 'Editor', receivesChecks: true }, async () => 'VERDICT: APPROVE')
    const result = await run(engine, [writer, editor])
    expect(result.outputs.writer).toContain('Skipped by the user')
    expect(result.outputs.writer).not.toContain('LEAK')
    expect(editor.inputs).toHaveLength(1)
    expect(result.verdict).toBe('approved')
    expect(engine.getState()!.agents.writer.status).toBe('skipped')
  })

  it('does not treat a skipped reviewer as approval', async () => {
    const engine = new PipelineEngine()
    const writer = new Reply({ id: 'writer', name: 'Writer' }, () => {
      engine.skip('content-editor')
      return '```file:posts/a.md\nhi\n```'
    })
    const editor = new Reply({ id: 'content-editor', name: 'Editor', receivesChecks: true }, () => { throw new Error('editor should not run') })
    const result = await run(engine, [writer, editor])
    expect(editor.inputs).toHaveLength(0)
    expect(result.outputs['content-editor']).toContain('Skipped by the user')
    expect(result.verdict).toBe('no-review')
  })

  it('pauses before a later agent and continues when resumed', async () => {
    const engine = new PipelineEngine()
    const editor = new Reply({ id: 'content-editor', name: 'Editor', receivesChecks: true }, async () => 'VERDICT: APPROVE')
    const writer = new Reply({ id: 'writer', name: 'Writer' }, () => {
      engine.pauseAgent('content-editor')
      return '```file:posts/a.md\nhi\n```'
    })
    const done = run(engine, [writer, editor])
    await until(() => engine.getState()?.status === 'paused')
    expect(editor.inputs).toHaveLength(0)
    expect(engine.getState()!.heldAgent).toBe('content-editor')
    engine.resume()
    const result = await done
    expect(editor.inputs).toHaveLength(1)
    expect(result.verdict).toBe('approved')
    expect(engine.getState()!.status).toBe('done')
  })

  it('skips an agent that is waiting on pause and lets the run finish', async () => {
    const engine = new PipelineEngine()
    const editor = new Reply({ id: 'content-editor', name: 'Editor', receivesChecks: true }, () => { throw new Error('editor should not run') })
    const writer = new Reply({ id: 'writer', name: 'Writer' }, () => {
      engine.pauseAgent('content-editor')
      return 'note'
    })
    const done = run(engine, [writer, editor])
    await until(() => engine.getState()?.status === 'paused')
    engine.skip('content-editor')
    const result = await done
    expect(editor.inputs).toHaveLength(0)
    expect(result.outputs['content-editor']).toContain('Skipped by the user')
    expect(result.verdict).toBe('no-review')
    expect(engine.getState()!.status).toBe('done')
  })
})
