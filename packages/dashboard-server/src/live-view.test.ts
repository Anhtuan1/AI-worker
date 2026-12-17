import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { liveFromDir, rememberLive, slimLive } from './live-view.js'
import type { PipelineState } from '@ai-worker/shared'

function state(over: Partial<PipelineState> = {}): PipelineState {
  return {
    id: 'run-1', preset: 'custom', task: 'Keep the button', status: 'done', startedAt: 10,
    agents: {
      tester: { agentId: 'tester', name: 'Tester', status: 'done', tokensUsed: 1, logs: Array.from({ length: 25 }, (_, i) => `l${i}`) },
    },
    chat: Array.from({ length: 90 }, (_, i) => ({ agentId: 'tester', name: 'Tester', text: `m${i}`, revision: 0, at: i })),
    pendingQuestions: [],
    ...over,
  }
}

describe('live view snapshots', () => {
  it('keeps the latest lines and one snapshot per run', () => {
    const slim = slimLive(state())
    expect(slim.agents.tester.logs).toHaveLength(20)
    expect(slim.agents.tester.logs[0]).toBe('l5')
    expect(slim.agents.tester.name).toBe('Tester')
    expect(slim.chat).toHaveLength(80)
    expect(slim.chat?.[0].text).toBe('m10')
    expect(slim.pendingQuestions).toEqual([])
    const snaps = [1, 2, 3].reduce((list, n) => rememberLive(list, {
      key: n === 3 ? 'a' : String(n), project: 'p', state: state({ id: String(n) }),
    }, 2), [] as ReturnType<typeof rememberLive>)
    expect(snaps.map((s) => s.state.id)).toEqual(['2', '3'])
  })

  it('rebuilds the team from the run folder when the page is refreshed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aiw-live-'))
    writeFileSync(join(dir, 'run.json'), JSON.stringify({
      id: 'abc', trade: 'team', task: 'Keep the button', status: 'done', startedAt: 100,
      agents: [
        { id: 'aicc-requirements-analyst', name: 'Analyst', emoji: '🔎' },
        { id: 'tester', name: 'Tester' },
      ],
    }))
    const steps = join(dir, 'steps')
    mkdirSync(steps)
    writeFileSync(join(steps, '02-aicc-requirements-analyst.md'), 'The preferences button stays on the screen.')
    writeFileSync(join(steps, '04-tester-rev1.md'), 'RESULT: PASS')
    const view = liveFromDir(dir, false)
    expect(view).toMatchObject({ id: 'abc', trade: 'team', status: 'done', task: 'Keep the button' })
    expect(view!.agents['aicc-requirements-analyst']).toMatchObject({ name: 'Analyst', status: 'done' })
    expect(view!.agents.tester.status).toBe('done')
    expect(view!.chat!.map((l) => [l.agentId, l.revision, l.text])).toEqual([
      ['aicc-requirements-analyst', 0, 'The preferences button stays on the screen.'],
      ['tester', 1, 'RESULT: PASS'],
    ])
  })

  it('uses the saved conversation and does not pretend an interrupted run is still going', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aiw-live-'))
    writeFileSync(join(dir, 'run.json'), JSON.stringify({
      id: 'abc', task: 'Keep the button', status: 'running', startedAt: 50,
      agents: [{ id: 'tester', name: 'Tester' }],
    }))
    writeFileSync(join(dir, 'live.json'), JSON.stringify({
      id: 'from-file', task: '', status: 'running', preset: 'custom', startedAt: 50,
      agents: { tester: { agentId: 'tester', name: 'Tester', status: 'running', tokensUsed: 0, logs: ['working'] } },
      chat: [{ agentId: 'owner', name: 'You', text: 'Look at the header.', revision: 0, at: 60 }],
      pendingQuestions: [],
    }))
    const stopped = liveFromDir(dir, false)
    expect(stopped!.status).toBe('error')
    expect(stopped!.agents.tester.status).toBe('error')
    expect(stopped!.task).toBe('Keep the button')
    expect(stopped!.chat![0].text).toBe('Look at the header.')
    expect(liveFromDir(dir, true)!.status).toBe('running')
    expect(liveFromDir(join(dir, 'missing'), false)).toBeNull()
  })
})
