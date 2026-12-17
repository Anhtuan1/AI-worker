// "New task" tab: choose project + team, write the task, start.
import { api, esc, type ControlProject, type QueueItem, type Workflow } from './api.js'
import { WorkBoard } from './work-board.js'

export class TaskForm {
  private projects: ControlProject[] = []
  private busy = false
  projects_ = () => this.projects
  private queue: QueueItem[] = []
  /** Project workspace: the form is for this project only, and can target one agent */
  private locked: string | null = null
  private workflows: Workflow[] = []
  private agent = ''
  private work = new WorkBoard()

  async setProject(name: string | null, agent = ''): Promise<void> {
    this.locked = name
    this.agent = agent
    this.workflows = name ? await api<Workflow[]>(`/api/projects/${encodeURIComponent(name)}/workflows`).catch(() => []) : []
    await this.load()
  }

  constructor(private el: HTMLElement, private onStarted: () => void) { void this.load() }

  async load(): Promise<void> {
    try {
      this.projects = (await api<{ projects: ControlProject[] }>('/api/control')).projects
      this.render()
    } catch {
      this.el.innerHTML = `<div class="wb-empty">This instance is for watching only. Open <code>ai-worker ui</code> to give work from the UI.</div>`
    }
  }

  setBusy(busy: boolean): void {
    if (busy === this.busy) return
    this.busy = busy
    this.syncButton()
  }

  private q<T extends HTMLElement>(s: string): T { return this.el.querySelector(s) as T }

  private render(): void {
    if (!this.projects.length) {
      this.el.innerHTML = `<div class="wb-empty">No projects yet. Open <b>Project</b> and click <b>＋ Add project</b>.</div>`
      return
    }
    const shown = this.locked ? this.projects.filter((p) => p.name === this.locked) : this.projects
    this.el.innerHTML = `
      <form class="wb-form">
        <h2>${this.locked ? 'New task' : 'Give work to the team'}</h2>
        <div class="wb-two">
          <label class="${this.locked ? 'hidden' : ''}">Project<select id="tf-project">${shown.map((p) => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join('')}</select></label>
          <label>${this.locked ? 'Workflow' : 'Team'}<select id="tf-trade"></select></label>
          ${this.locked ? '<label>Give to<select id="tf-agent"></select></label>' : ''}
        </div>
        <div id="tf-info" class="wb-note"></div>
        <label>Task<textarea id="tf-task" rows="7" placeholder="Describe the result you want…"></textarea></label>
        <div class="wb-check">
          <label><input type="checkbox" id="tf-redo" checked> If a reviewer rejects, try again</label>
          <label class="sub">Rounds <input type="number" id="tf-rounds" min="1" max="99" value="4"></label>
          <span class="wb-note">Each round keeps the earlier reasons and can add detail. 3, 4, or more.</span>
          <label><input type="checkbox" id="tf-forever"> Until I stop</label>
          <span class="wb-note">For continuous optimization or a stream of new ideas. It does not stop by itself. Stop or Cancel ends it.</span>
        </div>
        <div id="tf-starters" class="wb-chips"></div>
        <div id="tf-deploy" class="wb-check"></div>
        <div class="wb-actions"><button class="wb-btn primary" type="submit" id="tf-go">▶ Start</button><span class="wb-note" id="tf-msg"></span></div>
        <section class="wb-queue"><h3>Queue</h3><div id="tf-queue"></div></section>
      </form>
      <section id="tf-work"></section>`
    this.q('#tf-project').addEventListener('change', () => { this.fillTrades(); this.syncButton(); this.syncWork() })
    this.q('#tf-trade').addEventListener('change', () => { this.fillAgents(); this.fillInfo(); this.syncWork() })
    this.el.querySelector('#tf-agent')?.addEventListener('change', (e) => { this.agent = (e.target as HTMLSelectElement).value; this.fillInfo() })
    this.q('#tf-starters').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button')
      if (b) this.q<HTMLTextAreaElement>('#tf-task').value = b.title
    })
    this.q('#tf-deploy').addEventListener('change', () => this.syncDeploy())
    this.el.querySelector('#tf-redo')?.addEventListener('change', () => this.syncRounds())
    this.el.querySelector('#tf-forever')?.addEventListener('change', () => this.syncRounds())
    this.syncRounds()
    this.q('#tf-queue').addEventListener('click', (e) => void this.queueAction(e.target as HTMLElement))
    this.q('form').addEventListener('submit', (e) => { e.preventDefault(); void this.start() })
    this.fillTrades()
    this.syncButton()
    this.renderQueue()
    this.syncWork()
  }

  private syncWork(): void {
    const project = this.el.querySelector<HTMLSelectElement>('#tf-project')
    const trade = this.el.querySelector<HTMLSelectElement>('#tf-trade')
    const host = this.el.querySelector<HTMLElement>('#tf-work')
    if (project && host) this.work.mount(host, project.value, trade?.value || '')
  }

  private project = () => this.projects.find((p) => p.name === this.q<HTMLSelectElement>('#tf-project').value)!

  private fillTrades(): void {
    const p = this.project()
    this.q('#tf-trade').innerHTML = p.trades.map((t) =>
      `<option value="${esc(t.id)}" ${t.id === p.defaultTrade ? 'selected' : ''}>${esc(t.name)}${t.status === 'preview' ? ' (preview)' : ''}</option>`).join('')
    this.fillAgents()
    this.fillInfo()
  }

  /** "Give to": the whole team, or one agent of the chosen workflow */
  private fillAgents(): void {
    const sel = this.el.querySelector<HTMLSelectElement>('#tf-agent')
    if (!sel) return
    const w = this.workflows.find((x) => x.id === this.q<HTMLSelectElement>('#tf-trade').value)
    const agents = w ? w.pipeline.map((id) => w.agents.find((a) => a.id === id)!).filter(Boolean) : []
    if (!agents.some((a) => a.id === this.agent)) this.agent = ''
    sel.innerHTML = `<option value="">👥 Whole team (runs the flow)</option>${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === this.agent ? 'selected' : ''}>${a.emoji} ${esc(a.name)}${a.receivesChecks ? ' (reviewer)' : ''}</option>`).join('')}`
  }

  private fillInfo(): void {
    const p = this.project()
    const t = p.trades.find((x) => x.id === this.q<HTMLSelectElement>('#tf-trade').value)
    if (!t) return
    const m = p.models
    const w = this.workflows.find((x) => x.id === t.id)
    const one = this.agent && w?.agents.find((a) => a.id === this.agent)
    this.q('#tf-info').innerHTML = (one
      ? `${one.emoji} <b>${esc(one.name)}</b> does this task${one.receivesChecks ? '' : '; the reviewers after it check, and rejected work comes back to it'}. When the run finishes, each agent saves what it learned about this project.`
      : `${esc(t.description)}<br><b>${t.agents.map(esc).join(' → ')}</b><br>When the run finishes, each agent saves what it learned about this project.`) +
      `<br>AI: ${m ? esc([...new Set(Object.values(m))].join(', ')) : 'claude-cli (default)'} · Folder: ${esc(p.path)}`
    this.q('#tf-deploy').innerHTML = p.deploy
      ? `<label><input type="checkbox" id="tf-dep"> Deploy when done (${esc(p.deploy)}), only if the reviewer approves</label>
         <label class="sub"><input type="checkbox" id="tf-auto" disabled> Don't ask me again before deploying</label>`
      : `<span class="wb-note">This project has no <code>.ai-worker/deploy.json</code> so it cannot be deployed yet.</span>`
    this.q('#tf-starters').innerHTML = t.starterTasks.map((s) =>
      `<button type="button" title="${esc(s)}">${esc(s.length > 90 ? s.slice(0, 90) + '…' : s)}</button>`).join('')
  }

  private syncDeploy(): void {
    const dep = this.el.querySelector<HTMLInputElement>('#tf-dep'), auto = this.el.querySelector<HTMLInputElement>('#tf-auto')
    if (dep && auto) { auto.disabled = !dep.checked; if (!dep.checked) auto.checked = false }
  }

  private syncRounds(): void {
    const redo = this.el.querySelector<HTMLInputElement>('#tf-redo')
    const rounds = this.el.querySelector<HTMLInputElement>('#tf-rounds')
    const forever = this.el.querySelector<HTMLInputElement>('#tf-forever')
    if (!redo || !rounds || !forever) return
    forever.disabled = !redo.checked
    if (!redo.checked) forever.checked = false
    rounds.disabled = !redo.checked || forever.checked
  }

  private syncButton(): void {
    const b = this.el.querySelector<HTMLButtonElement>('#tf-go')
    if (!b) return
    const name = this.el.querySelector<HTMLSelectElement>('#tf-project')?.value
    const waiting = this.queue.some((q) => q.project === name && (q.status === 'queued' || q.status === 'running'))
    b.textContent = waiting ? '＋ Add to queue' : '▶ Start'
  }

  /** Fill the form (follow-up from a result); the owner reviews and presses the button. */
  prefill(project: string, trade: string, task: string): void {
    const ps = this.el.querySelector<HTMLSelectElement>('#tf-project')
    if (!ps) return
    ps.value = project
    this.fillTrades()
    const ts = this.q<HTMLSelectElement>('#tf-trade')
    if (Array.from(ts.options).some((o) => o.value === trade)) { ts.value = trade; this.fillInfo(); this.syncWork() }
    const area = this.q<HTMLTextAreaElement>('#tf-task')
    area.value = task
    area.focus()
    area.setSelectionRange(0, 0)
  }

  setQueue(items: QueueItem[]): void {
    this.queue = items
    this.syncButton()
    this.renderQueue()
  }

  private renderQueue(): void {
    const box = this.el.querySelector('#tf-queue')
    if (!box) return
    const mine = this.locked ? this.queue.filter((q) => q.project === this.locked) : this.queue
    const open = mine.filter((q) => ['queued', 'waiting', 'running'].includes(q.status))
    const recent = mine.filter((q) => !open.includes(q)).slice(-6).reverse()
    const waiting = open.filter((q) => q.status !== 'running' && !q.after)
    const row = (q: QueueItem) => {
      const w = waiting.indexOf(q)
      const order = w < 0 || waiting.length < 2 ? '' : `<span class="q-move">${w > 0 ? `<button type="button" class="wb-btn sm icon" data-move="${q.id}" data-to="top" title="Move to front">⤒</button><button type="button" class="wb-btn sm icon" data-move="${q.id}" data-to="up" title="Move up">↑</button>` : ''}${w < waiting.length - 1 ? `<button type="button" class="wb-btn sm icon" data-move="${q.id}" data-to="down" title="Move down">↓</button>` : ''}</span>`
      const label = q.kind === 'deploy'
        ? `⬆ Deploy${q.runs ? ` (${q.runs.length} run)` : ': result of the task above'}`
        : esc((q.task ?? '').slice(0, 140))
      const buttons = [
        q.kind === 'deploy' && !q.approved && (q.status === 'waiting' || q.status === 'queued') ? `<button type="button" class="wb-btn primary sm" data-approve="${q.id}">✓ Approve deploy</button>` : '',
        q.status === 'queued' || q.status === 'waiting' ? `<button type="button" class="wb-btn sm" data-cancel="${q.id}">Cancel</button>` : '',
        q.status === 'running' && q.kind === 'task' ? `<button type="button" class="wb-btn sm" data-cancel="${q.id}">Stop</button>` : '',
        ['failed', 'cancelled', 'skipped'].includes(q.status) || (q.status === 'done' && q.verdict === 'rejected') ? `<button type="button" class="wb-btn sm" data-retry="${q.id}">↻ Run again</button>` : '',
      ].join('') + order
      const st = QSTATE[q.status]
      return `<div class="q-row ${q.kind}"><span class="wb-badge ${st[1]}">${st[0]}${q.kind === 'deploy' && q.approved && q.status === 'queued' ? ' · approved' : ''}</span>
        <div class="q-main"><div>${label}</div><div class="wb-note">${q.source === 'autopilot' ? '∞ ' : ''}${esc(q.project)}${q.trade === 'po' ? ' · 🎯 PO proposal' : ''}${q.tokens ? ` · ${(q.tokens / 1000).toFixed(1)}k token` : ''}${q.note ? ' · ' + esc(q.note) : ''}</div></div>${buttons}</div>`
    }
    box.innerHTML = (open.map(row).join('') || '<div class="wb-note">Nothing waiting.</div>') +
      (recent.length ? `<details><summary class="wb-note">Recently finished (${recent.length})</summary>${recent.map(row).join('')}</details>` : '')
  }

  private async queueAction(t: HTMLElement): Promise<void> {
    const ap = t.closest<HTMLElement>('[data-approve]'), ca = t.closest<HTMLElement>('[data-cancel]'), re = t.closest<HTMLElement>('[data-retry]'), mv = t.closest<HTMLElement>('[data-move]')
    try {
      if (mv) await api(`/api/queue/${mv.dataset.move}/move`, { to: mv.dataset.to })
      if (ap && confirm('Deploy this task\'s files to the live server? The server\'s copies are backed up first and restored automatically if the site breaks.')) await api(`/api/queue/${ap.dataset.approve}/approve`, {})
      if (ca && confirm('Cancel this task?')) await api(`/api/queue/${ca.dataset.cancel}/cancel`, {})
      if (re) await api(`/api/queue/${re.dataset.retry}/retry`, {})
    } catch (e) { alert((e as Error).message) }
  }

  private async start(): Promise<void> {
    const msg = this.q('#tf-msg')
    const task = this.q<HTMLTextAreaElement>('#tf-task').value.trim()
    if (!task) { msg.textContent = 'Describe the task.'; return }
    try {
      const deploy = this.el.querySelector<HTMLInputElement>('#tf-dep')?.checked ?? false
      const autoApprove = this.el.querySelector<HTMLInputElement>('#tf-auto')?.checked ?? false
      if (autoApprove && !confirm('When the reviewer approves, the files will go to the live server without asking again. Continue?')) return
      const redo = this.el.querySelector<HTMLInputElement>('#tf-redo')?.checked ?? false
      const continuous = redo && (this.el.querySelector<HTMLInputElement>('#tf-forever')?.checked ?? false)
      const picked = Number(this.el.querySelector<HTMLInputElement>('#tf-rounds')?.value)
      const rounds = redo && !continuous ? Math.min(99, Math.max(1, Number.isFinite(picked) ? Math.round(picked) : 4)) : undefined
      const r = await api<{ waiting: boolean }>('/api/runs', { project: this.project().name, trade: this.q<HTMLSelectElement>('#tf-trade').value, task, deploy, autoApprove, ...(rounds ? { rounds } : {}), ...(continuous ? { continuous: true } : {}), ...(this.agent ? { agent: this.agent } : {}) })
      this.q<HTMLTextAreaElement>('#tf-task').value = ''
      msg.textContent = r.waiting ? 'Queued. It runs when this project is free.' : ''
      if (!r.waiting) this.onStarted()
    } catch (e) { msg.textContent = (e as Error).message }
  }
}

const QSTATE: Record<QueueItem['status'], [string, string]> = {
  queued: ['Queued', 'warn'], waiting: ['Waiting for you', 'warn'], running: ['● Running', 'run'], done: ['✓ Done', 'ok'],
  failed: ['✗ Error', 'bad'], skipped: ['Skipped', 'warn'], cancelled: ['Cancelled', 'warn'],
}
