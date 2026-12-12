// Home: one card per project (what it is, its team, what is going on) and "＋ New project".
import { api, esc, type ControlProject, type QueueItem } from './api.js'

export class Home {
  private projects: ControlProject[] = []
  private queue: QueueItem[] = []

  constructor(private el: HTMLElement, private openProject: (name: string) => void, private newProject: () => void) {
    el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement
      if (t.closest('[data-new]')) { this.newProject(); return }
      const p = t.closest<HTMLElement>('[data-open]')?.dataset.open
      if (p) this.openProject(p)
    })
  }

  async load(): Promise<void> {
    try { this.projects = (await api<{ projects: ControlProject[] }>('/api/control')).projects } catch (e) {
      this.el.innerHTML = `<div class="wb-empty">${esc((e as Error).message)}</div>`; return
    }
    this.render()
  }

  setQueue(q: QueueItem[]): void { this.queue = q; if (this.projects.length) this.render() }

  private render(): void {
    const running = this.queue.filter((q) => q.status === 'running').length
    const waiting = this.queue.filter((q) => q.status === 'waiting').length
    this.el.innerHTML = `<div class="home">
      <div class="home-head"><div><h1>Your projects</h1>
        <div class="wb-note">${this.projects.length} projects${running ? ` · <b class="on">● ${running} running</b>` : ''}${waiting ? ` · <b class="warn">⏳ ${waiting} waiting for your approval</b>` : ''}</div></div>
        <button class="wb-btn primary" data-new>＋ New project</button></div>
      <div class="home-grid">
        ${this.projects.map((p) => this.card(p)).join('')}
        <button class="home-card home-new" data-new><span class="home-plus">＋</span><b>New project</b>
          <span class="wb-note">Pick a folder → the AI learns the project → the AI proposes a team → give work</span></button>
      </div></div>`
  }

  private card(p: ControlProject): string {
    const team = p.trades.find((t) => t.id === p.defaultTrade)
    const mine = this.queue.filter((q) => q.project === p.name)
    const run = mine.find((q) => q.status === 'running')
    const waiting = mine.filter((q) => q.status === 'queued' || q.status === 'waiting').length
    const last = [...mine].filter((q) => q.finishedAt).sort((a, b) => b.finishedAt! - a.finishedAt!)[0]
    const summary = p.profile?.description || p.profile?.summary
    return `<button class="home-card ${run ? 'busy' : ''}" data-open="${esc(p.name)}">
      <div class="home-card-head"><b>${esc(p.name)}</b>${p.autopilot?.enabled ? '<span class="wb-badge ok" title="Always-on">∞</span>' : ''}</div>
      <div class="home-sum">${summary ? esc(summary.split('\n')[0].slice(0, 180)) : '<span class="wb-note">No description yet. Open the project and click "Re-scan with AI".</span>'}</div>
      ${p.profile?.stack?.length ? `<div class="wb-chips static">${p.profile.stack.slice(0, 5).map((s) => `<span>${esc(s)}</span>`).join('')}</div>` : ''}
      <div class="home-team">${(team?.agents ?? []).map((a) => `<span title="${esc(a)}">${esc([...a][0] ?? '🤖')}</span>`).join('')}<span class="wb-note">${team ? `${team.agents.length} agent` : ''}</span></div>
      <div class="home-status">${run ? `<span class="wb-badge run">● Working on: ${esc((run.task ?? '').split('\n')[0].slice(0, 50))}</span>` : waiting ? `<span class="wb-badge warn">${waiting} waiting</span>` : last ? `<span class="wb-note">Last task: ${last.status === 'done' ? (last.verdict === 'rejected' ? '✗ rejected' : '✓ done') : last.status === 'failed' ? '⚠ failed' : last.status === 'cancelled' ? 'cancelled' : last.status} · ${new Date(last.finishedAt!).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>` : '<span class="wb-note">No tasks yet</span>'}</div>
    </button>`
  }
}
