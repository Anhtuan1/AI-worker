import { describe, it, expect } from 'vitest'
import type { PipelineState } from '../../packages/shared/src/types.js'
import { mergeRoster } from './roster.js'

function pipeline(agents: PipelineState['agents']): PipelineState {
  return { id: 'run', preset: 'custom', task: 't', status: 'running', startedAt: 1, agents, pendingQuestions: [] }
}

describe('mergeRoster', () => {
  it('adds an agent the router created and keeps logs already on screen', () => {
    const prev = pipeline({
      router: { agentId: 'router', status: 'done', tokensUsed: 0, logs: ['planned'], name: 'Router' },
      writer: { agentId: 'writer', status: 'running', tokensUsed: 3, logs: ['working'], name: 'Writer' },
    })
    const next = pipeline({
      router: { agentId: 'router', status: 'idle', tokensUsed: 0, logs: [], name: 'Router' },
      'note-taker': { agentId: 'note-taker', status: 'idle', tokensUsed: 0, logs: ['added from Writer'], name: 'Note taker', emoji: '•' },
      writer: { agentId: 'writer', status: 'idle', tokensUsed: 0, logs: [], name: 'Writer' },
    })
    mergeRoster(prev, next)
    expect(Object.keys(prev.agents)).toEqual(['router', 'note-taker', 'writer'])
    expect(prev.agents.writer).toMatchObject({ status: 'running', logs: ['working'] })
    expect(prev.agents['note-taker']).toMatchObject({ name: 'Note taker', logs: ['added from Writer'] })
    expect(prev.agents.router.status).toBe('done')
  })
})
