// dashboard/src/agent-composer.ts
// The agent panel's composer: pick a project, then either send the work to a team
// or name one AI. One AI answers in this panel and does not run the team.
import { api, esc, type ControlProject, type ProviderInfo, type QueueItem } from './api.js'

interface DirectTurn {
  id: string
  project: string
  model: string
  prompt: string
  answer: string
  status: 'answering' | 'done' | 'failed'
  at: number
}

export class AgentComposer {
  private projects: ControlProject[] = []
  private providers: ProviderInfo[] = []
  private queue: QueueItem[] = []
  private turns: DirectTurn[] = []
  private project: string | null = null
  /** Empty means the team. Otherwise a model id. */
  private who = ''
  /** Empty means the project's default team. */
  private trade = ''
  private busy = false
  private msg = ''
  /** -1 is the text being typed. 0..n-1 walks earlier requests. */
  private recall = -1
  private draft = ''

  constructor(private el: HTMLElement, private onSent: (project: string, started: boolean) => void, private onOpen: (item: QueueItem) => void) {
    el.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement
      if (t.id !== 'ac-text') return
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void this.send(); return }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') this.recallRequest(e, t as HTMLTextAreaElement)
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
      if (t.id === 'ac-project') { this.project = t.value; this.recall = -1; this.draft = ''; this.render(true) }
      if (t.id === 'ac-who') { this.who = t.value; this.render(true) }
      if (t.id === 'ac-trade') this.trade = t.value
    })
    el.addEventListener('input', (e) => {
      const t = e.target as HTMLTextAreaElement
      if (t.id !== 'ac-text') return
      this.recall = -1
      this.draft = t.value
      t.style.height = 'auto'
      t.style.height = `${Math.min(t.scrollHeight, 220)}px`
    })
    void this.loadProviders()
  }

  setProjects(p: ControlProject[]): void { this.projects = p; if (!this.project || !p.some((x) => x.name === this.project)) this.project = p[0]?.name ?? null; this.render(true) }
  setProject(name: string | null): void { if (name && name !== this.project) { this.project = name; this.render(true) } }
  setQueue(q: QueueItem[]): void { this.queue = q; this.render(true) }

  private get p(): ControlProject | undefined { return this.projects.find((x) => x.name === this.project) }

  private async loadProviders(): Promise<void> {
    try {
      const s = await api<{ providers: ProviderInfo[] }>('/api/settings')
      this.providers = s.providers ?? []
      this.render(true)
    } catch { /* the team path still works without the model list */ }
  }

  private shortModel(id: string): string {
    const i = id.lastIndexOf('/')
    return i >= 0 ? id.slice(i + 1) : id
  }

  private whoOptions(): string {
    const known = new Set(this.providers.flatMap((p) => p.models))
    if (this.who && known.size && !known.has(this.who)) this.who = ''
    const team = `<option value="" ${this.who ? '' : 'selected'}>The team</option>`
    const groups = this.providers.map((p) => {
      const state = p.available ? 'ready' : p.connect === 'key' ? 'needs a key' : p.connect === 'cli' ? 'sign in' : 'local'
      const opts = p.models.map((m) => `<option value="${esc(m)}" ${m === this.who ? 'selected' : ''}>${esc(this.shortModel(m))}</option>`).join('')
      return `<optgroup label="${esc(`${p.label.split(' (')[0]} · ${state}`)}">${opts}</optgroup>`
    }).join('')
    return team + groups
  }

  private historyHtml(): string {
    const S: Record<string, string> = { running: '● working', waiting: '⏳ waiting for you', queued: '◌ queued', done: '✓ done', failed: '⚠ failed', cancelled: '■ cancelled', skipped: '↷ skipped' }
    const tasks = this.queue.filter((q) => q.project === this.project && q.kind === 'task')
    const asks = this.turns.filter((t) => t.project === this.project)
    const feed = [
      ...tasks.map((item) => ({ at: item.createdAt, html: `<button class="ac-msg" data-ac-item="${esc(item.id)}"><span class="ac-who">${item.source === 'autopilot' ? '∞ Always-on' : 'You'}</span><span class="ac-text">${esc((item.task ?? '').split('\n')[0].slice(0, 220))}</span><span class="ac-state ${item.status}">${S[item.status] ?? item.status}${item.verdict === 'rejected' ? ' · reviewer rejected' : item.verdict === 'approved' ? ' · reviewer approved' : ''}</span></button>` })),
      ...asks.map((t) => ({ at: t.at, html: this.askHtml(t) })),
    ].sort((a, b) => a.at - b.at).slice(-8)
    if (!feed.length) {
      return `<div class="ac-empty"><b>Ask your AI team</b><span>Describe what you want built or fixed. The team plans, does the work and a reviewer checks it. Or pick one AI under Who answers — that AI replies here and does not run the team. Press Enter to send, Shift+Enter for a new line. Up and Down bring back an earlier request.</span></div>`
    }
    return feed.map((x) => x.html).join('')
  }

  private askHtml(t: DirectTurn): string {
    const body = t.status === 'answering' ? '● answering…' : t.answer
    const fail = t.status === 'failed' ? ' failed' : ''
    return `<div class="ac-pair"><div class="ac-msg direct"><span class="ac-who">You</span><span class="ac-text">${esc(t.prompt)}</span></div><div class="ac-msg direct"><span class="ac-who">${esc(this.shortModel(t.model))}</span><span class="ac-text ac-answer${fail}">${esc(body)}</span></div></div>`
  }

  private render(keepText = false): void {
    const old = this.el.querySelector<HTMLTextAreaElement>('#ac-text')
    const text = keepText ? old?.value ?? '' : ''
    const focused = document.activeElement === old
    const p = this.p
    const trades = (p?.trades ?? []).filter((t) => t.id !== 'po')
    if (this.trade && !trades.some((t) => t.id === this.trade)) this.trade = ''
    const tradeValue = this.trade || p?.defaultTrade || ''
    const direct = !!this.who
    const placeholder = !p ? 'Add a project first' : direct ? `Ask ${this.shortModel(this.who)} directly…` : `Ask ${p.name}'s team to do something…`
    this.el.innerHTML = `
      <div class="ac-history">${this.historyHtml()}</div>
      <div class="ac-box">
        <label class="ac-pick"><span>Who answers</span><select id="ac-who" title="The team does the work. One AI only replies.">${this.whoOptions()}</select></label>
        <textarea id="ac-text" rows="2" placeholder="${esc(placeholder)}" ${p ? '' : 'disabled'}>${esc(text)}</textarea>
        <div class="ac-row">
          <select id="ac-project" title="Project">${this.projects.map((x) => `<option value="${esc(x.name)}" ${x.name === this.project ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          <select id="ac-trade" title="Team" ${direct ? 'hidden' : ''}>${trades.map((t) => `<option value="${esc(t.id)}" ${t.id === tradeValue ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
          <button id="ac-send" class="ac-send" title="${direct ? 'Ask this AI (Enter)' : 'Send to the team (Enter)'}" ${p && !this.busy ? '' : 'disabled'}>➤</button>
        </div>
        ${this.msg ? `<div class="ac-note">${esc(this.msg)}</div>` : ''}
      </div>`
    const h = this.el.querySelector('.ac-history')
    if (h) h.scrollTop = h.scrollHeight
    if (focused) { const t = this.el.querySelector<HTMLTextAreaElement>('#ac-text'); t?.focus(); t?.setSelectionRange(t.value.length, t.value.length) }
  }

  private async send(): Promise<void> {
    if (this.busy) return
    const box = this.el.querySelector<HTMLTextAreaElement>('#ac-text')
    const task = box?.value.trim() ?? ''
    const p = this.p
    if (!task || !p) return
    this.remember(p.name, task)
    this.recall = -1
    this.draft = ''
    if (this.who) { await this.askOne(p.name, this.who, task, box); return }
    const trade = this.el.querySelector<HTMLSelectElement>('#ac-trade')?.value || this.trade || p.defaultTrade
    try {
      const r = await api<{ waiting: boolean }>('/api/runs', { project: p.name, trade, task, deploy: false, autoApprove: false })
      if (box) box.value = ''
      this.msg = r.waiting ? 'Queued — it starts when this project is free.' : ''
      this.render()
      this.onSent(p.name, !r.waiting)
    } catch (e) { this.msg = (e as Error).message; this.render(true) }
  }

  private async askOne(project: string, model: string, prompt: string, box: HTMLTextAreaElement | null): Promise<void> {
    const history = this.turns.filter((t) => t.project === project && t.status === 'done').slice(-4).flatMap((t) => [
      { role: 'user' as const, content: t.prompt },
      { role: 'assistant' as const, content: t.answer },
    ])
    const turn: DirectTurn = { id: `d${Date.now()}`, project, model, prompt, answer: '', status: 'answering', at: Date.now() }
    this.turns.push(turn)
    this.busy = true
    this.msg = ''
    if (box) box.value = ''
    this.render()
    try {
      const r = await api<{ text: string }>('/api/ask', { project, model, prompt, history })
      turn.answer = r.text
      turn.status = 'done'
    } catch (e) {
      turn.status = 'failed'
      turn.answer = (e as Error).message
    } finally {
      this.busy = false
      this.render(true)
    }
  }

  /** Earlier requests for this project, oldest first. The queue and this browser both contribute. */
  private history(): string[] {
    const saved = this.readSaved(this.project)
    const timed = [
      ...this.queue.filter((q) => q.project === this.project && q.kind === 'task' && (q.task ?? '').trim()).map((q) => ({ at: q.createdAt, text: q.task!.trim() })),
      ...this.turns.filter((t) => t.project === this.project && t.prompt.trim()).map((t) => ({ at: t.at, text: t.prompt.trim() })),
    ].sort((a, b) => a.at - b.at).map((row) => row.text)
    const out: string[] = []
    for (const text of [...saved, ...timed]) {
      const clean = text.trim()
      if (!clean) continue
      const at = out.indexOf(clean)
      if (at >= 0) out.splice(at, 1)
      out.push(clean)
    }
    return out.slice(-50)
  }

  private readSaved(project: string | null): string[] {
    if (!project) return []
    try {
      const raw = JSON.parse(localStorage.getItem(this.histKey(project)) ?? '[]') as unknown
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : []
    } catch { return [] }
  }

  private histKey(project: string): string { return `aiw.askHist.${project}` }

  private remember(project: string, text: string): void {
    const clean = text.trim().slice(0, 8000)
    if (!clean) return
    const list = this.readSaved(project)
    if (list[list.length - 1] !== clean) list.push(clean)
    try { localStorage.setItem(this.histKey(project), JSON.stringify(list.slice(-50))) } catch { /* a full disk still sends the request */ }
  }

  /** Up and Down walk earlier requests when the caret is on the first or last line. */
  private recallRequest(e: KeyboardEvent, box: HTMLTextAreaElement): void {
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
    if (box.selectionStart !== box.selectionEnd) return
    const hist = this.history()
    if (!hist.length) return
    const before = box.value.slice(0, box.selectionStart)
    const after = box.value.slice(box.selectionEnd)
    if (e.key === 'ArrowUp') {
      if (before.includes('\n')) return
      e.preventDefault()
      if (this.recall < 0) { this.draft = box.value; this.recall = hist.length - 1 }
      else if (this.recall > 0) this.recall--
      this.fill(box, hist[this.recall])
      return
    }
    if (this.recall < 0) return
    if (after.includes('\n') && box.selectionStart !== 0) return
    e.preventDefault()
    this.recall++
    if (this.recall >= hist.length) { this.recall = -1; this.fill(box, this.draft) }
    else this.fill(box, hist[this.recall])
  }

  private fill(box: HTMLTextAreaElement, text: string): void {
    box.value = text
    box.style.height = 'auto'
    box.style.height = `${Math.min(box.scrollHeight, 220)}px`
    const pos = text.includes('\n') && this.recall >= 0 ? 0 : text.length
    box.setSelectionRange(pos, pos)
  }
}
