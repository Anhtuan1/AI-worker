// "Agent" tab: the agent template library. Built-in templates can be read, copied and added to a
// workflow; the owner's own can be edited or deleted. "✨ Create from description" lets the AI write a template.
import { api, esc, type AgentDraft, type AgentTemplate, type ControlProject, type Skill } from './api.js'
import { markdown } from './markdown.js'

const enc = encodeURIComponent
type Form = Partial<AgentTemplate> & { isNew?: boolean }

export class AgentsTab {
  private all: AgentTemplate[] = []
  private skills: Skill[] = []
  private projects: ControlProject[] = []
  private sel: string | null = null
  private form: Form | null = null
  private filter = ''
  private describing = false
  private drafting = false
  private placing = false

  constructor(private el: HTMLElement, private onAdded: (project: string) => void) {
    el.addEventListener('click', (e) => void this.click(e.target as HTMLElement))
    el.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (t.id === 'at-filter') { this.filter = t.value.toLowerCase(); this.renderList() } })
    el.addEventListener('change', (e) => { const t = e.target as HTMLSelectElement; if (t.id === 'at-proj') this.fillTrades() })
  }

  async load(): Promise<void> {
    try {
      const [all, skills, ctl] = await Promise.all([
        api<AgentTemplate[]>('/api/agent-templates'), api<Skill[]>('/api/skills'), api<{ projects: ControlProject[] }>('/api/control'),
      ])
      this.all = all; this.skills = skills; this.projects = ctl.projects
      if (!this.all.some((x) => x.id === this.sel)) this.sel = this.all[0]?.id ?? null
      this.render()
    } catch (e) { this.el.innerHTML = `<div class="wb-empty">${esc((e as Error).message)}</div>` }
  }

  private get t(): AgentTemplate | undefined { return this.all.find((x) => x.id === this.sel) }

  private render(): void {
    this.el.innerHTML = `<div class="pj-list"><input id="at-filter" class="sk-filter" placeholder="Search agents…" value="${esc(this.filter)}"><div id="at-items"></div>
      <button class="wb-btn pj-add" data-at-new>＋ New agent template</button><button class="wb-btn pj-add" data-at-describe>✨ Create from description</button></div>
      <div class="pj-detail" id="at-detail"></div>`
    this.renderList()
    this.renderDetail()
  }

  private renderList(): void {
    const box = this.el.querySelector('#at-items')!
    const list = this.all.filter((x) => !this.filter || `${x.name} ${x.role} ${x.category} ${x.tags.join(' ')}`.toLowerCase().includes(this.filter))
    const cats = [...new Set(list.map((x) => x.category))]
    box.innerHTML = cats.map((c) => `<div class="at-cat">${esc(c)}</div>${list.filter((x) => x.category === c).map((x) => `
      <button class="pj-item ${x.id === this.sel && !this.form && !this.describing ? 'active' : ''}" data-at-sel="${esc(x.id)}">
        <span class="pj-name">${x.emoji} ${esc(x.name)}</span><span class="pj-sub">${x.reviewer ? 'Reviewer · ' : ''}${x.scope === 'user' ? 'Yours' : 'Built-in'}</span></button>`).join('')}`).join('')
      || '<div class="wb-note">No templates</div>'
  }

  private renderDetail(): void {
    const box = this.el.querySelector('#at-detail')!
    if (this.describing) { box.innerHTML = this.describeCard(); return }
    if (this.form) { box.innerHTML = this.formCard(this.form); return }
    const t = this.t
    if (!t) { box.innerHTML = '<div class="wb-empty">No agent templates yet.</div>'; return }
    box.innerHTML = `<div class="wb-form">
      <div class="bl-head"><h2>${t.emoji} ${esc(t.name)}</h2>
        ${t.scope === 'user' ? '<button class="wb-btn sm" data-at-edit>✎ Edit</button><button class="wb-btn sm" data-at-del>🗑 Delete</button>' : '<button class="wb-btn sm" data-at-copy>⧉ Copy to edit</button>'}</div>
      <div class="wb-note">${esc(t.category)} · ${t.scope === 'user' ? 'Your template' : 'Built-in template'} · AI ${t.tier === 'fast' ? 'fast (cheap)' : 'reasoning (strong)'}${t.reviewer ? ' · <b>Reviewer</b> (approves / rejects)' : ''}${t.shell ? ' · may run commands' : ''}</div>
      <p>${esc(t.role)}</p>
      <section class="pj-card at-links">
        <h3>🔗 Connections</h3>
        <div class="at-io"><div><b>⇢ Takes in</b><div class="wb-note">${esc(t.inputs || '—')}</div></div><div class="at-me">${t.emoji}</div><div><b>Delivers ⇢</b><div class="wb-note">${esc(t.outputs || '—')}</div></div></div>
        ${t.reviewer ? '<div class="wb-note">Reviewer: when it rejects, the work goes back to the agent before it (or the agent you choose in the workflow) to fix.</div>' : ''}
      </section>
      ${t.skills.length ? `<div class="wb-note">Skill: ${t.skills.map((s) => esc(this.skills.find((k) => k.id === s)?.name ?? s)).join(', ')}</div>` : ''}
      <section class="pj-card">
        <h3>＋ Add to workflow</h3>
        ${this.projects.length ? `<div class="wb-two"><label>Project<select id="at-proj">${this.projects.map((p) => `<option>${esc(p.name)}</option>`).join('')}</select></label>
          <label>Workflow<select id="at-trade"></select></label></div>
          <div class="wb-actions"><button class="wb-btn sm primary" data-at-place ${this.placing ? 'disabled' : ''}>Add this agent</button><span class="wb-note" id="at-msg">The agent is placed in a sensible spot; adjust its connections in the project's Team tab.</span></div>`
        : '<div class="wb-note">No projects yet.</div>'}
      </section>
      <details open><summary class="wb-note">Instructions (system prompt)</summary><div class="md">${markdown(t.instructions)}</div></details>
    </div>`
    this.fillTrades()
  }

  private fillTrades(): void {
    const proj = this.el.querySelector<HTMLSelectElement>('#at-proj')
    const sel = this.el.querySelector<HTMLSelectElement>('#at-trade')
    if (!proj || !sel) return
    const p = this.projects.find((x) => x.name === proj.value)
    sel.innerHTML = (p?.trades ?? []).map((t) => `<option value="${esc(t.id)}" ${t.id === p?.defaultTrade ? 'selected' : ''}>${esc(t.name)}${t.id === p?.defaultTrade ? ' ★' : ''}</option>`).join('')
  }

  private describeCard(): string {
    return `<div class="wb-form"><h2>✨ Create an agent template from a description</h2>
      <label>Describe the agent: what it does, what it takes from whom, what it delivers to whom, whether it reviews others' work
        <textarea id="at-desc" rows="5" placeholder="e.g. An agent that writes apartment listing descriptions: takes the unit details (area, orientation, price) from the owner, writes 3 short versions for Zalo/Facebook, and hands them to the Content editor to check." ${this.drafting ? 'disabled' : ''}></textarea></label>
      <div class="wb-actions"><button class="wb-btn primary" data-at-draft ${this.drafting ? 'disabled' : ''}>${this.drafting ? '⏳ AI is designing…' : '✨ Create'}</button><button class="wb-btn" data-at-cancel>Cancel</button>
        <span class="wb-note">The AI writes the role, connections and instructions and picks skills; you review before saving.</span></div></div>`
  }

  private formCard(f: Form): string {
    const v = (x: unknown) => esc(String(x ?? ''))
    return `<div class="wb-form at-form"><h2>${f.isNew ? 'New agent template' : `Edit template: ${v(f.name)}`}</h2>
      <div class="wb-two">
        <label>Name<input class="f-name" value="${v(f.name)}" placeholder="e.g. Page speed checker"></label>
        <label>Template id<input class="f-id" value="${v(f.id)}" ${f.isNew ? '' : 'disabled'} placeholder="kiem-tra-toc-do"></label>
      </div>
      <div class="wb-two">
        <label>Icon<input class="f-emoji" value="${v(f.emoji ?? '🤖')}" maxlength="4"></label>
        <label>Group<input class="f-cat" value="${v(f.category ?? 'Mine')}" list="at-cats"><datalist id="at-cats">${[...new Set(this.all.map((x) => x.category))].map((c) => `<option>${esc(c)}</option>`).join('')}</datalist></label>
      </div>
      <label>Role (one sentence)<input class="f-role" value="${v(f.role)}"></label>
      <fieldset class="ag-flow"><legend>🔗 Connections</legend>
        <label>Takes in (what it needs, from which agent)<input class="f-in" value="${v(f.inputs)}" placeholder="e.g. Fixed code from the PHP developer"></label>
        <label>Delivers (to whom, in what form)<input class="f-out" value="${v(f.outputs)}" placeholder="e.g. List of heavy images and render-blocking scripts → to QA"></label>
      </fieldset>
      <div class="wb-two">
        <label>AI tier<select class="f-tier"><option value="reasoning" ${f.tier !== 'fast' ? 'selected' : ''}>Reasoning (strong)</option><option value="fast" ${f.tier === 'fast' ? 'selected' : ''}>Fast (cheap)</option></select></label>
        <div class="wb-check"><label><input type="checkbox" class="f-review" ${f.reviewer ? 'checked' : ''}> Reviewer (gives a VERDICT)</label>
          <label><input type="checkbox" class="f-shell" ${f.shell ? 'checked' : ''}> May run commands (if the workflow allows)</label></div>
      </div>
      <div><div class="wb-note">Skill:</div><div class="sk-pick">${this.skills.map((s) => `<label title="${esc(s.description)}"><input type="checkbox" class="f-skill" value="${esc(s.id)}" ${f.skills?.includes(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('')}</div></div>
      <label>Detailed instructions (system prompt)<textarea class="f-ins" rows="14">${v(f.instructions)}</textarea></label>
      <div class="wb-actions"><button class="wb-btn primary" data-at-save>Save template</button><button class="wb-btn" data-at-cancel>Cancel</button></div></div>`
  }

  private async click(t: HTMLElement): Promise<void> {
    const at = (a: string) => t.closest<HTMLElement>(`[${a}]`)?.getAttribute(a) ?? null
    try {
      const sel = at('data-at-sel'); if (sel) { this.sel = sel; this.form = null; this.describing = false; this.render(); return }
      if (at('data-at-new') !== null) { this.form = { isNew: true, tier: 'reasoning', skills: [] }; this.describing = false; this.render(); return }
      if (at('data-at-describe') !== null) { this.describing = true; this.form = null; this.render(); this.el.querySelector<HTMLTextAreaElement>('#at-desc')?.focus(); return }
      if (at('data-at-cancel') !== null) { this.form = null; this.describing = false; this.render(); return }
      if (at('data-at-edit') !== null) { this.form = { ...this.t! }; this.render(); return }
      if (at('data-at-copy') !== null) { this.form = { ...this.t!, id: `${this.t!.id}-mine`, isNew: true, category: this.t!.category }; this.render(); return }
      if (at('data-at-del') !== null) {
        if (!confirm(`Delete template "${this.t!.name}"? (agents already added to workflows are not affected)`)) return
        await api(`/api/agent-templates/${enc(this.t!.id)}/remove`, {}); this.sel = null; await this.load(); return
      }
      if (at('data-at-draft') !== null) {
        const desc = this.el.querySelector<HTMLTextAreaElement>('#at-desc')!.value.trim()
        if (!desc) return
        this.drafting = true; this.renderDetail()
        try {
          const d = await api<AgentDraft>('/api/agent-templates/draft', { description: desc })
          this.describing = false
          this.form = { ...d, id: slug(d.name), isNew: true }
        } finally { this.drafting = false; this.render() }
        return
      }
      if (at('data-at-save') !== null) { await this.save(); return }
      if (at('data-at-place') !== null) {
        const project = this.el.querySelector<HTMLSelectElement>('#at-proj')!.value
        const trade = this.el.querySelector<HTMLSelectElement>('#at-trade')!.value
        if (!trade) return
        this.placing = true
        try {
          await api(`/api/projects/${enc(project)}/workflows/${enc(trade)}/agents`, { template: this.t!.id })
          this.el.querySelector('#at-msg')!.innerHTML = `<span class="wb-badge ok">✓ Added to ${esc(project)}</span>`
          this.onAdded(project)
        } finally { this.placing = false }
      }
    } catch (e) { alert((e as Error).message) }
  }

  private async save(): Promise<void> {
    const f = this.el.querySelector<HTMLElement>('.at-form')!
    const val = (c: string) => f.querySelector<HTMLInputElement>(c)?.value.trim() ?? ''
    const id = this.form?.isNew ? val('.f-id') || slug(val('.f-name')) : this.form!.id!
    const saved = await api<AgentTemplate>('/api/agent-templates', {
      id, name: val('.f-name'), emoji: val('.f-emoji'), category: val('.f-cat'), role: val('.f-role'), inputs: val('.f-in'), outputs: val('.f-out'),
      tier: val('.f-tier'), reviewer: f.querySelector<HTMLInputElement>('.f-review')!.checked, shell: f.querySelector<HTMLInputElement>('.f-shell')!.checked,
      skills: Array.from(f.querySelectorAll<HTMLInputElement>('.f-skill:checked')).map((x) => x.value),
      instructions: f.querySelector<HTMLTextAreaElement>('.f-ins')!.value,
    })
    this.form = null
    this.sel = saved.id
    await this.load()
  }
}

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'a$1').slice(0, 40)
