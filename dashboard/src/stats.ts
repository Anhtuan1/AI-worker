// dashboard/src/stats.ts
// "Run Statistics" editor: how much the teams ran in the last 14 days, how often reviewers approved, how long runs take.
import { api, esc, type RunInfo } from './api.js'
import { reg, host } from './ext.js'
import { runStats, outcomeOf, fmtDuration, type RunStats } from './stats-calc.js'

const OUTCOME: Record<string, [string, string]> = { approved: ['✓', 'approved'], rejected: ['✗', 'rejected'], failed: ['⚠', 'failed'], running: ['⟳', 'running'], done: ['•', 'done'] }
const dayLabel = (key: string) => { const [, m, d] = key.split('-'); return `${Number(d)}/${Number(m)}` }

function chart(s: RunStats): string {
  const max = Math.max(1, ...s.perDay.map((d) => d.count))
  const bars = s.perDay.map((d, i) => {
    const h = d.count ? Math.max(3, Math.round((d.count / max) * 100)) : 0
    return `<div class="st-col" data-tip="${esc(dayLabel(d.day))}: ${d.count} run${d.count === 1 ? '' : 's'}, ${d.approved} approved">
      <div class="st-bar" style="height:${h}%"></div><span class="st-x">${i % 2 === s.perDay.length % 2 ? '' : esc(dayLabel(d.day))}</span></div>`
  }).join('')
  return `<div class="st-chart" role="img" aria-label="Runs per day, last ${s.perDay.length} days">
    <div class="st-y"><span>${max}</span><span>0</span></div>
    <div class="st-plot">${bars}</div><div class="st-tip" hidden></div></div>`
}

export function registerStats(): void {
  reg.editor({
    id: 'core.stats', title: 'Run Statistics', icon: '📊',
    render(el) {
      const draw = async () => {
        let runs: RunInfo[] = []
        try { runs = await api<RunInfo[]>('/api/runs') } catch (e) { el.innerHTML = `<div class="wb-empty">${esc((e as Error).message)}</div>`; return }
        const s = runStats(runs, Date.now())
        const tile = (label: string, value: string, note = '') => `<div class="st-tile"><div class="st-v">${value}</div><div class="st-l">${label}</div>${note ? `<div class="tdim">${note}</div>` : ''}</div>`
        el.innerHTML = `<div class="st"><div class="st-head"><h2>Run statistics</h2><span class="tdim">last 14 days · all projects</span><button class="sb-btn" data-st-reload>⟳</button></div>
          <div class="st-tiles">
            ${tile('Runs', String(s.total), s.running ? `${s.running} running now` : '')}
            ${tile('Approved by reviewer', s.approvalRate === null ? '–' : `${Math.round(s.approvalRate * 100)}%`, `✓ ${s.approved} · ✗ ${s.rejected} · ⚠ ${s.failed}`)}
            ${tile('Typical run time', s.medianMs ? fmtDuration(s.medianMs) : '–', 'median')}
            ${tile('Agent time in total', s.totalMs ? fmtDuration(s.totalMs) : '–')}
          </div>
          <h3>Runs per day</h3>${chart(s)}
          <h3>By project</h3>
          <table class="st-table"><thead><tr><th>Project</th><th>Runs</th><th>✓ Approved</th><th>✗ Rejected</th><th>⚠ Failed</th><th>Typical time</th><th>Last run</th></tr></thead>
          <tbody>${s.perProject.map((p) => `<tr data-st-project="${esc(p.project)}" title="Open this project's results"><td>${esc(p.project)}</td><td>${p.runs}</td><td>${p.approved}</td><td>${p.rejected}</td><td>${p.failed}</td><td>${p.medianMs ? fmtDuration(p.medianMs) : '–'}</td><td>${new Date(p.last).toLocaleString()}</td></tr>`).join('') || '<tr><td colspan="7" class="tdim">No runs in the last 14 days.</td></tr>'}</tbody></table>
          <h3>Slowest runs</h3>
          <div class="st-slow">${s.slowest.map((r) => { const [ic, word] = OUTCOME[outcomeOf(r)]; return `<button class="st-run" data-st-project="${esc(r.project)}"><span class="st-o ${word}">${ic} ${word}</span><b>${fmtDuration(r.ms)}</b><span class="tdim">${esc(r.project)}</span><span class="st-task">${esc((r.task ?? r.id).split('\n')[0].slice(0, 120))}</span></button>` }).join('') || '<div class="tdim">No finished runs yet.</div>'}</div>
          <p class="wb-note">Token counts are not shown: runs through the Claude CLI do not report them.</p></div>`
      }
      el.addEventListener('click', (e) => {
        const t = e.target as HTMLElement
        if (t.closest('[data-st-reload]')) { void draw(); return }
        const p = t.closest<HTMLElement>('[data-st-project]')?.dataset.stProject
        if (p) host.go(p, 'results')
      })
      el.addEventListener('mouseover', (e) => {
        const col = (e.target as HTMLElement).closest<HTMLElement>('.st-col')
        const tip = el.querySelector<HTMLElement>('.st-tip')
        if (!tip) return
        if (!col) { tip.hidden = true; return }
        tip.textContent = col.dataset.tip ?? ''
        tip.hidden = false
        const box = el.querySelector<HTMLElement>('.st-chart')!.getBoundingClientRect(), c = col.getBoundingClientRect()
        // centred on the bar, but kept inside the chart at both ends
        const half = tip.offsetWidth / 2
        tip.style.left = `${Math.min(box.width - half, Math.max(half, c.left - box.left + c.width / 2))}px`
      })
      el.addEventListener('mouseleave', () => { const tip = el.querySelector<HTMLElement>('.st-tip'); if (tip) tip.hidden = true })
      reg.on('queueFinished', () => void draw())
      void draw()
    },
  })
  reg.command({ id: 'view.stats', title: 'View: Run Statistics', run: () => host.go(host.currentProject(), 'ext:core.stats') })
}
