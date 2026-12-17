import { describe, expect, it, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { BaseAgent, getTradePack, type CliCall } from '@ai-worker/agent-runtime'
import type { AgentConfig, SkillCard } from '@ai-worker/shared'
import { PipelineEngine } from './engine.js'
import type { StepRecord } from './trade-run.js'

class Rec extends BaseAgent {
  calls: Array<CliCall | undefined> = []
  failResume = false
  constructor(config: Partial<AgentConfig> & { id: string }) {
    super({ name: config.name ?? config.id, emoji: '•', role: '', model: 'grok-cli/grok-4.7', provider: 'grok-cli', tools: [], color: '#fff', maxRetries: 1, ...config } as AgentConfig)
  }
  async run(input: string): Promise<string> {
    this.calls.push(this.cliCall)
    if (this.cliCall?.resumeSessionId && this.failResume) {
      this.failResume = false
      throw new Error('session missing')
    }
    this.lastSessionId = this.cliCall?.resumeSessionId || this.cliCall?.newSessionId
    this.setStatus('done')
    return input
  }
}

function hook(dir: string, store: Map<string, string>) {
  return {
    resume: (id: string, provider: string) => store.get(`${id}:${provider}`),
    save: (id: string, provider: string, sid: string) => { store.set(`${id}:${provider}`, sid) },
    forget: (id: string, provider: string) => { store.delete(`${id}:${provider}`) },
    home: () => dir,
  }
}

describe('work thread and CLI session', () => {
  let dir: string
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('gives the thread and the matching skill, then resumes the same session', async () => {
    dir = mkdtempSync(join(tmpdir(), 'aiw-hook-'))
    const store = new Map<string, string>()
    const steps: StepRecord[] = []
    const card: SkillCard = {
      id: 'project-knowledge',
      name: 'Project knowledge',
      brief: 'Use when the task names a path. Don\'t use when it does not.',
      body: 'Use `app/src/modules/auth/` instead.',
    }
    const run = (agent: Rec) => new PipelineEngine().startTrade({
      pack: getTradePack('content'),
      task: 'Read app/src/modules/auth',
      models: { reasoning: 'x', fast: 'x' },
      configDir: dir,
      outputRoot: dir,
      agents: [agent],
      maxRevisions: 0,
      workThread: 'Title: Keep the button\n- Coder: nearest folder is app/src/',
      onStep: (step) => { steps.push(step) },
      session: hook(dir, store),
    })
    const first = new Rec({ id: 'writer', name: 'Writer', skillCards: [card] })
    await run(first)
    expect(first.calls[0]?.newSessionId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(first.calls[0]?.resumeSessionId).toBeUndefined()
    expect(steps[0]?.output).toContain('# Work thread')
    expect(steps[0]?.output).toContain('Keep the button')
    expect(steps[0]?.output).toContain('# Skills for this task')
    expect(steps[0]?.output).toContain('modules/auth/')
    const saved = store.get('writer:grok-cli')
    expect(saved).toBe(first.calls[0]?.newSessionId)

    steps.length = 0
    const second = new Rec({ id: 'writer', name: 'Writer' })
    await run(second)
    expect(second.calls[0]?.resumeSessionId).toBe(saved)
  })

  it('drops a dead resume and starts a fresh session', async () => {
    dir = mkdtempSync(join(tmpdir(), 'aiw-hook-'))
    const store = new Map<string, string>([['writer:grok-cli', '33333333-3333-4333-8333-333333333333']])
    const agent = new Rec({ id: 'writer', name: 'Writer' })
    agent.failResume = true
    await new PipelineEngine().startTrade({
      pack: getTradePack('content'),
      task: 'Hi',
      models: { reasoning: 'x', fast: 'x' },
      configDir: dir,
      outputRoot: dir,
      agents: [agent],
      maxRevisions: 0,
      session: hook(dir, store),
    })
    expect(agent.calls[0]?.resumeSessionId).toBe('33333333-3333-4333-8333-333333333333')
    expect(agent.calls[1]?.newSessionId).toBeTruthy()
    expect(agent.calls[1]?.resumeSessionId).toBeUndefined()
    expect(store.get('writer:grok-cli')).toBe(agent.calls[1]?.newSessionId)
  })
})
