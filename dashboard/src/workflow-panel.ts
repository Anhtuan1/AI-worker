// Project → "Workflow & Agent": built-in workflow library, the project's workflows, agent order,
// add/edit/remove agents (AI, instructions, skills, reviewer), direct chat with an agent.
import { api, esc, type ControlProject, type Skill, type TeamAgent, type Workflow, type ChatMessage, type AgentTemplate, type AgentDraft } from './api.js'
import { flowDiagram, revisorOf } from './flow-diagram.js'
import type { ProviderInfo } from './api.js'

/** What the AI understood about the project (profile.json) */
export interface Profile { summary?: string; purpose?: string; stack?: string[]; features?: string[]; risks?: string[]; suggestedWork?: string[]; description?: string; work?: string; scannedAt?: number; privateFiles?: string[]; structure?: Array<{ path: string; what: string }> }
/** An agent the AI proposes (wizard / "AI suggests more agents") */
export interface ProposedAgent { key: string; template?: string; name: string; emoji: string; role: string; tier: 'reasoning' | 'fast'; reviewer: boolean; skills: string[]; instructions: string; why: string; from: string[]; sendBackTo: string | null; model?: string | null }

export interface PanelOptions {
  /** 'team': the project's team as cards (project workspace); 'advanced': every workflow, as before */
  mode?: 'team' | 'advanced'
  /** A task was given to an agent */
  onAssigned?: (started: boolean) => void
}
import { markdown as renderMarkdown } from './markdown.js'

const enc = encodeURIComponent

export class WorkflowPanel {
  private workflows: Workflow[] = []
  private team: TeamAgent[] = []
  private skills: Skill[] = []
  private trade = ''
  private editing: string | null = null // agent id, or '+' for a new agent
  private chatWith: string | null = null
  private chat: ChatMessage[] = []
  private sending = false
  private showLibrary = false
  private templates: AgentTemplate[] = []
  /** Adding an agent: pick a template, or describe it for the AI */
  private adding: null | 'pick' | 'describe' = null
  private drafting = false
  /** Values for the new-agent form (from a template or an AI draft) */
  private draft: Partial<AgentDraft> | null = null
  // Team mode
  private providers: ProviderInfo[] = []
  private aiNote: { id: string; text: string } | null = null
  private profile: Profile | null = null
  private assigning: string | null = null
  private assignMsg = ''
  private scanning = false
  private editingProfile = false
  private suggest: null | { loading: boolean; agents: ProposedAgent[]; note: string } = null
  private showSuggest = false

  constructor(private el: HTMLElement, private p: ControlProject, private onChanged: () => void, private giveTask: (trade: string, text: string) => void, private opts: PanelOptions = {}) {
    el.addEventListener('click', (e) => void this.click(e.target as HTMLElement))
    el.addEventListener('change', (e) => void this.change(e.target as HTMLElement))
    el.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement
      if (t.id === 'ch-text' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void this.send() }
      if (t.id === 'as-text' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void this.assign() }
    })
    void this.load()
  }

  private get base() { return `/api/projects/${enc(this.p.name)}` }
  private get wf(): Workflow | undefined { return this.workflows.find((w) => w.id === this.trade) }

  async load(): Promise<void> {
    try {
      ;[this.workflows, this.skills, this.templates] = await Promise.all([api<Workflow[]>(`${this.base}/workflows`), api<Skill[]>(`/api/skills?project=${enc(this.p.name)}`), api<AgentTemplate[]>('/api/agent-templates').catch(() => [])])
      const [st, pf] = await Promise.all([
        api<{ providers: ProviderInfo[] }>('/api/settings').catch(() => ({ providers: [] as ProviderInfo[] })),
        this.team_ ? api<Profile | null>(`${this.base}/profile`).catch(() => null) : Promise.resolve(null),
      ])
      this.providers = st.providers ?? []
      if (this.team_) {
        this.trade = this.p.defaultTrade ?? this.workflows[0]?.id ?? ''
        this.profile = pf
      }
      if (!this.workflows.some((w) => w.id === this.trade)) this.trade = this.p.defaultTrade ?? this.workflows[0]?.id ?? ''
      this.team = this.trade ? await api<TeamAgent[]>(`${this.base}/team?trade=${enc(this.trade)}`) : []
      this.render()
    } catch (e) { this.el.innerHTML = `<div class="wb-note">${esc((e as Error).message)}</div>` }
  }

  private get team_(): boolean { return this.opts.mode === 'team' }

  private render(): void {
    if (this.team_) { this.renderTeam(); return }
    const w = this.wf
    const used = this.workflows.filter((x) => x.source === 'project' || x.id === this.p.defaultTrade)
    this.el.innerHTML = `
      <section class="pj-card">
        <div class="bl-head"><h3>Workflow</h3>
          <select id="wf-pick">${this.workflows.map((x) => `<option value="${esc(x.id)}" ${x.id === this.trade ? 'selected' : ''}>${esc(x.name)}${x.id === this.p.defaultTrade ? ' ★ default' : ''}${x.source === 'project' ? ' (project\'s own)' : ''}</option>`).join('')}</select>
          <button class="wb-btn sm" data-lib>${this.showLibrary ? 'Hide library' : '📚 Workflow library'}</button></div>
        ${this.showLibrary ? this.library() : ''}
        ${w ? `
        <div class="wb-note">${esc(w.description)}<br>Delivers: ${esc(w.deliverable)}${w.source === 'built-in' ? '<br><b>Built-in workflow:</b> when you edit it, AI-Worker makes a copy for this project; the original stays unchanged.' : w.overridesBuiltIn ? '<br>The project\'s own copy, replacing the built-in workflow of the same name.' : ''}</div>
        <div class="wb-actions">
          ${w.id !== this.p.defaultTrade ? `<button class="wb-btn sm primary" data-default>★ Make default</button>` : ''}
          <button class="wb-btn sm" data-clone>⧉ New workflow from this one</button>
          ${w.source === 'project' ? `<button class="wb-btn sm" data-wf-remove>${w.overridesBuiltIn ? '↺ Back to built-in' : '🗑 Delete workflow'}</button>` : ''}
        </div>` : ''}
      </section>
      ${w ? this.pipeline(w) : ''}
      ${w ? this.settingsCard(w) : ''}
      ${this.chatWith ? this.chatBox() : ''}`
    if (this.chatWith) { const log = this.el.querySelector('.ch-log'); if (log) log.scrollTop = log.scrollHeight }
    this.el.querySelector('#wf-pick')?.addEventListener('change', (e) => { this.trade = (e.target as HTMLSelectElement).value; this.editing = this.chatWith = null; void this.load() })
    void used
  }

  // ---------- team mode (project workspace) ----------

  private renderTeam(): void {
    const w = this.wf
    this.el.innerHTML = `
      ${this.profileCard()}
      ${w ? `<section class="pj-card tm-wrap">
        <div class="bl-head"><h3>👥 Team <span class="wb-note">${w.pipeline.length} agent · ${esc(w.name)}</span></h3>
          <button class="wb-btn sm ${this.showSuggest ? 'primary' : ''}" data-suggest-open>🤖 AI suggests more agents</button>
          <button class="wb-btn sm ${this.adding === 'describe' ? 'primary' : ''}" data-add-describe>✨ Describe to create</button>
          <button class="wb-btn sm ${this.adding === 'pick' ? 'primary' : ''}" data-add-pick>📚 From template</button>
          <button class="wb-btn sm" data-add-agent>＋ Blank</button>
          <button class="wb-btn sm" data-open-settings>🔑 Sign in to an AI</button></div>
        ${this.showSuggest ? this.suggestPanel() : ''}
        ${this.addPanel(w)}
        ${flowDiagram(w.agents, w.pipeline, this.editing)}
        <div class="tm-grid">${w.pipeline.map((id, i) => this.card(w, i)).join('')}</div>
        ${this.editing ? `<section class="pj-card tm-edit"><h3>${this.editing === '+' ? '＋ New agent' : `✎ Edit ${esc(w.agents.find((a) => a.id === this.editing)?.name ?? '')}`}</h3>
          ${this.editing === '+' ? this.agentForm() : this.agentForm(w.agents.find((a) => a.id === this.editing), this.team.find((x) => x.id === this.editing))}</section>` : ''}
      </section>` : '<div class="wb-empty">This project has no team yet.</div>'}
      ${this.chatWith ? this.chatBox() : ''}`
    if (this.chatWith) { const log = this.el.querySelector('.ch-log'); if (log) log.scrollTop = log.scrollHeight }
  }

  private profileCard(): string {
    const pf = this.profile
    const chips = (xs?: string[]) => (xs?.length ? `<div class="wb-chips static">${xs.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : '')
    if (this.editingProfile) {
      return `<section class="pj-card tm-profile"><h3>📁 Project description</h3>
        <label>What this project is<textarea id="pf-desc" rows="3">${esc(pf?.description ?? pf?.summary ?? '')}</textarea></label>
        <label>The work you will give the team<textarea id="pf-work" rows="3">${esc(pf?.work ?? '')}</textarea></label>
        <div class="wb-actions"><button class="wb-btn sm primary" data-profile-save>Save</button><button class="wb-btn sm" data-profile-cancel>Cancel</button></div></section>`
    }
    return `<section class="pj-card tm-profile">
      <div class="bl-head"><h3>📁 ${esc(this.p.name)}</h3>
        <button class="wb-btn sm" data-rescan ${this.scanning ? 'disabled' : ''}>${this.scanning ? '⏳ The AI is reading the project…' : '🔍 Re-scan with AI'}</button>
        <button class="wb-btn sm" data-profile-edit>✎ Description & work</button></div>
      ${pf?.summary ? `<p class="tm-summary">${esc(pf.summary)}</p>${chips(pf.stack)}` : `<p class="wb-note">The AI has not scanned this project yet. Click <b>🔍 Re-scan with AI</b> to have the AI read the code (never customer data) and summarise what the project does.</p>`}
      ${pf?.description || pf?.work ? `<div class="tm-desc">${pf.description ? `<div><b>Your description:</b> ${esc(pf.description)}</div>` : ''}${pf.work ? `<div><b>Work to give:</b> ${esc(pf.work)}</div>` : ''}</div>` : ''}
      ${pf?.risks?.length ? `<details><summary class="wb-note">The AI found ${pf.risks.length} things to watch</summary><ul>${pf.risks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></details>` : ''}
      <div class="wb-note">📂 <code>${esc(this.p.path)}</code></div>
    </section>`
  }

  private card(w: Workflow, i: number): string {
    const id = w.pipeline[i]
    const a = w.agents.find((x) => x.id === id)!
    const t = this.team.find((x) => x.id === id)
    const tierModel = this.p.models?.[a.tier] ?? ''
    const current = t?.modelOverride ? t.model : ''
    const exp = t?.skills.some((s) => s.startsWith('exp-'))
    const skills = (t?.skills ?? []).filter((s) => !s.startsWith('exp-')).map((s) => this.skills.find((k) => k.id === s)?.name ?? s)
    return `<div class="tm-card ${a.receivesChecks ? 'rev' : ''} ${this.assigning === id ? 'assigning' : ''} ${this.editing === id ? 'editing' : ''}" style="--c:${esc(a.color)}">
      <div class="tm-top"><span class="tm-emoji">${a.emoji}</span>
        <div class="tm-title"><b>${esc(a.name)}</b><span class="tm-no">step ${i + 1}</span>
          <div class="tm-badges">${a.receivesChecks ? '<span class="wb-badge warn">Reviewer</span>' : ''}${exp ? '<span class="wb-badge ok" title="The agent has recorded its experience in this project (see the Skill page)">🧠 experienced</span>' : ''}</div></div></div>
      <div class="tm-role">${esc(a.role)}</div>
      <div class="wb-note ag-links">${this.links(w, i)}</div>
      <label class="tm-ai">🤖 AI<select class="tm-model" data-agent="${esc(id)}">${this.modelOptions(current, tierModel || a.tier)}</select></label>
      <div class="wb-note">Now: <code>${esc(t?.model || tierModel || a.tier)}</code>${t?.modelOverride ? '' : ' · project default'}</div>
      ${this.aiNote?.id === id ? `<div class="wb-note tm-sent">${esc(this.aiNote.text)}</div>` : ''}
      ${skills.length ? `<div class="tm-skills">${skills.map((s) => `<span>${esc(s)}</span>`).join('')}</div>` : ''}
      <div class="tm-acts">
        <button class="wb-btn sm primary" data-assign-open="${esc(id)}">▶ Give task</button>
        <button class="wb-btn sm" data-chat="${esc(id)}">💬 Chat</button>
        <button class="wb-btn sm" data-edit="${esc(id)}">✎ Edit</button>
        <span class="tm-more"><button class="wb-btn sm icon" data-up="${i}" ${i === 0 ? 'disabled' : ''} title="Run earlier">←</button><button class="wb-btn sm icon" data-down="${i}" ${i === w.pipeline.length - 1 ? 'disabled' : ''} title="Run later">→</button><button class="wb-btn sm icon" data-del="${esc(id)}" ${w.pipeline.length <= 1 ? 'disabled' : ''} title="Remove agent">✕</button></span>
      </div>
      ${this.assigning === id ? `<div class="tm-assign">
        <textarea id="as-text" rows="4" placeholder="${a.receivesChecks ? 'e.g. Re-check the sign-up form on mobile and report problems' : 'Describe the task… (Ctrl+Enter to give)'}"></textarea>
        <div class="wb-note">${a.receivesChecks ? 'This agent checks and approves or rejects.' : `${esc(a.name)} does the work${w.pipeline.slice(i + 1).some((x) => w.agents.find((y) => y.id === x)?.receivesChecks) ? ', the reviewers after it check, and rejected work comes back to it' : ''}.`} When the run finishes, this agent saves what it learned about the project.</div>
        <div class="wb-actions"><button class="wb-btn sm primary" data-assign-send>▶ Give</button><button class="wb-btn sm" data-assign-cancel>Cancel</button></div></div>` : ''}
      ${this.assignMsg && this.assigning === null && this.lastAssigned === id ? `<div class="wb-note tm-sent">${this.assignMsg}</div>` : ''}
    </div>`
  }

  private lastAssigned: string | null = null

  private suggestPanel(): string {
    const s = this.suggest
    return `<div class="tp-describe">
      <label>What else should the team do? (optional; the AI uses the project description)
        <input id="sg-ask" placeholder="e.g. I want an SEO article every week and page-speed checks" ${s?.loading ? 'disabled' : ''}></label>
      <div class="wb-actions"><button class="wb-btn sm primary" data-suggest ${s?.loading ? 'disabled' : ''}>${s?.loading ? '⏳ The AI is looking at the team and the project…' : '🤖 Suggest'}</button></div>
      ${s && !s.loading ? `${s.note ? `<p class="wb-note">${esc(s.note)}</p>` : ''}<div class="tp-grid">${s.agents.map((a, i) => `
        <div class="tp-card"><b>${a.emoji} ${esc(a.name)}</b>${a.reviewer ? ' <span class="wb-badge warn">Reviewer</span>' : ''}
          <div class="wb-note">${esc(a.role)}</div>${a.why ? `<div class="wb-note tp-io">Why: ${esc(a.why)}</div>` : ''}
          <div class="wb-actions"><button class="wb-btn sm primary" data-suggest-add="${i}">＋ Add to team</button></div></div>`).join('') || '<div class="wb-note">The AI thinks the current team covers the work.</div>'}</div>` : ''}
    </div>`
  }

  /** Every provider, ready or not, so an agent can be pointed at an AI before it is signed in. */
  private modelOptions(selected: string, fallback: string): string {
    const groups = this.providers.map((p) => {
      const state = p.available ? 'ready' : p.connect === 'key' ? 'needs a key' : p.connect === 'cli' ? 'sign in' : 'local'
      return `<optgroup label="${esc(`${p.label.split(' (')[0]} · ${state}`)}">${p.models.map((m) => `<option value="${esc(m)}" ${m === selected ? 'selected' : ''}>${esc(m)}</option>`).join('')}</optgroup>`
    }).join('')
    return `<option value="">Project default (${esc(fallback)})</option>${groups}`
  }

  private async change(t: HTMLElement): Promise<void> {
    if (!t.classList.contains('tm-model')) return
    const id = (t as HTMLSelectElement).dataset.agent!
    const model = (t as HTMLSelectElement).value
    try {
      await api(`${this.base}/team/${enc(id)}`, { trade: this.trade, model: model || null })
      this.team = await api<TeamAgent[]>(`${this.base}/team?trade=${enc(this.trade)}`)
      const p = model ? this.providers.find((x) => x.models.includes(model)) : undefined
      const name = p?.label.split(' (')[0] ?? model
      this.aiNote = {
        id,
        text: !model ? 'This agent follows the project default.'
          : p && !p.available ? `${name} is saved, but it is not signed in yet. Click “Sign in to an AI”, then this agent can run.`
          : `Saved ${model}.`,
      }
      this.render()
    } catch (e) { alert((e as Error).message) }
  }

  private async assign(): Promise<void> {
    const text = this.q<HTMLTextAreaElement>('#as-text')?.value.trim()
    const agent = this.assigning
    if (!text || !agent) return
    const r = await api<{ waiting: boolean }>('/api/runs', { project: this.p.name, trade: this.trade, task: text, agent })
    this.lastAssigned = agent
    this.assigning = null
    this.assignMsg = r.waiting ? '✓ Given; waiting its turn (the project is busy).' : '✓ Given; the agent is working.'
    this.render()
    this.opts.onAssigned?.(!r.waiting)
  }

  private async teamClick(at: (a: string) => string | null): Promise<boolean> {
    const w = this.wf
    if (at('data-open-settings') !== null) { location.hash = '#/settings'; return true }
    if (at('data-assign-open') !== null) { this.assigning = at('data-assign-open'); this.render(); this.q<HTMLTextAreaElement>('#as-text')?.focus(); return true }
    if (at('data-assign-cancel') !== null) { this.assigning = null; this.render(); return true }
    if (at('data-assign-send') !== null) { await this.assign(); return true }
    if (at('data-profile-edit') !== null) { this.editingProfile = true; this.render(); return true }
    if (at('data-profile-cancel') !== null) { this.editingProfile = false; this.render(); return true }
    if (at('data-profile-save') !== null) {
      this.profile = await api<Profile>(`${this.base}/profile`, { description: this.q<HTMLTextAreaElement>('#pf-desc').value, work: this.q<HTMLTextAreaElement>('#pf-work').value })
      this.editingProfile = false; this.render(); return true
    }
    if (at('data-rescan') !== null) {
      this.scanning = true; this.render()
      try {
        const scan = await api<Profile>('/api/scan', { path: this.p.path })
        const { privateFiles: _p, ...keep } = scan
        this.profile = await api<Profile>(`${this.base}/profile`, keep)
      } finally { this.scanning = false; this.render() }
      return true
    }
    if (at('data-suggest-open') !== null) { this.showSuggest = !this.showSuggest; this.render(); return true }
    if (at('data-suggest') !== null) {
      const ask = this.q<HTMLInputElement>('#sg-ask')?.value.trim()
      this.suggest = { loading: true, agents: [], note: '' }; this.render()
      try {
        const r = await api<{ agents: ProposedAgent[]; note: string }>('/api/team/propose', { project: this.p.name, ask })
        this.suggest = { loading: false, ...r }
      } catch (e) { this.suggest = null; throw e } finally { this.render() }
      return true
    }
    const sa = at('data-suggest-add')
    if (sa !== null && w && this.suggest) {
      const a = this.suggest.agents[+sa]
      const r = await api<{ id: string }>(`${this.base}/workflows/${enc(w.id)}/agents`, {
        name: a.name, emoji: a.emoji, role: a.role, tier: a.tier, reviewer: a.reviewer, shell: w.shellAllow.length > 0, instructions: a.instructions, skills: a.skills,
        from: a.from.filter((f) => w.pipeline.includes(f)), sendBackTo: a.sendBackTo && w.pipeline.includes(a.sendBackTo) ? a.sendBackTo : null,
      })
      this.suggest.agents.splice(+sa, 1)
      this.editing = null; this.lastAssigned = r.id; this.assignMsg = '✓ Added to the team'
      this.onChanged(); await this.load(); return true
    }
    return false
  }

  private library(): string {
    const lib = this.workflows.filter((x) => x.source === 'built-in')
    return `<div class="wf-lib">${lib.map((x) => `
      <div class="wf-card ${x.id === this.p.defaultTrade ? 'on' : ''}">
        <b>${esc(x.name)}</b> ${x.status === 'preview' ? '<span class="wb-badge warn">preview</span>' : ''}
        <div class="wb-note">${esc(x.description)}</div>
        <div class="wf-steps">${x.pipeline.map((id) => { const a = x.agents.find((y) => y.id === id); return `<span>${a?.emoji ?? ''} ${esc(a?.name ?? id)}</span>` }).join('<i>→</i>')}</div>
        <div class="wb-actions"><button class="wb-btn sm" data-use="${esc(x.id)}">${x.id === this.p.defaultTrade ? '✓ In use' : 'Use for project'}</button><button class="wb-btn sm" data-view="${esc(x.id)}">View</button></div>
      </div>`).join('')}</div>`
  }

  private pipeline(w: Workflow): string {
    const rows = w.pipeline.map((id, i) => {
      const a = w.agents.find((x) => x.id === id)!
      const t = this.team.find((x) => x.id === id)
      return `<div class="ag-row ${this.chatWith === id ? 'chatting' : ''}">
        <span class="ag-no">${i + 1}</span>
        <div class="q-main"><b>${a.emoji} ${esc(a.name)}</b> ${a.receivesChecks ? '<span class="wb-badge warn">Reviewer</span>' : ''} ${a.hands.includes('shell') ? '<span class="wb-badge run" title="May run allowed commands">shell</span>' : ''}
          <div class="wb-note">${esc(a.role)}</div>
          <div class="wb-note ag-links">${this.links(w, i)}</div>
          <div class="wb-note">AI: <code>${esc(t?.model ?? '?')}</code>${t?.modelOverride ? ' (custom)' : ''}${t?.skills.length ? ` · Skill: ${t.skills.map((s) => esc(this.skills.find((k) => k.id === s)?.name ?? s)).join(', ')}` : ''}${t?.customInstructions ? ' · custom instructions' : ''}</div></div>
        <div class="ag-acts">
          <button class="wb-btn sm primary" data-chat="${esc(id)}" title="Talk / give direct orders">💬 Chat</button>
          <button class="wb-btn sm" data-edit="${esc(id)}">✎ Edit</button>
          <button class="wb-btn sm icon" data-up="${i}" ${i === 0 ? 'disabled' : ''} title="Up">↑</button>
          <button class="wb-btn sm icon" data-down="${i}" ${i === w.pipeline.length - 1 ? 'disabled' : ''} title="Down">↓</button>
          <button class="wb-btn sm icon" data-del="${esc(id)}" ${w.pipeline.length <= 1 ? 'disabled' : ''} title="Remove from workflow">✕</button>
        </div></div>
        ${this.editing === id ? this.agentForm(a, t) : ''}`
    }).join('<div class="ag-arrow">↓</div>')
    return `<section class="pj-card"><div class="bl-head"><h3>Flow & agent</h3>
        <button class="wb-btn sm ${this.adding === 'pick' ? 'primary' : ''}" data-add-pick>📚 Add from template</button>
        <button class="wb-btn sm ${this.adding === 'describe' ? 'primary' : ''}" data-add-describe>✨ Describe to create an agent</button>
        <button class="wb-btn sm" data-add-agent>＋ Blank agent</button></div>
      ${this.addPanel(w)}
      ${flowDiagram(w.agents, w.pipeline, this.editing)}
      <p class="wb-note">Agents run one after another. Each reads the results of all earlier steps, or only of the agents you connect (✎ Edit → "Reads results of"). Reviewers approve or reject; rejected work goes back to the agent you choose. Click a box in the diagram to edit that agent.</p>
      ${this.editing === '+' ? this.agentForm() : ''}${rows}</section>`
  }

  /** "Reads: … · Rejected → …" for the agent at index i */
  private links(w: Workflow, i: number): string {
    const a = w.agents.find((x) => x.id === w.pipeline[i])!
    const name = (id: string) => { const x = w.agents.find((y) => y.id === id); return x ? `${x.emoji} ${esc(x.name)}` : esc(id) }
    const reads = a.from?.length ? `Reads results of: ${a.from.map(name).join(', ')}` : i ? 'Reads results of: all earlier steps' : 'Reads: your request'
    const next = w.pipeline[i + 1] ? ` · Hands to: ${name(w.pipeline[i + 1])}` : ' · Last step'
    const back = a.receivesChecks ? (() => { const r = revisorOf(w.agents, w.pipeline, i); return r ? ` · Rejected → ${name(r)} fixes${a.sendBackTo ? '' : ' (default)'}` : '' })() : ''
    return `🔗 ${reads}${next}${back}`
  }

  private addPanel(w: Workflow): string {
    if (this.adding === 'pick') {
      const cats = [...new Set(this.templates.map((t) => t.category))]
      return `<div class="tp-pick">${cats.map((c) => `<div class="tp-cat"><div class="tp-cat-name">${esc(c)}</div><div class="tp-grid">${this.templates.filter((t) => t.category === c).map((t) => `
        <div class="tp-card"><b>${t.emoji} ${esc(t.name)}</b>${t.reviewer ? ' <span class="wb-badge warn">Reviewer</span>' : ''}${t.scope === 'user' ? ' <span class="wb-badge ok">yours</span>' : ''}
          <div class="wb-note">${esc(t.role)}</div>
          <div class="wb-note tp-io">⇢ ${esc(t.inputs)}<br>⇠ ${esc(t.outputs)}</div>
          <div class="wb-actions"><button class="wb-btn sm primary" data-tpl-add="${esc(t.id)}">＋ Add</button><button class="wb-btn sm" data-tpl-custom="${esc(t.id)}">Customise, then add</button></div></div>`).join('')}</div></div>`).join('')}
        <p class="wb-note">"Add" places the agent sensibly (workers before the first reviewer; reviewers last). Manage templates in the Agent library.</p></div>`
    }
    if (this.adding === 'describe') {
      return `<div class="tp-describe">
        <label>Describe the agent you need: what it does, whose results it reads, what it delivers to whom, whether it reviews others' work
          <textarea id="ag-desc" rows="4" placeholder="e.g. An agent that checks page speed and images, reads the code the PHP developer just changed, points out heavy images and render-blocking scripts, and sends slow pages back to the PHP developer." ${this.drafting ? 'disabled' : ''}></textarea></label>
        <div class="wb-actions"><button class="wb-btn sm primary" data-draft ${this.drafting ? 'disabled' : ''}>${this.drafting ? '⏳ The AI is designing the agent…' : '✨ Create agent'}</button>
          <span class="wb-note">The AI writes the role and instructions, picks skills and connects the agent into the flow of "${esc(w.name)}". You review before saving.</span></div></div>`
    }
    return ''
  }

  private agentForm(a?: Workflow['agents'][number], t?: TeamAgent): string {
    const v = (x: string | undefined) => esc(x ?? '')
    const w = this.wf!
    const d = a ? null : this.draft
    const idx = a ? w.pipeline.indexOf(a.id) : -1
    // Agents this one can read from / send back to: those that run before it
    const earlier = a ? w.pipeline.slice(0, idx) : w.pipeline
    const nameOf = (id: string) => { const x = w.agents.find((y) => y.id === id); return x ? `${x.emoji} ${x.name}` : id }
    const from = a ? a.from ?? [] : d?.from ?? []
    const back = a ? a.sendBackTo ?? '' : d?.sendBackTo ?? ''
    const isRev = a ? !!a.receivesChecks : !!d?.reviewer
    const skills = a ? t?.skills ?? [] : d?.skills ?? []
    return `<div class="ag-form" data-form="${a ? esc(a.id) : '+'}">
      <div class="wb-two">
        <label>Name<input class="f-name" value="${v(a?.name ?? d?.name)}" placeholder="e.g. SEO editor"></label>
        <label>Icon<input class="f-emoji" value="${v(a?.emoji ?? d?.emoji ?? '🤖')}" maxlength="4"></label>
      </div>
      <label>Role (one sentence)<input class="f-role" value="${v(a?.role ?? d?.role)}" placeholder="What this agent does in the workflow"></label>
      <fieldset class="ag-flow"><legend>🔗 Connections in the flow</legend>
        ${a ? '' : `<label>Runs after<select class="f-after"><option value="">Automatic (before the first reviewer; reviewers last)</option><option value="^" ${d?.after === null && d ? 'selected' : ''}>First</option>${w.pipeline.map((id) => `<option value="${esc(id)}" ${d?.after === id ? 'selected' : ''}>${esc(nameOf(id))}</option>`).join('')}</select></label>`}
        <div><div class="wb-note">Reads results of (none ticked = all earlier steps):</div>
          <div class="sk-pick">${earlier.map((id) => `<label><input type="checkbox" class="f-from" value="${esc(id)}" ${from.includes(id) ? 'checked' : ''}> ${esc(nameOf(id))}</label>`).join('') || '<span class="wb-note">First agent: reads only your request</span>'}</div></div>
        <label class="f-back-row ${isRev ? '' : 'hidden'}">When rejecting, send back to<select class="f-back"><option value="">Default: the nearest working agent before it</option>${earlier.filter((id) => !w.agents.find((x) => x.id === id)?.receivesChecks).map((id) => `<option value="${esc(id)}" ${back === id ? 'selected' : ''}>${esc(nameOf(id))}</option>`).join('')}</select></label>
      </fieldset>
      <div class="wb-two">
        <label>AI tier<select class="f-tier"><option value="reasoning" ${(a?.tier ?? d?.tier) !== 'fast' ? 'selected' : ''}>Reasoning (strong)</option><option value="fast" ${(a?.tier ?? d?.tier) === 'fast' ? 'selected' : ''}>Fast (cheap)</option></select></label>
        <label>Agent's own AI<select class="f-model">${this.modelOptions(t?.modelOverride ? t.model : '', t?.model || (this.p.models?.[a?.tier ?? d?.tier ?? 'reasoning'] ?? ''))}</select></label>
      </div>
      <div class="wb-check">
        <label><input type="checkbox" class="f-review" ${isRev ? 'checked' : ''}> Reviewer: gives VERDICT: APPROVED / REJECTED</label>
        <label><input type="checkbox" class="f-shell" ${a ? (a.hands.includes('shell') ? 'checked' : '') : d?.shell ? 'checked' : ''} ${this.wf?.shellAllow.length ? '' : 'disabled'}> May run commands (shell) from the workflow's allowed list</label>
      </div>
      <div><div class="wb-note">Skills attached to the agent (library on the Skill page):</div>
        <div class="sk-pick">${this.skills.map((s) => `<label title="${esc(s.description)}"><input type="checkbox" class="f-skill" value="${esc(s.id)}" ${skills.includes(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('') || '<span class="wb-note">No skills yet</span>'}</div></div>
      <label>Detailed instructions (system prompt)<textarea class="f-ins" rows="10" placeholder="What the agent must do, in which steps, which files it delivers…">${esc(a ? t?.instructions ?? '' : d?.instructions ?? '')}</textarea></label>
      <div class="wb-actions"><button class="wb-btn sm primary" data-save-agent>${a ? 'Save agent' : 'Add to workflow'}</button><button class="wb-btn sm" data-cancel-edit>Cancel</button><button class="wb-btn sm" data-save-tpl title="Save this agent to the template library for other workflows/projects">💾 Save as template</button>${a ? '<button type="button" class="wb-btn sm" data-reset-session title="Forget this agent\'s saved CLI session in this project. The next run starts a new conversation.">Fresh session</button>' : ''}
      ${t && (t.modelOverride || t.customInstructions || t.skills.length) ? '<button class="wb-btn sm" data-reset-agent>Reset to default</button>' : ''}</div>
    </div>`
  }

  private settingsCard(w: Workflow): string {
    return `<section class="pj-card"><h3>Workflow settings</h3>
      <div class="wb-two">
        <label>Times a reviewer may send work back<input type="number" id="wf-rev" min="0" max="99" value="${w.maxRevisions}"></label>
        <label>Workflow name<input id="wf-name" value="${esc(w.name)}"></label>
      </div>
      <label>Starter tasks (one per line, shown in New task)<textarea id="wf-starters" rows="3">${esc(w.starterTasks.join('\n'))}</textarea></label>
      <label>Commands agents may run (regular expressions, one per line; empty = no commands)<textarea id="wf-shell" rows="3" class="mono">${esc(w.shellAllow.join('\n'))}</textarea></label>
      <div class="wb-actions"><button class="wb-btn sm primary" data-save-wf>Save workflow settings</button><span class="wb-note" id="wf-msg"></span></div>
    </section>`
  }

  private chatBox(): string {
    const a = this.wf?.agents.find((x) => x.id === this.chatWith)
    return `<section class="pj-card chat">
      <div class="bl-head"><h3>💬 Chat with ${a ? `${a.emoji} ${esc(a.name)}` : esc(this.chatWith!)}</h3>
        <button class="wb-btn sm" data-chat-task title="Turn your last message into a task for the whole workflow">▶ Make it a task</button>
        <button class="wb-btn sm" data-chat-clear>Clear conversation</button><button class="wb-btn sm" data-chat-close>Close</button></div>
      <p class="wb-note">Give this agent direct orders. It uses its own AI, instructions, skills and rules${a?.hands.includes('shell') ? ', and may run commands that read the project to answer' : ''}. Chat does not change project files; to have the team do the work, click "Make it a task".</p>
      <div class="ch-log">${this.chat.map((m) => `<div class="ch-msg ${m.role}">
        ${m.role === 'assistant' ? `<div class="md">${renderMarkdown(m.content)}</div>` : `<div class="ch-text">${esc(m.content)}</div>`}
        ${m.commands?.length ? `<details class="wb-note"><summary>Ran ${m.commands.length} commands</summary>${m.commands.map((c) => `<div><code>${esc(c.cmd)}</code> ${c.refused ? '(blocked)' : `exit ${c.code}`}</div>`).join('')}</details>` : ''}
      </div>`).join('') || '<div class="wb-note">No messages yet. e.g.: "Read the contact page and tell me whether the form stores phone numbers"</div>'}
      ${this.sending ? '<div class="ch-msg assistant"><span class="dot run"></span>Answering… (may take 1–3 minutes if the agent reads code)</div>' : ''}</div>
      <div class="ch-input"><textarea id="ch-text" rows="3" placeholder="Message the agent… (Ctrl+Enter to send)" ${this.sending ? 'disabled' : ''}></textarea>
        <button class="wb-btn primary" data-send ${this.sending ? 'disabled' : ''}>Send</button></div>
    </section>`
  }

  // ---------- actions ----------

  private async click(t: HTMLElement): Promise<void> {
    const at = (attr: string) => t.closest<HTMLElement>(`[${attr}]`)?.getAttribute(attr) ?? null
    const w = this.wf
    try {
      if (this.team_ && await this.teamClick(at)) return
      if (at('data-lib') !== null) { this.showLibrary = !this.showLibrary; this.render(); return }
      const use = at('data-use'); if (use) { await api(this.base, { defaultTrade: use }); this.p.defaultTrade = use; this.trade = use; this.onChanged(); await this.load(); return }
      const vw = at('data-view'); if (vw) { this.trade = vw; this.showLibrary = false; await this.load(); return }
      if (!w) return
      if (at('data-default') !== null) { await api(this.base, { defaultTrade: w.id }); this.p.defaultTrade = w.id; this.onChanged(); await this.load(); return }
      if (at('data-clone') !== null) {
        const name = prompt('New workflow name (e.g. SEO articles):', `${w.name} (my copy)`)
        if (!name) return
        const nw = await api<Workflow>(`${this.base}/workflows`, { from: w.id, name })
        this.trade = nw.id; this.onChanged(); await this.load(); return
      }
      if (at('data-wf-remove') !== null) {
        if (!confirm(w.overridesBuiltIn ? 'Drop the project\'s copy and go back to the built-in workflow?' : `Delete workflow "${w.name}"? (kept in .ai-worker/trash)`)) return
        await api(`${this.base}/workflows/${enc(w.id)}/remove`, {}); this.trade = ''; this.onChanged(); await this.load(); return
      }
      const up = at('data-up'), down = at('data-down')
      if (up !== null || down !== null) {
        const i = Number(up ?? down), j = up !== null ? i - 1 : i + 1
        const pipe = [...w.pipeline];[pipe[i], pipe[j]] = [pipe[j], pipe[i]]
        await this.saveWf({ pipeline: pipe }); return
      }
      const del = at('data-del')
      if (del) {
        if (!confirm(`Remove agent "${w.agents.find((a) => a.id === del)?.name}" from the workflow?`)) return
        await this.saveWf({ pipeline: w.pipeline.filter((x) => x !== del) }); return
      }
      if (at('data-add-pick') !== null) { this.adding = this.adding === 'pick' ? null : 'pick'; this.render(); return }
      if (at('data-add-describe') !== null) { this.adding = this.adding === 'describe' ? null : 'describe'; this.render(); this.q<HTMLTextAreaElement>('#ag-desc')?.focus(); return }
      const ta = at('data-tpl-add')
      if (ta) {
        const r = await api<{ id: string }>(`${this.base}/workflows/${enc(w.id)}/agents`, { template: ta })
        this.adding = null; this.editing = r.id; this.onChanged(); await this.load(); return
      }
      const tc = at('data-tpl-custom')
      if (tc) {
        const tp = this.templates.find((x) => x.id === tc)!
        this.draft = { ...tp, from: [], sendBackTo: null, after: undefined as unknown as null }
        this.adding = null; this.editing = '+'; this.render(); this.el.querySelector('.ag-form')?.scrollIntoView({ block: 'nearest' }); return
      }
      if (at('data-draft') !== null) {
        const desc = this.q<HTMLTextAreaElement>('#ag-desc').value.trim()
        if (!desc) return
        this.drafting = true; this.render()
        try {
          this.draft = await api<AgentDraft>('/api/agent-templates/draft', { description: desc, project: this.p.name, trade: w.id })
          this.adding = null; this.editing = '+'
        } finally { this.drafting = false; this.render() }
        this.el.querySelector('.ag-form')?.scrollIntoView({ block: 'nearest' })
        return
      }
      if (at('data-save-tpl') !== null) { await this.saveAsTemplate(t.closest<HTMLElement>('.ag-form')!); return }
      const node = at('data-node'); if (node) { this.editing = node; this.render(); this.el.querySelector('.ag-form')?.scrollIntoView({ block: 'nearest' }); return }
      const ed = at('data-edit'); if (ed) { this.editing = this.editing === ed ? null : ed; this.render(); return }
      if (at('data-add-agent') !== null) { this.draft = null; this.adding = null; this.editing = '+'; this.render(); this.el.querySelector<HTMLInputElement>('.ag-form .f-name')?.focus(); return }
      if (at('data-cancel-edit') !== null) { this.editing = null; this.draft = null; this.render(); return }
      if (t.classList.contains('f-review')) { t.closest('.ag-form')?.querySelector('.f-back-row')?.classList.toggle('hidden', !(t as HTMLInputElement).checked); return }
      if (at('data-save-agent') !== null) { await this.saveAgent(t.closest<HTMLElement>('.ag-form')!); return }
      if (at('data-reset-session') !== null) {
        const id = t.closest<HTMLElement>('.ag-form')!.dataset.form!
        const name = w.agents.find((a) => a.id === id)?.name || id
        if (!confirm(`Start a fresh session for ${name}? The saved CLI conversation for this project is dropped.`)) return
        await api(`${this.base}/sessions/reset`, { agentId: id })
        return
      }
      if (at('data-reset-agent') !== null) {
        const id = t.closest<HTMLElement>('.ag-form')!.dataset.form!
        if (!confirm('Drop this agent\'s own AI, skills and instructions?')) return
        await api(`${this.base}/team/${enc(id)}`, { trade: w.id, model: null, instructions: '', skills: [] }); this.editing = null; await this.load(); return
      }
      if (at('data-save-wf') !== null) {
        await this.saveWf({
          maxRevisions: +this.q<HTMLInputElement>('#wf-rev').value, name: this.q<HTMLInputElement>('#wf-name').value,
          starterTasks: this.q<HTMLTextAreaElement>('#wf-starters').value.split('\n'), shellAllow: this.q<HTMLTextAreaElement>('#wf-shell').value.split('\n'),
        })
        return
      }
      const ch = at('data-chat')
      if (ch) { this.chatWith = ch; this.chat = await api<ChatMessage[]>(`${this.base}/chat/${enc(w.id)}/${enc(ch)}`); this.render(); this.q<HTMLTextAreaElement>('#ch-text')?.focus(); this.el.querySelector('.chat')?.scrollIntoView({ block: 'nearest' }); return }
      if (at('data-chat-close') !== null) { this.chatWith = null; this.render(); return }
      if (at('data-chat-clear') !== null) { if (!confirm('Clear the conversation with this agent?')) return; this.chat = await api(`${this.base}/chat/${enc(w.id)}/${enc(this.chatWith!)}/clear`, {}); this.render(); return }
      if (at('data-send') !== null) { await this.send(); return }
      if (at('data-chat-task') !== null) {
        const typed = this.q<HTMLTextAreaElement>('#ch-text')?.value.trim()
        const last = typed || [...this.chat].reverse().find((m) => m.role === 'user')?.content || ''
        const reply = [...this.chat].reverse().find((m) => m.role === 'assistant')?.content
        this.giveTask(w.id, `${last}${reply ? `\n\n---\nEarlier conversation with ${this.chatWith}:\n${reply.slice(0, 3000)}` : ''}`)
      }
    } catch (e) { alert((e as Error).message) }
  }

  private async send(): Promise<void> {
    const box = this.q<HTMLTextAreaElement>('#ch-text')
    const text = box?.value.trim()
    if (!text || this.sending || !this.chatWith || !this.wf) return
    this.sending = true
    this.chat = [...this.chat, { role: 'user', content: text, at: Date.now() }]
    this.render()
    try { this.chat = await api<ChatMessage[]>(`${this.base}/chat/${enc(this.wf.id)}/${enc(this.chatWith)}`, { text }) }
    catch (e) { this.chat = [...this.chat, { role: 'assistant', content: `⚠ ${(e as Error).message}`, at: Date.now() }] }
    this.sending = false
    this.render()
    this.q<HTMLTextAreaElement>('#ch-text')?.focus()
  }

  private async saveWf(patch: Record<string, unknown>): Promise<void> {
    await api<Workflow>(`${this.base}/workflows/${enc(this.trade)}`, patch)
    this.onChanged()
    await this.load()
    const m = this.el.querySelector('#wf-msg'); if (m) m.textContent = 'Saved.'
  }

  private formValues(form: HTMLElement) {
    const val = (c: string) => form.querySelector<HTMLInputElement>(c)?.value.trim() ?? ''
    const checked = (c: string) => Array.from(form.querySelectorAll<HTMLInputElement>(`${c}:checked`)).map((x) => x.value)
    return {
      name: val('.f-name'), emoji: val('.f-emoji') || '🤖', role: val('.f-role'), tier: val('.f-tier') as 'reasoning' | 'fast',
      reviewer: form.querySelector<HTMLInputElement>('.f-review')!.checked, shell: form.querySelector<HTMLInputElement>('.f-shell')!.checked,
      skills: checked('.f-skill'), from: checked('.f-from'), sendBackTo: val('.f-back') || null,
      instructions: form.querySelector<HTMLTextAreaElement>('.f-ins')!.value, model: val('.f-model') || null,
      after: form.querySelector<HTMLSelectElement>('.f-after')?.value,
    }
  }

  private async saveAgent(form: HTMLElement): Promise<void> {
    const w = this.wf!
    const f = this.formValues(form)
    if (!f.name || !f.role) { alert('The agent needs a name and a role'); return }
    if (form.dataset.form === '+') {
      // New: the server places and connects it
      const r = await api<{ id: string }>(`${this.base}/workflows/${enc(w.id)}/agents`, {
        ...f, after: f.after === '^' ? null : f.after || undefined, instructions: f.instructions || undefined, model: f.model || undefined,
      })
      this.editing = r.id
      this.draft = null
    } else {
      const id = form.dataset.form!
      const old = w.agents.find((a) => a.id === id)!
      const hands = [...new Set([...old.hands.filter((h) => h !== 'shell'), ...(f.shell ? ['shell'] : [])])]
      const agents = w.agents.map(({ instructions: _i, ...a }) => (a.id === id
        ? { ...a, name: f.name, emoji: f.emoji, role: f.role, tier: f.tier, hands, receivesChecks: f.reviewer, from: f.from, sendBackTo: f.reviewer ? f.sendBackTo ?? '' : '' }
        : a))
      await api(`${this.base}/workflows/${enc(w.id)}`, { agents, pipeline: w.pipeline })
      // AI, skills and instructions are the project's per-agent settings
      await api(`${this.base}/team/${enc(id)}`, { trade: w.id, model: f.model, skills: f.skills, instructions: f.instructions })
      this.editing = null
    }
    this.onChanged()
    await this.load()
  }

  private async saveAsTemplate(form: HTMLElement): Promise<void> {
    const f = this.formValues(form)
    if (!f.name || !f.role) { alert('The agent needs a name and a role'); return }
    const id = prompt('Template id (lowercase, digits, dashes):', slugify(f.name) || 'agent-moi')
    if (!id) return
    const category = prompt('Group (e.g. Development, Testing, Content & SEO, Mine):', 'Mine') ?? 'Mine'
    await api('/api/agent-templates', { id, category, ...f })
    this.templates = await api<AgentTemplate[]>('/api/agent-templates')
    alert(`Saved template "${f.name}" to the library (Agent library).`)
  }

  private q<T extends HTMLElement>(s: string): T { return this.el.querySelector(s) as T }
}

const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'a$1').slice(0, 30)
