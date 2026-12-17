import { describe, it, expect } from 'vitest'
import type { AgentStateEntry, PipelineState } from '../../packages/shared/src/types.js'
import { liveAgentActions } from './agent-controls.js'

const agent = (status: AgentStateEntry['status']): AgentStateEntry => ({
  agentId: 'coder', status, tokensUsed: 0, logs: [], name: 'Coder',
})

const pipeline = (over: Partial<PipelineState> = {}): PipelineState => ({
  id: 'r', preset: 'custom', task: 't', status: 'running', startedAt: 1,
  agents: { coder: agent('running'), tester: { ...agent('idle'), agentId: 'tester', name: 'Tester' } },
  pendingQuestions: [],
  ...over,
})

describe('live agent actions', () => {
  it('offers Pause and Skip for an agent that has not finished', () => {
    const html = liveAgentActions(pipeline(), 'coder', agent('running'))
    expect(html).toContain('data-act="pause"')
    expect(html).toContain('data-act="skip"')
    expect(html).toContain('>Pause<')
    expect(html).toContain('>Skip<')
  })

  it('offers Resume for the agent the run is waiting on', () => {
    const html = liveAgentActions(pipeline({ status: 'paused', heldAgent: 'coder' }), 'coder', agent('running'))
    expect(html).toContain('data-act="resume"')
    expect(html).not.toContain('data-act="pause"')
  })

  it('offers Resume for an agent that will pause when it starts', () => {
    const html = liveAgentActions(pipeline({ heldAgent: 'tester' }), 'tester', { ...agent('idle'), agentId: 'tester' })
    expect(html).toContain('data-act="resume"')
  })

  it('hides controls once the agent is done or skipped, and when nothing is running', () => {
    expect(liveAgentActions(pipeline(), 'coder', agent('done'))).toBe('')
    expect(liveAgentActions(pipeline(), 'coder', agent('skipped'))).toBe('')
    expect(liveAgentActions(pipeline({ status: 'done' }), 'coder', agent('running'))).toBe('')
    expect(liveAgentActions(null, 'coder', agent('running'))).toBe('')
  })
})
