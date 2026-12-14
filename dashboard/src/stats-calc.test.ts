import { describe, it, expect } from 'vitest'
import { runStats, outcomeOf, fmtDuration } from './stats-calc.js'

const H = 3600_000
const now = new Date(2026, 11, 14, 12, 0, 0).getTime()
const run = (project: string, ago: number, mins: number | null, status = 'done', verdict?: string) =>
  ({ project, id: `${project}-${ago}`, status, verdict, startedAt: now - ago * H, finishedAt: mins === null ? undefined : now - ago * H + mins * 60_000 })

describe('run statistics', () => {
  it('classifies outcomes', () => {
    expect(outcomeOf(run('a', 1, 5, 'done', 'approved'))).toBe('approved')
    expect(outcomeOf(run('a', 1, 5, 'done', 'rejected'))).toBe('rejected')
    expect(outcomeOf(run('a', 1, 5, 'failed'))).toBe('failed')
    expect(outcomeOf(run('a', 1, null, 'running'))).toBe('running')
  })

  it('counts the last 14 days, per day and per project', () => {
    const s = runStats([
      run('site', 1, 10, 'done', 'approved'), run('site', 2, 30, 'done', 'rejected'), run('tool', 3, 20, 'failed'),
      run('tool', 1, null, 'running'), run('site', 24 * 20, 5, 'done', 'approved'), // 20 days ago: outside
    ], now)
    expect(s).toMatchObject({ total: 4, approved: 1, rejected: 1, failed: 1, running: 1, medianMs: 20 * 60_000, totalMs: 60 * 60_000 })
    expect(s.approvalRate).toBeCloseTo(1 / 3)
    expect(s.perDay).toHaveLength(14)
    expect(s.perDay[13]).toEqual({ day: '2026-12-14', count: 4, approved: 1 })
    expect(s.perProject.map((p) => [p.project, p.runs, p.medianMs / 60_000])).toEqual([['site', 2, 20], ['tool', 2, 20]])
    expect(s.slowest[0].ms).toBe(30 * 60_000)
  })

  it('has no rate when nothing finished, and formats durations', () => {
    expect(runStats([], now).approvalRate).toBeNull()
    expect([fmtDuration(40_000), fmtDuration(12 * 60_000), fmtDuration(125 * 60_000)]).toEqual(['40 s', '12 min', '2 h 05 min'])
  })
})
