// "Project" tab: add/edit projects, the team and its AI, always-on mode and the backlog.
import { WorkflowPanel } from './workflow-panel.js'
import { RulesPanel } from './rules-panel.js'
import { PoChat } from './po-chat.js'
import { api, esc, type BacklogItem, type ControlProject, type Pack, type ProviderInfo, type Settings, type TeamAgent, cleanPath } from './api.js'

const RISK: Record<string, [string, string]> = { low: ['Low risk', 'ok'], medium: ['Medium risk', 'warn'], high: ['High risk', 'bad'] }
const BSTATE: Record<BacklogItem['status'], [string, string]> = {
  proposed: ['Proposed', 'warn'], approved: ['Approved, waiting', 'run'], queued: ['● In progress', 'run'],
  done: ['✓ Done', 'ok'], failed: ['✗ Not done', 'bad'], rejected: ['Dropped', 'warn'],
}

export class Projects {
  private projects: ControlProject[] = []
  private selected = ''
  private adding = false
  private backlog: BacklogItem[] = []
  private team: TeamAgent[] = []
  private settings: Settings | null = null
  private sub: 'auto' | 'backlog' | 'workflow' | 'rules' = 'auto'
  private poChat?: { project: string; el: HTMLElement }
  /** Inside a project workspace: only this project, only these sub-tabs */
  private focusSubs: Array<'auto' | 'backlog' | 'workflow' | 'rules'> | null = null
  /** Called after the project was removed (focus mode) */
  onRemoved: () => void = () => {}

  /** Show one project only (the app's project workspace). */
  focus(name: string, subs: Array<'auto' | 'backlog' | 'workflow' | 'rules'>): Promise<void> {
    if (this.selected !== name) this.poChat = undefined
    this.selected = name
    this.focusSubs = subs
    if (!subs.includes(this.sub)) this.sub = subs[0]
    this.adding = false
    return this.load()
  }

  constructor(private el: HTMLElement, private onChanged: () => void, private openRun: (project: string, id: string) => void,
    private giveTask: (project: string, trade: string, text: string) => void = () => {}) {
    // Panels in .pj-panel (workflow, rules, PO chat) handle their own events
    el.addEventListener('click', (e) => { const t = e.target as HTMLElement; if (!t.closest('.pj-panel')) void this.click(t) })
    el.addEventListener('change', (e) => {
      const t = e.target as HTMLElement
      if (t.id === 'ap-path') { const v = cleanPath((t as HTMLInputElement).value); if (v) void this.browse(v); return } // typed / pasted folder
      if (!t.closest('.pj-panel')) void this.change(t)
    })
    el.addEventListener('keydown', (e) => { const t = e.target as HTMLInputElement; if (t.id === 'ap-path' && e.key === 'Enter') { e.preventDefault(); const v = cleanPath(t.value); if (v) void this.browse(v) } }, true)
  }

  async load(): Promise<void> {
    try {
      const [c, s] = await Promise.all([api<{ projects: ControlProject[] }>('/api/control'), api<Settings>('/api/settings')])
      this.projects = c.projects
      this.settings = s
      if (!this.projects.some((p) => p.name === this.selected) && !this.focusSubs) this.selected = this.projects[0]?.name ?? ''
      if (!this.projects.length && !this.focusSubs) this.adding = true
      await this.loadDetail()
    } catch (e) {
      this.el.innerHTML = `<div class="wb-empty">${esc((e as Error).message)}</div>`
    }
  }

  /** Something changed on the server for this project (WS); refresh only what is visible. */
  async refresh(project?: string): Promise<void> {
    if (!this.el.classList.contains('active')) return
    // Workflow and rules panels keep their own state (an open editor, a chat): only refresh the data
    if (!this.adding && (this.sub === 'workflow' || this.sub === 'rules')) { await this.reloadProjects(); return }
    if (project && project !== this.selected) { await this.load(); return }
    // Do not wipe a form the owner is typing in
    if (this.el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement!.tagName)) return
    await this.load()
  }

  /** Refresh the project list data only (a panel saved something) */
  private async reloadProjects(): Promise<void> {
    try { this.projects = (await api<{ projects: ControlProject[] }>('/api/control')).projects } catch { /* keep */ }
  }

  private get p(): ControlProject | undefined { return this.projects.find((x) => x.name === this.selected) }

  private async loadDetail(): Promise<void> {
    const p = this.p
    if (p && !this.adding) {
      const [b, t] = await Promise.all([
        api<{ items: BacklogItem[] }>(`/api/projects/${enc(p.name)}/backlog`),
        api<TeamAgent[]>(`/api/projects/${enc(p.name)}/team`).catch(() => [] as TeamAgent[]),
      ])
      this.backlog = b.items
      this.team = t
    }
    this.render()
  }

  private render(): void {
    const list = this.projects.map((p) => `
      <button class="pj-item ${p.name === this.selected && !this.adding ? 'active' : ''}" data-select="${esc(p.name)}">
        <span class="pj-name">${p.busy ? '<i class="dot run"></i>' : ''}${esc(p.name)}</span>
        <span class="pj-sub">${p.autopilot?.enabled ? '<b class="on">∞ Always-on</b>' : 'Manual'} · ${esc(p.trades.find((t) => t.id === p.defaultTrade)?.name ?? p.defaultTrade ?? '')}</span>
      </button>`).join('')
    this.el.innerHTML = this.focusSubs ? `<div class="pj-detail focus">${this.p ? this.detail(this.p) : ''}</div>` : `
      <div class="pj-list">${list}<button class="wb-btn pj-add" data-add>＋ Add project</button></div>
      <div class="pj-detail">${this.adding ? this.addForm() : this.p ? this.detail(this.p) : '<div class="wb-empty">No projects yet.</div>'}</div>`
    if (this.adding) void this.browse(this.q<HTMLInputElement>('#ap-path')?.value || '')
    const p = this.p
    const wfBox = this.q('#pj-workflow'), rlBox = this.q('#pj-rules'), poBox = this.q('#pj-pochat')
    if (p && wfBox) new WorkflowPanel(wfBox, p, () => { this.onChanged(); void this.reloadProjects() }, (trade, text) => this.giveTask(p.name, trade, text))
    if (p && rlBox) new RulesPanel(rlBox, p)
    // The PO chat survives re-renders (a reply can take minutes while the backlog refreshes)
    if (p && poBox) {
      if (this.poChat?.project !== p.name) {
        const box = document.createElement('div')
        box.id = 'pj-pochat'
        box.className = 'pj-panel'
        new PoChat(box, p, () => void this.load())
        this.poChat = { project: p.name, el: box }
      }
      poBox.replaceWith(this.poChat.el)
    }
  }

  // ---------- add project ----------

  private addForm(): string {
    const packs = this.settings?.packs ?? []
    return `<div class="wb-form">
      <h2>Add project</h2>
      <p class="wb-note">Pick the project's code folder. If it already has <code>.ai-worker/</code> its settings are kept; otherwise AI-Worker creates a team for you. No project file is changed.</p>
      <label>Folder<input id="ap-path" placeholder="C:\\Users\\...\\du-an"></label>
      <div class="fs-box" id="ap-fs"></div>
      <div class="wb-two">
        <label>Display name<input id="ap-name" placeholder="(folder name)"></label>
        <label>Team<select id="ap-trade">${packs.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}${t.status === 'preview' ? ' (preview)' : ''}</option>`).join('')}</select></label>
      </div>
      <div class="wb-two">${this.modelInputs('ap', { reasoning: 'claude-cli/sonnet', fast: 'claude-cli/haiku' })}</div>
      <div class="wb-actions"><button class="wb-btn primary" data-create>Add project</button>${this.projects.length ? '<button class="wb-btn" data-cancel-add>Cancel</button>' : ''}<span class="wb-note" id="ap-msg"></span></div>
    </div>`
  }

  private async browse(path: string): Promise<void> {
    const box = this.q('#ap-fs')
    if (!box) return
    try {
      const r = await api<{ path: string; parent: string | null; dirs: string[]; hasAiWorker: boolean }>(`/api/fs?path=${enc(path)}`)
      this.q<HTMLInputElement>('#ap-path').value = r.path
      box.innerHTML = `<div class="fs-head">${r.parent ? `<button class="wb-btn sm" data-fs="${esc(r.parent)}">↑ Up</button>` : ''}<code>${esc(r.path)}</code>${r.hasAiWorker ? ' <span class="wb-badge ok">has .ai-worker</span>' : ''}</div>
        <div class="fs-dirs">${r.dirs.map((d) => `<button data-fs="${esc(r.path.replace(/[\\/]$/, '') + sep(r.path) + d)}">📁 ${esc(d)}</button>`).join('') || '<span class="wb-note">No subfolders</span>'}</div>`
    } catch (e) { box.innerHTML = `<span class="wb-note">${esc((e as Error).message)}</span>` }
  }

  // ---------- project detail ----------

  private detail(p: ControlProject): string {
    const a = p.autopilot!
    const open = this.backlog.filter((x) => ['proposed', 'approved', 'queued'].includes(x.status))
      .sort((x, y) => ORDER[x.status] - ORDER[y.status] || y.impact / y.effort - x.impact / x.effort)
    const closed = this.backlog.filter((x) => !open.includes(x)).sort((x, y) => (y.updatedAt ?? y.createdAt) - (x.updatedAt ?? x.createdAt))
    const trade = p.trades.find((t) => t.id === p.defaultTrade)
    const subs = SUBS.filter(([id]) => !this.focusSubs || this.focusSubs.includes(id))
    return `
      ${this.focusSubs && !this.focusSubs.includes('auto') ? '' : `<div class="pj-head">
        <div><h2>${this.focusSubs ? 'Project settings' : esc(p.name)}</h2><div class="wb-note"><code>${esc(p.path)}</code>${p.deploy ? ` · Deploys to: ${esc(p.deploy)}` : ' · no deploy.json'}</div></div>
        <button class="wb-btn sm" data-remove>Remove from list</button>
      </div>`}
      <div class="wb-note pj-flash" id="pj-flash"></div>
      <nav class="pj-subnav ${subs.length < 2 ? 'hidden' : ''}">${subs.map(([id, label]) => `<button data-sub="${id}" class="${this.sub === id ? 'active' : ''}">${label}${id === 'backlog' && open.length ? ` <b>${open.length}</b>` : ''}</button>`).join('')}</nav>
      ${this.sub === 'workflow' ? '<div id="pj-workflow" class="pj-panel"></div>' : this.sub === 'rules' ? '<div id="pj-rules" class="pj-panel"></div>' : this.sub === 'backlog' ? this.backlogCard(open, closed) : `
      <section class="pj-card ${a.enabled ? 'on' : ''}">
        <div class="ap-top">
          <label class="switch"><input type="checkbox" id="ap-enabled" ${a.enabled ? 'checked' : ''}><span></span></label>
          <div><h3>Always-on</h3>
          <div class="wb-note">${a.enabled
            ? (a.master ? `On. The PO looks for improvements${a.mode === 'build' ? ', the team does low/medium-risk work by itself' : ', you approve, then the team builds'}. Today: ${a.runsToday}/${a.maxRunsPerDay} runs.` : 'On, but the master switch in the top bar is OFF.')
            : 'Off. Turn on to have the PO keep proposing improvements and the team build them one by one.'}</div></div>
        </div>
        <div class="ap-grid">
          <label>Mode<select id="ap-mode">
            <option value="propose" ${a.mode === 'propose' ? 'selected' : ''}>Propose only: I approve each task</option>
            <option value="build" ${a.mode === 'build' ? 'selected' : ''}>Build low/medium-risk work; high-risk work waits for me</option></select></label>
          <label>When done<select id="ap-deploy" ${p.deploy ? '' : 'disabled'}>
            <option value="never" ${a.deploy === 'never' ? 'selected' : ''}>Don't deploy</option>
            <option value="ask" ${a.deploy === 'ask' ? 'selected' : ''}>Deploy when I approve</option>
            <option value="auto" ${a.deploy === 'auto' ? 'selected' : ''}>Deploy automatically when the reviewer approves</option></select></label>
          <label>Max runs per day<input type="number" id="ap-max" min="1" max="50" value="${a.maxRunsPerDay}"></label>
          <label>Gap between runs (minutes)<input type="number" id="ap-gap" min="0" max="1440" value="${a.minGapMinutes}"></label>
        </div>
        <label class="ap-goal">Your goal for the project (the PO works from this)<textarea id="ap-goal" rows="3" placeholder="e.g. real-estate site; priority is getting visitors to leave a phone number; no big redesigns">${esc(a.goal)}</textarea></label>
        <div class="wb-actions"><button class="wb-btn sm" data-save-goal>Save goal</button></div>
      </section>

      <section class="pj-card">
        <h3>Automation</h3>
        <div class="ap-top"><label class="switch"><input type="checkbox" id="ap-apply" ${a.autoApply ? 'checked' : ''}><span></span></label>
          <div><b>Apply results to the project automatically when the reviewer approves</b><div class="wb-note">Copies the delivered files into the project folder (old versions are kept). Turn on when "Always-on" builds by itself, so each task builds on the previous one. The live server is not touched.</div></div></div>
      </section>

      <section class="pj-card">
        <h3>Project AI</h3>
        <div class="wb-two">${this.modelInputs('pj', p.models ?? {})}</div>
        <div class="wb-actions"><button class="wb-btn sm" data-save-models>Save project AI</button><span class="wb-note" id="pj-msg"></span></div>
        <p class="wb-note">Default workflow: <b>${esc(trade?.name ?? p.defaultTrade ?? '')}</b>. Change the workflow, add agents, set each agent's AI, skills and chat in the tab "Workflow & Agent".</p>
      </section>`}`
  }

  private backlogCard(open: BacklogItem[], closed: BacklogItem[]): string {
    return `
      <section class="pj-card">
        <div class="bl-head"><h3>Backlog</h3>
          <button class="wb-btn sm primary" data-discover>💡 Ask the PO for proposals now</button>
          <button class="wb-btn sm" data-idea>＋ My idea</button></div>
        <div id="pj-pochat" class="pj-panel"></div>
        <div id="bl-idea" class="bl-idea hidden">
          <input id="bl-title" placeholder="Title, e.g. Add a floating call button on mobile">
          <textarea id="bl-task" rows="3" placeholder="Details (optional)"></textarea>
          <div class="wb-actions"><button class="wb-btn sm primary" data-idea-save="approved">Add, do it in turn</button><button class="wb-btn sm" data-idea-save="run">Add and do it now</button></div>
        </div>
        ${open.map((x) => this.backlogRow(x)).join('') || '<div class="wb-note">No proposals yet. Click "Ask the PO for proposals now" or turn on Always-on.</div>'}
        ${closed.length ? `<details><summary class="wb-note">Done / dropped (${closed.length})</summary>${closed.slice(0, 40).map((x) => this.backlogRow(x)).join('')}</details>` : ''}
      </section>`
  }

  private backlogRow(x: BacklogItem): string {
    const [st, cls] = BSTATE[x.status]
    const [rk, rcls] = RISK[x.risk]
    const acts = [
      x.status === 'proposed' ? `<button class="wb-btn sm primary" data-bl="approve" data-id="${x.id}">✓ Approve</button>` : '',
      ['proposed', 'approved'].includes(x.status) ? `<button class="wb-btn sm" data-bl="run" data-id="${x.id}">▶ Do it now</button>` : '',
      ['proposed', 'approved'].includes(x.status) ? `<button class="wb-btn sm" data-bl="reject" data-id="${x.id}">Dropped</button>` : '',
      ['failed', 'rejected', 'done'].includes(x.status) ? `<button class="wb-btn sm" data-bl="reopen" data-id="${x.id}">Reopen</button>` : '',
      x.runId && this.p ? `<button class="wb-btn sm" data-run="${esc(x.runId)}">View result</button>` : '',
    ].join('')
    return `<div class="bl-row">
      <div class="bl-main">
        <div class="bl-title"><span class="wb-badge ${cls}">${st}</span> ${esc(x.title)}</div>
        <div class="bl-meta"><span class="wb-badge ${rcls}">${rk}</span> Value ${x.impact}/5 · Effort ${x.effort}/5${x.area ? ` · ${esc(x.area)}` : ''} · ${x.source === 'po' ? '🎯 PO' : '👤 You'}${x.note ? ` · ${esc(x.note)}` : ''}</div>
        <details><summary class="wb-note">Details</summary><div class="bl-text">${esc(x.task)}${x.why ? `\n\nWhy: ${esc(x.why)}` : ''}</div></details>
      </div><div class="bl-acts">${acts}</div></div>`
  }

  private agentRow(t: TeamAgent): string {
    return `<details class="tm-agent" data-agent="${esc(t.id)}">
      <summary><b>${t.emoji} ${esc(t.name)}</b> <span class="wb-note">${esc(t.role)}</span>
        <span class="tm-model">${esc(t.model)}${t.modelOverride ? ' (custom)' : ''}${t.customInstructions ? ' · custom instructions' : ''}</span></summary>
      <div class="tm-body">
        <label>AI for this agent (empty = the project's AI, tier ${t.tier === 'fast' ? 'fast' : 'reasoning'})<input class="tm-m" list="models" value="${t.modelOverride ? esc(t.model) : ''}" placeholder="${esc(t.model)}"></label>
        <label>Instructions (system prompt)<textarea class="tm-i" rows="12">${esc(t.instructions)}</textarea></label>
        <div class="wb-actions"><button class="wb-btn sm primary" data-agent-save="${esc(t.id)}">Save agent</button>
        ${t.customInstructions || t.modelOverride ? `<button class="wb-btn sm" data-agent-reset="${esc(t.id)}">Reset to default</button>` : ''}</div>
      </div></details>`
  }

  private modelInputs(prefix: string, m: Record<string, string>): string {
    const all = [...new Set((this.settings?.providers ?? []).flatMap((p) => p.models))]
    const avail = (this.settings?.providers ?? []).filter((p) => p.available).map((p) => p.label.split(' (')[0]).join(', ')
    return `<datalist id="models">${all.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <label>Reasoning AI (planning, writing code)<input id="${prefix}-reasoning" list="models" value="${esc(m.reasoning ?? '')}"></label>
      <label>Fast AI (reviews, light work)<input id="${prefix}-fast" list="models" value="${esc(m.fast ?? '')}" title="Available: ${esc(avail)}"></label>`
  }

  // ---------- events ----------

  private async click(t: HTMLElement): Promise<void> {
    const at = (attr: string) => t.closest<HTMLElement>(`[${attr}]`)?.getAttribute(attr)
    const p = this.p
    try {
      const sel = at('data-select')
      if (sel) { this.selected = sel; this.adding = false; await this.loadDetail(); return }
      if (t.closest('[data-add]')) { this.adding = true; this.render(); return }
      if (t.closest('[data-cancel-add]')) { this.adding = false; await this.loadDetail(); return }
      const fs = at('data-fs'); if (fs) { await this.browse(fs); return }
      const sb = at('data-sub'); if (sb) { this.sub = sb as typeof this.sub; this.render(); return }
      if (t.closest('[data-create]')) { await this.create(); return }
      if (!p) return
      const base = `/api/projects/${enc(p.name)}`
      if (t.closest('[data-remove]')) {
        if (!confirm(`Remove "${p.name}" from the list? The project folder and files stay as they are.`)) return
        await api(`${base}/remove`, {}); this.selected = ''; this.onChanged()
        if (this.focusSubs) { this.onRemoved(); return }
        await this.load(); return
      }
      if (t.closest('[data-save-goal]')) { await this.saveAutopilot({ goal: this.q<HTMLTextAreaElement>('#ap-goal').value }); return }
      if (t.closest('[data-discover]')) { await api(`${base}/discover`, {}); this.flash('The PO is reading the project to propose work. Watch it in the Live tab; proposals appear here when done.'); return }
      if (t.closest('[data-idea]')) { this.q('#bl-idea').classList.toggle('hidden'); this.q<HTMLInputElement>('#bl-title').focus(); return }
      const ideaMode = at('data-idea-save')
      if (ideaMode) {
        const title = this.q<HTMLInputElement>('#bl-title').value.trim()
        if (!title) return
        const it = await api<BacklogItem>(`${base}/backlog`, { title, task: this.q<HTMLTextAreaElement>('#bl-task').value.trim() || title })
        if (ideaMode === 'run') await api(`${base}/backlog/${it.id}/run`, {})
        await this.load(); return
      }
      const bl = at('data-bl')
      if (bl) {
        if (bl === 'run' && !confirm('Give this task to the team now?')) return
        await api(`${base}/backlog/${at('data-id')}/${bl}`, {}); await this.load(); return
      }
      const run = at('data-run'); if (run) { this.openRun(p.name, run); return }
      if (t.closest('[data-save-models]')) {
        await api(base, { models: { reasoning: this.q<HTMLInputElement>('#pj-reasoning').value, fast: this.q<HTMLInputElement>('#pj-fast').value } })
        this.flash('Saved. The next run uses the new AI.', '#pj-msg'); this.onChanged(); await this.load(); return
      }
      const save = at('data-agent-save'), reset = at('data-agent-reset')
      if (save || reset) {
        const box = t.closest<HTMLElement>('.tm-agent')!
        const body = reset ? { model: null, instructions: '' } : { model: box.querySelector<HTMLInputElement>('.tm-m')!.value.trim() || null, instructions: box.querySelector<HTMLTextAreaElement>('.tm-i')!.value }
        if (reset && !confirm('Reset this agent to the default AI and instructions?')) return
        this.team = await api<TeamAgent[]>(`${base}/team/${enc((save || reset)!)}`, { ...body, trade: p.defaultTrade })
        this.render(); this.flash('Agent saved.', '#pj-msg'); return
      }
    } catch (e) { alert((e as Error).message) }
  }

  private async change(t: HTMLElement): Promise<void> {
    try {
      if (t.id === 'ap-apply') {
        await this.saveAutopilot({ autoApply: (t as HTMLInputElement).checked })
      } else if (t.id === 'ap-enabled') {
        const on = (t as HTMLInputElement).checked
        await this.saveAutopilot({ enabled: on })
      } else if (t.id === 'ap-mode') {
        const v = (t as HTMLSelectElement).value
        if (v === 'build' && !confirm('The team will build low/medium-risk proposals without asking you (the server is still not touched unless you choose so). OK?')) { (t as HTMLSelectElement).value = 'propose'; return }
        await this.saveAutopilot({ mode: v })
      } else if (t.id === 'ap-deploy') {
        const v = (t as HTMLSelectElement).value
        if (v === 'auto' && !confirm('Every task the reviewer approves will be deployed to the LIVE server without asking you. OK?')) { await this.load(); return }
        await this.saveAutopilot({ deploy: v })
      } else if (t.id === 'ap-max' || t.id === 'ap-gap') {
        await this.saveAutopilot({ maxRunsPerDay: +this.q<HTMLInputElement>('#ap-max').value, minGapMinutes: +this.q<HTMLInputElement>('#ap-gap').value })
      }
    } catch (e) { alert((e as Error).message); await this.load() }
  }

  private async saveAutopilot(patch: Record<string, unknown>): Promise<void> {
    await api(`/api/projects/${enc(this.p!.name)}/autopilot`, patch)
    this.onChanged()
    ;(document.activeElement as HTMLElement | null)?.blur()
    await this.load()
  }

  private async create(): Promise<void> {
    const msg = this.q('#ap-msg')
    try {
      const p = await api<ControlProject>('/api/projects', {
        path: cleanPath(this.q<HTMLInputElement>('#ap-path').value), name: this.q<HTMLInputElement>('#ap-name').value,
        trade: this.q<HTMLSelectElement>('#ap-trade').value,
        models: { reasoning: this.q<HTMLInputElement>('#ap-reasoning').value, fast: this.q<HTMLInputElement>('#ap-fast').value },
      })
      this.adding = false
      this.selected = p.name
      this.onChanged()
      await this.load()
    } catch (e) { msg.textContent = (e as Error).message }
  }

  private flash(text: string, sel = '#pj-flash'): void {
    const el = this.q(sel)
    if (el) { el.textContent = text; el.classList.add('flash') }
  }

  private q<T extends HTMLElement>(s: string): T { return this.el.querySelector(s) as T }
}

const SUBS = [['auto', '⚙ Automation & AI'], ['backlog', '📋 Backlog'], ['workflow', '🧩 Workflow & Agent'], ['rules', '📏 Rules']] as const
const ORDER: Record<string, number> = { queued: 0, approved: 1, proposed: 2 }
const enc = encodeURIComponent
const sep = (p: string) => (p.includes('\\') ? '\\' : '/')

export type { Pack, ProviderInfo }
