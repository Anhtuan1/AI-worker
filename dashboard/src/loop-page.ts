// dashboard/src/loop-page.ts
// "Improvement loop": the always-on cycle made visible. For each project: is the loop on, where the current
// cycle is (discover → propose → build → review → learn), what it did recently, and one click to run a cycle.
import { api, esc, type ControlProject, type QueueItem } from './api.js'

const STEPS: Array<[string, string, string]> = [
  ['🔍', 'Discover', 'The PO reads the project (code, results, lessons) and looks for gaps.'],
  ['💡', 'Propose', 'Ideas go to the Backlog with a risk level. You approve, or "build" mode takes low/medium risk itself.'],
  ['🛠', 'Build', 'The project team does the approved work in its own run folder.'],
  ['✅', 'Review', 'The reviewer checks the result against the plan and the rules; rejected work goes back once to be fixed.'],
  ['📚', 'Learn', 'Reviewer notes become lessons and skills, so the next cycle starts smarter.'],
]

export class LoopPage {
  private projects: ControlProject[] = []
  private queue: QueueItem[] = []
  private master = false

  constructor(private el: HTMLElement, private go: (project: string, tab: string) => void, private reload: () => void, private setMaster: (on: boolean) => Promise<void>) {
    el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement
      const cyc = t.closest<HTMLElement>('[data-lp-cycle]')?.dataset.lpCycle
      if (cyc) { void api(`/api/projects/${encodeURIComponent(cyc)}/discover`, {}).then(() => this.go(cyc, 'watch')).catch((err: Error) => alert(err.message)); return }
      const cfg = t.closest<HTMLElement>('[data-lp-go]')?.dataset.lpGo
      if (cfg) { const [p, tab] = cfg.split('|'); this.go(p, tab) }
    })
    el.addEventListener('change', async (e) => {
      const t = e.target as HTMLInputElement
      if (t.dataset.lpMaster !== undefined) { await this.setMaster(t.checked); return }
      const name = t.dataset.lpToggle
      if (!name) return
      if (t.checked && !confirm(`Turn on always-on for ${name}? The PO will keep proposing improvements. Nothing goes to a live server unless you allow it in Project settings.`)) { t.checked = false; return }
      try { await api(`/api/projects/${encodeURIComponent(name)}/autopilot`, { enabled: t.checked }); this.reload() } catch (err) { alert((err as Error).message); t.checked = !t.checked }
    })
  }

  set(d: { projects?: ControlProject[]; queue?: QueueItem[]; master?: boolean }): void {
    if (d.projects) this.projects = d.projects
    if (d.queue) this.queue = d.queue
    if (d.master !== undefined) this.master = d.master
    if (this.el.classList.contains('active')) this.render()
  }

  render(): void {
    const auto = this.queue.filter((q) => q.source === 'autopilot')
    const on = this.projects.filter((p) => p.autopilot?.enabled).length
    this.el.innerHTML = `<div class="lp">
      <div class="lp-head"><div><h1>∞ Improvement loop</h1>
        <div class="wb-note">The system keeps improving each project on its own: it looks for gaps, proposes, builds, reviews and learns — then starts again. ${on} of ${this.projects.length} projects are in the loop.</div></div>
        <label class="lp-master"><span>Master switch</span><label class="switch"><input type="checkbox" data-lp-master ${this.master ? 'checked' : ''}><span></span></label></label></div>
      ${this.master ? '' : '<div class="lp-warn">The master switch is off: no project loops until you turn it on.</div>'}
      <ol class="lp-cycle">${STEPS.map(([ic, name, text], i) => `<li><span class="lp-ic">${ic}</span><b>${i + 1}. ${name}</b><span>${text}</span></li>`).join('')}</ol>
      <div class="lp-grid">${this.projects.map((p) => this.card(p, auto.filter((q) => q.project === p.name))).join('') || '<div class="wb-empty">Add a project first.</div>'}</div>
    </div>`
  }

  private stage(items: QueueItem[]): number {
    const cur = items.find((q) => q.status === 'running') ?? items.find((q) => q.status === 'queued' || q.status === 'waiting')
    if (!cur) return -1
    if (cur.trade === 'po') return cur.status === 'running' ? 0 : 1
    return cur.status === 'running' ? 2 : 1
  }

  private card(p: ControlProject, items: QueueItem[]): string {
    const ap = p.autopilot
    const enabled = !!ap?.enabled
    const stage = this.stage(items)
    const recent = [...items].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6)
    const done = items.filter((q) => q.status === 'done').length
    const approved = items.filter((q) => q.verdict === 'approved').length
    const self = /[\\/]AI-worker$/i.test(p.path)
    return `<div class="lp-card ${enabled ? 'on' : ''}">
      <div class="lp-card-head"><b>${esc(p.name)}</b>${self ? '<span class="wb-badge run" title="This project is AI-Worker itself">self</span>' : ''}
        <label class="switch sm" title="Always-on for this project"><input type="checkbox" data-lp-toggle="${esc(p.name)}" ${enabled ? 'checked' : ''}><span></span></label></div>
      <div class="lp-steps">${STEPS.map(([ic, name], i) => `<span class="lp-step ${i === stage ? 'now' : ''}" title="${name}">${ic}</span>`).join('<i>→</i>')}</div>
      <div class="lp-facts">
        <span>Mode <b>${enabled ? (ap!.mode === 'build' ? 'builds low/medium risk' : 'proposes, you approve') : 'off'}</b></span>
        <span>Today <b>${ap?.runsToday ?? 0}/${ap?.maxRunsPerDay ?? 0}</b> runs · every ≥ ${ap?.minGapMinutes ?? 0} min</span>
        <span>Apply to project <b>${ap?.autoApply ? 'automatic' : 'asks you'}</b> · Live server <b>${ap?.deploy === 'auto' ? 'automatic' : ap?.deploy === 'ask' ? 'asks you' : 'never'}</b></span>
        <span>Loop results <b>${done}</b> runs, <b>${approved}</b> approved by the reviewer</span>
        ${ap?.goal ? `<span>Goal <b>${esc(ap.goal.slice(0, 160))}</b></span>` : ''}
      </div>
      <div class="lp-recent">${recent.map((q) => `<div><span class="lp-st ${q.status}">${q.status}</span> ${esc(q.trade === 'po' ? 'PO looks for improvements' : (q.task ?? '').split('\n')[0].slice(0, 90))}</div>`).join('') || '<span class="wb-note">No loop activity yet.</span>'}</div>
      <div class="lp-acts"><button class="wb-btn sm primary" data-lp-cycle="${esc(p.name)}">▶ Run one cycle now</button>
        <button class="wb-btn sm" data-lp-go="${esc(p.name)}|backlog">💡 Proposals</button>
        <button class="wb-btn sm" data-lp-go="${esc(p.name)}|psettings">⚙ Configure</button></div>
    </div>`
  }
}
