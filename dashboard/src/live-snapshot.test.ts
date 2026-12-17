import { describe, expect, it } from 'vitest'
import { readLive, settledStatus, slimLive } from './live-snapshot.js'
import type { PipelineState } from '../../packages/shared/src/types.js'

function state(): PipelineState {
  return {
    id: 'run-1', preset: 'custom', task: 'Keep the button', status: 'running', startedAt: 10,
    agents: {
      tester: { agentId: 'tester', name: 'Tester', status: 'running', tokensUsed: 1, logs: Array.from({ length: 25 }, (_, i) => `l${i}`) },
    },
    chat: Array.from({ length: 90 }, (_, i) => ({ agentId: 'tester', name: 'Tester', text: `m${i}`, revision: 0, at: i })),
    pendingQuestions: [],
  }
}

describe('live snapshot', () => {
  it('keeps names and the latest lines', () => {
    const slim = slimLive(state())
    expect(slim.agents.tester.name).toBe('Tester')
    expect(slim.agents.tester.logs).toHaveLength(20)
    expect(slim.chat).toHaveLength(80)
    expect(slim.chat?.[79].text).toBe('m89')
  })

  it('rejects a snapshot that cannot draw the team', () => {
    const ok = slimLive(state())
    expect(readLive(JSON.stringify({ key: 'k', project: 'aicc_mvp', state: ok }))?.state.id).toBe('run-1')
    expect(readLive('not json')).toBeNull()
    expect(readLive(JSON.stringify({ key: 'k', project: 'p', state: { id: 'x', agents: {} } }))).toBeNull()
    expect(readLive(JSON.stringify({ project: 'p', state: ok }))).toBeNull()
  })

  it('drops Pause once the queue says the run has finished', () => {
    expect(settledStatus('running', 'running', true)).toBe('running')
    expect(settledStatus('paused', 'running', true)).toBe('paused')
    expect(settledStatus('running', 'failed', true)).toBe('error')
    expect(settledStatus('paused', 'cancelled', true)).toBe('error')
    expect(settledStatus('running', 'done', true)).toBe('done')
    expect(settledStatus('running', undefined, true)).toBe('done')
    expect(settledStatus('running', undefined, false)).toBe('running')
    expect(settledStatus('done', 'failed', true)).toBe('done')
  })
})
