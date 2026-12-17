// New project in 4 steps: ① pick the folder, AI scans it · ② the owner describes the project and the work ·
// ③ AI proposes a team of agents (edit, add, choose each agent's AI) · ④ first task, for one agent or the team.
import { api, esc, type AgentDraft, type AgentTemplate, type ProviderInfo, type WorkflowAgent, cleanPath } from './api.js'
import { flowDiagram } from './flow-diagram.js'
import type { Profile, ProposedAgent } from './workflow-panel.js'

const enc = encodeURIComponent
const STEPS = ['Pick folder', 'Describe project', 'Team', 'First task']
const COLORS = ['#00ccff', '#00ff88', '#c084fc', '#ff9500', '#f472b6', '#facc15', '#34d399', '#0088ff']

export class Wizard {
  private step = 1
  private path = ''
  private fs: { path: string; parent: string | null; dirs: string[]; hasAiWorker: boolean } | null = null
  private scan: (Profile & { name: string; privateFiles: string[]; fileCount: number }) | null = null
  private scanning = false
  private hidden = new Set<string>()
  private extraHidden = ''
  private name = ''
  private description = ''
  private work = ''
  private models = { reasoning: 'claude-cli/sonnet', fast: 'claude-cli/haiku' }
  private available: string[] = []
  private templates: AgentTemplate[] = []
  private team: ProposedAgent[] = []
  private teamFor = ''
  private note = ''
  private busy = '' // what the AI is doing now
  private open: number | null = null // agent whose instructions are shown
  private firstAgent = ''
  private firstTask = ''
  private error = ''

  constructor(private el: HTMLElement, private onDone: (project: string, tab: 'team' | 'watch') => void, private onCancel: () => void) {
    el.addEventListener('click', (e) => void this.click(e.target as HTMLElement))
    // Text fields on 'input', selects and checkboxes on 'change' (each change handled once)
    el.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (t.tagName !== 'SELECT' && t.type !== 'checkbox') this.input(t) })
    el.addEventListener('change', (e) => { const t = e.target as HTMLInputElement; if (t.tagName === 'SELECT' || t.type === 'checkbox') this.input(t) })
  }

  /** Start over (each time the owner opens "＋ New project"). */
  async start(): Promise<void> {
    Object.assign(this, { step: 1, scan: null, team: [], teamFor: '', note: '', busy: '', error: '', firstTask: '', firstAgent: '', description: '', work: '', name: '', open: null })
    this.hidden.clear()
    try {
      const [st, tpl] = await Promise.all([api<{ providers: ProviderInfo[] }>('/api/settings'), api<AgentTemplate[]>('/api/agent-templates').catch(() => [])])
      this.available = [...new Set(st.providers.flatMap((p) => p.models))]
      this.templates = tpl
      const cli = st.providers.find((p) => p.available)
      if (cli && !this.available.includes(this.models.reasoning)) this.models = { reasoning: cli.models[0], fast: cli.models[1] ?? cli.models[0] }
    } catch { /* keep defaults */ }
    await this.browse(this.path)
  }

  private async browse(path: string): Promise<void> {
    try { this.fs = await api(`/api/fs?path=${enc(path)}`); this.path = this.fs!.path; this.error = '' } catch (e) { this.path = path; this.error = `${(e as Error).message}: ${path}` }
    this.render()
  }

  // ---------- render ----------

  private render(): void {
    const head = `<div class="wz-head"><h2>＋ New project</h2><button class="wb-btn sm" data-wz-cancel>✕ Cancel</button></div>
      <ol class="wz-steps">${STEPS.map((s, i) => `<li class="${i + 1 === this.step ? 'on' : i + 1 < this.step ? 'done' : ''}"><span>${i + 1 < this.step ? '✓' : i + 1}</span>${s}</li>`).join('')}</ol>`
    const body = this.step === 1 ? this.step1() : this.step === 2 ? this.step2() : this.step === 3 ? this.step3() : this.step4()
    this.el.innerHTML = `<div class="wz">${head}${this.error ? `<div class="wz-error">⚠ ${esc(this.error)}</div>` : ''}${body}</div>`
    // A typed or pasted folder opens on Enter or when leaving the field (bound here: the workbench stops key events higher up)
    const pathIn = this.el.querySelector<HTMLInputElement>('#wz-path')
    if (pathIn) {
      const open = () => { const v = cleanPath(pathIn.value); if (v && v !== this.fs?.path) { this.error = ''; void this.browse(v) } }
      pathIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); open() } })
      pathIn.addEventListener('change', open)
    }
  }

  private step1(): string {
    const f = this.fs
    const s = this.scan
    return `<section class="pj-card">
      <h3>① Pick the project's code folder</h3>
      <p class="wb-note">The AI reads the structure and the main files to understand what the project does. Secret files (.env, keys, passwords) and customer data (data/, backups, uploads, *.log, *.sql…) <b>are never read</b>. No file is changed.</p>
      <label>Folder<input id="wz-path" value="${esc(this.path)}"></label>
      ${f ? `<div class="fs-box"><div class="fs-head">${f.parent ? `<button class="wb-btn sm" data-fs="${esc(f.parent)}">↑ Up</button>` : ''}<code>${esc(f.path)}</code>${f.hasAiWorker ? ' <span class="wb-badge ok">has .ai-worker</span>' : ''}</div>
        <div class="fs-dirs">${f.dirs.map((d) => `<button data-fs="${esc(join(f.path, d))}">📁 ${esc(d)}</button>`).join('') || '<span class="wb-note">No subfolders</span>'}</div></div>` : ''}
      <div class="wb-actions"><button class="wb-btn primary" data-scan ${this.busy ? 'disabled' : ''}>${this.scanning ? '⏳ The AI is reading the project… (30–90 seconds)' : s ? '🔍 Scan again' : '🔍 Let the AI learn this project'}</button></div>
    </section>
    ${s ? `<section class="pj-card wz-scan">
      <h3>🔍 What the AI understood</h3>
      <p class="tm-summary">${esc(s.summary || 'The AI could not tell what this project does.')}</p>
      ${s.purpose ? `<p><b>Purpose:</b> ${esc(s.purpose)}</p>` : ''}
      ${s.stack?.length ? `<div class="wb-chips static">${s.stack.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
      <div class="wz-cols">
        ${s.features?.length ? `<div><b>Main features</b><ul>${s.features.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${s.structure?.length ? `<div><b>Structure</b><ul>${s.structure.map((x) => `<li><code>${esc(x.path)}</code> ${esc(x.what)}</li>`).join('')}</ul></div>` : ''}
      </div>
      ${s.risks?.length ? `<div><b>⚠ Things to watch</b><ul>${s.risks.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      <div class="wz-private"><b>🔒 Files agents may never read</b> <span class="wb-note">(${s.fileCount} files in the project; untick a file that is not private data)</span>
        <div class="sk-pick">${s.privateFiles.map((x) => `<label><input type="checkbox" class="wz-hide" value="${esc(x)}" ${this.hidden.has(x) ? 'checked' : ''}> <code>${esc(x)}</code></label>`).join('') || '<span class="wb-note">No private files found.</span>'}</div>
        <label>More patterns to hide (comma-separated)<input id="wz-extra" value="${esc(this.extraHidden)}" placeholder="VD: data/orders/*, config/prod.php"></label></div>
      <div class="wb-actions"><button class="wb-btn primary" data-next>Next: describe the project →</button></div>
    </section>` : ''}`
  }

  private step2(): string {
    const s = this.scan!
    return `<section class="pj-card">
      <h3>② Describe the project and the work</h3>
      <p class="wb-note">The AI filled this in from what it understood; correct it. The clearer the description, the better the team fits.</p>
      <label>Project name<input id="wz-name" value="${esc(this.name)}"></label>
      <label>What the project is, who it is for, its goal<textarea id="wz-desc" rows="4">${esc(this.description)}</textarea></label>
      <label>What work you will give the team<textarea id="wz-work" rows="5" placeholder="e.g. fix bugs, add small features, write an SEO article every week, check security before deploying…">${esc(this.work)}</textarea></label>
      ${s.suggestedWork?.length ? `<div class="wb-note">AI suggestions (click to add):</div><div class="wb-chips">${s.suggestedWork.map((x, i) => `<button type="button" data-work="${i}">＋ ${esc(x)}</button>`).join('')}</div>` : ''}
      <div class="wb-actions"><button class="wb-btn" data-back>← Back</button><button class="wb-btn primary" data-next ${this.description.trim() ? '' : 'disabled'}>Next: the AI proposes a team →</button></div>
    </section>`
  }

  private step3(): string {
    const pseudo: WorkflowAgent[] = this.team.map((a, i) => ({ id: a.key, name: a.name, emoji: a.emoji, role: a.role, tier: a.tier, tools: [], hands: [], color: COLORS[i % COLORS.length], receivesChecks: a.reviewer, instructions: '', from: a.from, sendBackTo: a.sendBackTo ?? undefined }))
    const keys = this.team.map((a) => a.key)
    const opt = (sel: string | null | undefined, first: string) => `<option value="">${esc(first)}</option>${this.available.map((m) => `<option value="${esc(m)}" ${m === sel ? 'selected' : ''}>${esc(m)}</option>`).join('')}`
    return `<section class="pj-card">
      <div class="bl-head"><h3>③ The project's team</h3><button class="wb-btn sm" data-propose ${this.busy ? 'disabled' : ''}>↻ Propose again</button></div>
      ${this.busy === 'propose' ? '<div class="wz-busy">⏳ The AI is choosing a team for your project and work… (30–90 seconds)</div>' : ''}
      ${this.note ? `<p class="wb-note">💡 ${esc(this.note)}</p>` : ''}
      <div class="wb-two">
        <label>Default AI for reasoning work<select id="wz-m-r">${opt(this.models.reasoning, this.models.reasoning)}</select></label>
        <label>Default AI for fast / cheap work<select id="wz-m-f">${opt(this.models.fast, this.models.fast)}</select></label>
      </div>
      <p class="wb-note">Every AI is listed, including ones that still need a sign-in. Connect them under Settings → AI providers.</p>
      ${this.team.length ? flowDiagram(pseudo, keys) : ''}
      <div class="tm-grid">${this.team.map((a, i) => `
        <div class="tm-card ${a.reviewer ? 'rev' : ''}" style="--c:${COLORS[i % COLORS.length]}">
          <div class="tm-top"><input class="wz-f tm-emoji-in" data-i="${i}" data-f="emoji" value="${esc(a.emoji)}" maxlength="4">
            <div class="tm-title"><input class="wz-f" data-i="${i}" data-f="name" value="${esc(a.name)}"><span class="tm-no">step ${i + 1}</span></div></div>
          <textarea class="wz-f tm-role-in" data-i="${i}" data-f="role" rows="2">${esc(a.role)}</textarea>
          ${a.why ? `<div class="wb-note">💡 ${esc(a.why)}</div>` : ''}
          <div class="wb-note ag-links">🔗 ${a.from.length ? `Reads results of: ${a.from.map((k) => esc(this.team.find((x) => x.key === k)?.name ?? k)).join(', ')}` : i ? 'Reads results of: all earlier steps' : 'Reads: your request'}${a.reviewer ? ` · Rejected → ${esc(this.team.find((x) => x.key === (a.sendBackTo ?? [...keys.slice(0, i)].reverse().find((k) => !this.team.find((y) => y.key === k)?.reviewer)))?.name ?? '—')} fixes` : ''}</div>
          <label class="tm-ai">🤖 AI<select class="wz-f" data-i="${i}" data-f="model">${opt(a.model, `${a.tier === 'fast' ? 'fast' : 'reasoning'} tier (${a.tier === 'fast' ? this.models.fast : this.models.reasoning})`)}</select></label>
          <label class="wb-check-inline"><input type="checkbox" class="wz-f" data-i="${i}" data-f="reviewer" ${a.reviewer ? 'checked' : ''}> Reviewer (approves / rejects)</label>
          ${a.skills.length ? `<div class="tm-skills">${a.skills.map((s) => `<span>${esc(s)}</span>`).join('')}</div>` : ''}
          <div class="tm-acts"><button class="wb-btn sm" data-ins="${i}">${this.open === i ? 'Hide instructions' : '📄 Instructions'}</button>
            <span class="tm-more"><button class="wb-btn sm icon" data-mv="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''}>←</button><button class="wb-btn sm icon" data-mv="${i}" data-d="1" ${i === this.team.length - 1 ? 'disabled' : ''}>→</button><button class="wb-btn sm icon" data-rm="${i}">✕</button></span></div>
          ${this.open === i ? `<textarea class="wz-f mono" data-i="${i}" data-f="instructions" rows="12">${esc(a.instructions)}</textarea>` : ''}
        </div>`).join('')}</div>
      <div class="wz-add">
        <label>✨ Ask for another agent: describe what you need<input id="wz-draft" placeholder="e.g. an agent that writes a weekly SEO article on construction progress, reading the SEO strategist's results" ${this.busy ? 'disabled' : ''}></label>
        <button class="wb-btn sm primary" data-draft ${this.busy ? 'disabled' : ''}>${this.busy === 'draft' ? '⏳ The AI is creating…' : '✨ Add'}</button>
        <select id="wz-tpl"><option value="">📚 Or add from a template…</option>${this.templates.map((t) => `<option value="${esc(t.id)}">${t.emoji} ${esc(t.name)} — ${esc(t.category)}</option>`).join('')}</select>
      </div>
      <div class="wb-actions"><button class="wb-btn" data-back>← Back</button><button class="wb-btn primary" data-next ${this.team.length && !this.busy ? '' : 'disabled'}>Next: first task →</button></div>
    </section>`
  }

  private step4(): string {
    const s = this.scan!
    return `<section class="pj-card">
      <h3>④ First task</h3>
      <p class="wb-note">Give it to one agent: it does the work, the reviewers after it check, and rejected work goes back to it. Or give it to the whole team. When the run finishes, each agent saves what it learned about the project into its own skill.</p>
      <label>Give to<select id="wz-agent"><option value="">👥 Whole team (runs the flow)</option>${this.team.map((a) => `<option value="${esc(a.key)}" ${a.key === this.firstAgent ? 'selected' : ''}>${a.emoji} ${esc(a.name)}${a.reviewer ? ' (reviewer)' : ''}</option>`).join('')}</select></label>
      <label>Task<textarea id="wz-task" rows="5" placeholder="Describe the result you want…">${esc(this.firstTask)}</textarea></label>
      ${s.suggestedWork?.length ? `<div class="wb-chips">${s.suggestedWork.map((x, i) => `<button type="button" data-task="${i}">${esc(x)}</button>`).join('')}</div>` : ''}
      <div class="wz-sum"><b>${esc(this.name)}</b> · ${this.team.length} agent: ${this.team.map((a) => `${a.emoji} ${esc(a.name)}`).join(' → ')}<br><span class="wb-note">📂 ${esc(this.path)} · ${this.hidden.size} items hidden from agents</span></div>
      <div class="wb-actions"><button class="wb-btn" data-back>← Back</button>
        <button class="wb-btn" data-create="later" ${this.busy ? 'disabled' : ''}>Create project, give work later</button>
        <button class="wb-btn primary" data-create="now" ${this.busy ? 'disabled' : ''}>${this.busy === 'create' ? '⏳ Creating…' : '✓ Create project and start'}</button></div>
    </section>`
  }

  // ---------- actions ----------

  private input(t: HTMLInputElement): void {
    if (t.id === 'wz-path') this.path = cleanPath(t.value)
    if (t.id === 'wz-name') this.name = t.value
    if (t.id === 'wz-desc') { this.description = t.value; this.el.querySelector<HTMLButtonElement>('[data-next]')!.disabled = !t.value.trim() }
    if (t.id === 'wz-work') this.work = t.value
    if (t.id === 'wz-extra') this.extraHidden = t.value
    if (t.id === 'wz-task') this.firstTask = t.value
    if (t.id === 'wz-agent') this.firstAgent = t.value
    if (t.id === 'wz-m-r' && t.value) this.models.reasoning = t.value
    if (t.id === 'wz-m-f' && t.value) this.models.fast = t.value
    if (t.classList.contains('wz-hide')) { if (t.checked) this.hidden.add(t.value); else this.hidden.delete(t.value) }
    if (t.classList.contains('wz-f')) {
      const a = this.team[+t.dataset.i!] as unknown as Record<string, unknown>
      const f = t.dataset.f!
      a[f] = t.type === 'checkbox' ? t.checked : f === 'model' ? (t.value || null) : t.value
      if (t.type === 'checkbox' || t.tagName === 'SELECT') this.render()
    }
    if (t.id === 'wz-tpl' && t.value) {
      const tp = this.templates.find((x) => x.id === t.value)!
      this.add({ key: this.newKey(tp.id), template: tp.id, name: tp.name, emoji: tp.emoji, role: tp.role, tier: tp.tier, reviewer: tp.reviewer, skills: tp.skills, instructions: tp.instructions, why: '', from: [], sendBackTo: null })
    }
  }

  private newKey(base: string): string {
    let k = base.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24) || 'agent'
    for (let n = 2; this.team.some((a) => a.key === k); n++) k = `${base.slice(0, 24)}-${n}`
    return k
  }

  /** Add an agent: workers before the first reviewer, reviewers last (unless `after` says otherwise). */
  private add(a: ProposedAgent, after?: string | null): void {
    let at: number
    if (after === null) at = 0
    else if (after && this.team.some((x) => x.key === after)) at = this.team.findIndex((x) => x.key === after) + 1
    else if (a.reviewer) at = this.team.length
    else { const r = this.team.findIndex((x) => x.reviewer); at = r < 0 ? this.team.length : r }
    this.team.splice(at, 0, a)
    this.render()
  }

  private async click(t: HTMLElement): Promise<void> {
    const at = (a: string) => t.closest<HTMLElement>(`[${a}]`)?.getAttribute(a) ?? null
    this.error = ''
    try {
      if (at('data-wz-cancel') !== null) { if (this.step === 1 || confirm('Cancel creating the project?')) this.onCancel(); return }
      const fs = at('data-fs'); if (fs) { await this.browse(fs); return }
      if (at('data-scan') !== null) {
        this.scanning = true; this.busy = 'scan'; this.render()
        try {
          this.scan = await api('/api/scan', { path: this.path, model: this.models.reasoning })
          this.hidden = new Set(this.scan!.privateFiles)
          this.name = this.name || this.scan!.name
          this.description = [this.scan!.summary, this.scan!.purpose].filter(Boolean).join('\n')
        } finally { this.scanning = false; this.busy = '' }
        this.render(); return
      }
      if (at('data-back') !== null) { this.step--; this.render(); return }
      if (at('data-next') !== null) {
        this.step++
        // Step 3 proposes a team for what was written in step 2 (again when that changed)
        const forWhat = `${this.description}\n${this.work}`
        if (this.step === 3 && this.teamFor !== forWhat) { this.teamFor = forWhat; await this.propose() } else this.render()
        return
      }
      const w = at('data-work'); if (w !== null) { this.work = [this.work.trim(), this.scan!.suggestedWork![+w]].filter(Boolean).join('\n'); this.render(); return }
      const tk = at('data-task'); if (tk !== null) { this.firstTask = this.scan!.suggestedWork![+tk]; this.render(); return }
      if (at('data-propose') !== null) { await this.propose(); return }
      const ins = at('data-ins'); if (ins !== null) { this.open = this.open === +ins ? null : +ins; this.render(); return }
      const rm = at('data-rm')
      if (rm !== null) {
        const gone = this.team.splice(+rm, 1)[0]
        for (const a of this.team) { a.from = a.from.filter((k) => k !== gone.key); if (a.sendBackTo === gone.key) a.sendBackTo = null }
        this.render(); return
      }
      const mv = at('data-mv')
      if (mv !== null) {
        const i = +mv, j = i + Number(t.closest<HTMLElement>('[data-mv]')!.dataset.d)
        ;[this.team[i], this.team[j]] = [this.team[j], this.team[i]]
        // A connection only points to an earlier agent
        this.team.forEach((a, k) => { const before = this.team.slice(0, k).map((x) => x.key); a.from = a.from.filter((f) => before.includes(f)); if (a.sendBackTo && !before.includes(a.sendBackTo)) a.sendBackTo = null })
        this.render(); return
      }
      if (at('data-draft') !== null) {
        const desc = this.el.querySelector<HTMLInputElement>('#wz-draft')!.value.trim()
        if (!desc) return
        this.busy = 'draft'; this.render()
        try {
          const d = await api<AgentDraft>('/api/agent-templates/draft', { description: desc, workflow: { name: this.name, pipeline: this.team.map((a) => a.key), agents: this.team.map((a) => ({ id: a.key, name: a.name, role: a.role, receivesChecks: a.reviewer })) } })
          this.busy = ''
          this.add({ key: this.newKey(d.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')), name: d.name, emoji: d.emoji, role: d.role, tier: d.tier, reviewer: d.reviewer, skills: d.skills, instructions: d.instructions, why: 'You asked for it', from: d.from, sendBackTo: d.sendBackTo }, d.after)
        } finally { this.busy = ''; this.render() }
        return
      }
      const cr = at('data-create'); if (cr) { await this.create(cr === 'now'); return }
    } catch (e) { this.error = (e as Error).message; this.busy = ''; this.render() }
  }

  private async propose(): Promise<void> {
    this.busy = 'propose'; this.render()
    try {
      const profile = { ...this.scan, name: this.name, description: this.description, work: this.work }
      const r = await api<{ agents: ProposedAgent[]; note: string }>('/api/team/propose', { profile, model: this.models.reasoning })
      this.team = r.agents.map((a) => ({ ...a, model: null }))
      this.note = r.note
      this.firstAgent = this.team.find((a) => !a.reviewer)?.key ?? ''
    } finally { this.busy = ''; this.render() }
  }

  private async create(withTask: boolean): Promise<void> {
    const task = this.firstTask.trim()
    if (withTask && !task) { this.error = 'Enter the task, or click "Create project, give work later"'; this.render(); return }
    this.busy = 'create'; this.render()
    try {
      const { privateFiles: _p, ...profile } = this.scan!
      const extra = this.extraHidden.split(',').map((s) => s.trim()).filter(Boolean)
      const p = await api<{ name: string; defaultTrade: string; agentIds?: Record<string, string> }>('/api/projects', {
        path: this.path, name: this.name.trim() || undefined, trade: 'software', models: this.models,
        profile: { ...profile, name: this.name, description: this.description, work: this.work },
        private: [...this.hidden, ...extra],
        team: { name: `Team ${this.name}`.slice(0, 60), agents: this.team.map(({ why: _w, template: _t, ...a }) => a) },
      })
      if (withTask) {
        const agent = this.firstAgent ? p.agentIds?.[this.firstAgent] : undefined
        await api('/api/runs', { project: p.name, trade: p.defaultTrade, task, ...(agent ? { agent } : {}) })
      }
      this.onDone(p.name, withTask ? 'watch' : 'team')
    } finally { this.busy = '' }
  }
}

const join = (a: string, b: string) => `${a.replace(/[\\/]$/, '')}${a.includes('\\') ? '\\' : '/'}${b}`
