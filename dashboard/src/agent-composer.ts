// dashboard/src/agent-composer.ts
// The agent panel's composer (like the agent side panel in Antigravity / Copilot Chat):
// pick a project and a team, describe the work, Enter sends it to the queue. Recent requests show their state.
import { api, esc, type ControlProject, type QueueItem } from './api.js'

export class AgentComposer {
  private projects: ControlProject[] = []
  private queue: QueueItem[] = []
  private project: string | null = null
  private msg = ''

  constructor(private el: HTMLElement, private onSent: (project: string, started: boolean) => void, private onOpen: (item: QueueItem) => void) {
    el.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement
      if (t.id === 'ac-text' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void this.send() }
    })
    el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement
      if (t.closest('#ac-send')) { void this.send(); return }
      const id = t.closest<HTMLElement>('[data-ac-item]')?.dataset.acItem
      const it = id ? this.queue.find((q) => q.id === id) : undefined
      if (it) this.onOpen(it)
    })
    el.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement
      if (t.id === 'ac-project') { this.project = t.value; this.render(true) }
    })
    el.addEventListener('input', (e) => {
      const t = e.target as HTMLTextAreaElement
      if (t.id === 'ac-text') { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 220)}px` }
    })
  }

  setProjects(p: ControlProject[]): void { this.projects = p; if (!this.project || !p.some((x) => x.name === this.project)) this.project = p[0]?.name ?? null; this.render(true) }
  setProject(name: string | null): void { if (name && name !== this.project) { this.project = name; this.render(true) } }
  setQueue(q: QueueItem[]): void { this.queue = q; this.render(true) }

  private get p(): ControlProject | undefined { return this.projects.find((x) => x.name === this.project) }

  private render(keepText = false): void {
    const old = this.el.querySelector<HTMLTextAreaElement>('#ac-text')
    const text = keepText ? old?.value ?? '' : ''
    const focused = document.activeElement === old
    const p = this.p
    const mine = this.queue.filter((q) => q.project === this.project && q.kind === 'task').sort((a, b) => b.createdAt - a.createdAt).slice(0, 6)
    const trades = (p?.trades ?? []).filter((t) => t.id !== 'po')
    const S: Record<string, string> = { running: '● working', waiting: '⏳ waiting for you', queued: '◌ queued', done: '✓ done', failed: '⚠ failed', cancelled: '■ cancelled', skipped: '↷ skipped' }
    this.el.innerHTML = `
      <div class="ac-history">${mine.length ? mine.reverse().map((q) => `
        <button class="ac-msg" data-ac-item="${esc(q.id)}"><span class="ac-who">${q.source === 'autopilot' ? '∞ Always-on' : 'You'}</span><span class="ac-text">${esc((q.task ?? '').split('\n')[0].slice(0, 220))}</span>
        <span class="ac-state ${q.status}">${S[q.status] ?? q.status}${q.verdict === 'rejected' ? ' · reviewer rejected' : q.verdict === 'approved' ? ' · reviewer approved' : ''}</span></button>`).join('')
        : `<div class="ac-empty"><b>Ask your AI team</b><span>Describe what you want built or fixed. The team plans, does the work and a reviewer checks it. Press Enter to send, Shift+Enter for a new line.</span></div>`}</div>
      <div class="ac-box">
        <textarea id="ac-text" rows="2" placeholder="${p ? `Ask ${esc(p.name)}'s team to do something…` : 'Add a project first'}" ${p ? '' : 'disabled'}>${esc(text)}</textarea>
        <div class="ac-row">
          <select id="ac-project" title="Project">${this.projects.map((x) => `<option ${x.name === this.project ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          <select id="ac-trade" title="Team">${trades.map((t) => `<option value="${esc(t.id)}" ${t.id === p?.defaultTrade ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
          <button id="ac-send" class="ac-send" title="Send (Enter)" ${p ? '' : 'disabled'}>➤</button>
        </div>
        ${this.msg ? `<div class="ac-note">${esc(this.msg)}</div>` : ''}
      </div>`
    const h = this.el.querySelector('.ac-history')
    if (h) h.scrollTop = h.scrollHeight
    if (focused) { const t = this.el.querySelector<HTMLTextAreaElement>('#ac-text'); t?.focus(); t?.setSelectionRange(t.value.length, t.value.length) }
  }

  private async send(): Promise<void> {
    const box = this.el.querySelector<HTMLTextAreaElement>('#ac-text')
    const task = box?.value.trim() ?? ''
    const p = this.p
    if (!task || !p) return
    const trade = this.el.querySelector<HTMLSelectElement>('#ac-trade')?.value || p.defaultTrade
    try {
      const r = await api<{ waiting: boolean }>('/api/runs', { project: p.name, trade, task, deploy: false, autoApprove: false })
      if (box) box.value = ''
      this.msg = r.waiting ? 'Queued — it starts when this project is free.' : ''
      this.render()
      this.onSent(p.name, !r.waiting)
    } catch (e) { this.msg = (e as Error).message; this.render(true) }
  }
}
