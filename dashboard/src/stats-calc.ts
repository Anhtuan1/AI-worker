// dashboard/src/stats-calc.ts
// Numbers for the Run Statistics page, from the run list. Pure (no DOM), unit-tested.

export interface RunLite { project: string; id: string; status: string; startedAt: number; finishedAt?: number; verdict?: string; task?: string }
export type Outcome = 'approved' | 'rejected' | 'failed' | 'running' | 'done'

export function outcomeOf(r: RunLite): Outcome {
  if (r.status === 'running') return 'running'
  const v = (r.verdict ?? '').toLowerCase()
  if (v.startsWith('approv')) return 'approved'
  if (v.startsWith('reject') || v.includes('change')) return 'rejected'
  if (/fail|error|cancel/.test(r.status)) return 'failed'
  return 'done'
}

const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

export interface RunStats {
  total: number; approved: number; rejected: number; failed: number; running: number
  /** approved / (approved + rejected + failed); null when nothing finished */
  approvalRate: number | null
  medianMs: number; totalMs: number
  perDay: Array<{ day: string; count: number; approved: number }>
  perProject: Array<{ project: string; runs: number; approved: number; rejected: number; failed: number; medianMs: number; last: number }>
  slowest: Array<RunLite & { ms: number }>
}

/** Stats over the runs started in the last `days` days (today included). */
export function runStats(all: RunLite[], now: number, days = 14): RunStats {
  const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1))
  const runs = all.filter((r) => r.startedAt >= start.getTime() && r.startedAt <= now)
  const out = runs.map((r) => ({ r, o: outcomeOf(r), ms: r.finishedAt && r.finishedAt > r.startedAt ? r.finishedAt - r.startedAt : null }))
  const count = (o: Outcome) => out.filter((x) => x.o === o).length
  const approved = count('approved'), rejected = count('rejected'), failed = count('failed')
  const durations = out.filter((x) => x.ms !== null).map((x) => x.ms!)
  const perDay: RunStats['perDay'] = []
  for (let i = 0; i < days; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i)
    const key = dayKey(d.getTime())
    const that = out.filter((x) => dayKey(x.r.startedAt) === key)
    perDay.push({ day: key, count: that.length, approved: that.filter((x) => x.o === 'approved').length })
  }
  const projects = [...new Set(runs.map((r) => r.project))]
  const perProject = projects.map((project) => {
    const mine = out.filter((x) => x.r.project === project)
    return {
      project, runs: mine.length,
      approved: mine.filter((x) => x.o === 'approved').length, rejected: mine.filter((x) => x.o === 'rejected').length, failed: mine.filter((x) => x.o === 'failed').length,
      medianMs: median(mine.filter((x) => x.ms !== null).map((x) => x.ms!)), last: Math.max(...mine.map((x) => x.r.startedAt)),
    }
  }).sort((a, b) => b.runs - a.runs || a.project.localeCompare(b.project))
  const judged = approved + rejected + failed
  return {
    total: runs.length, approved, rejected, failed, running: count('running'),
    approvalRate: judged ? approved / judged : null,
    medianMs: median(durations), totalMs: durations.reduce((a, b) => a + b, 0),
    perDay, perProject,
    slowest: out.filter((x) => x.ms !== null).sort((a, b) => b.ms! - a.ms!).slice(0, 5).map((x) => ({ ...x.r, ms: x.ms! })),
  }
}

/** "2 h 05 min", "12 min", "40 s" */
export function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}
