// Project → "Rules": business rules every agent is told (on/off, per workflow), and step limits.
import { api, esc, type ControlProject, type Lesson, type Rules } from './api.js'

const enc = encodeURIComponent
const TEMPLATES = [
  'Never put passwords, API keys or customer data (names, phone numbers, emails) in code, logs or reports',
  'Don\'t change published URLs; if you must, add a 301 redirect',
  'Change only what the task asks for, and keep the existing code style',
  'Every change needs evidence it was tried (check command, test) in the report',
  'Write user-facing text in the site\'s own language, natural and correctly spelled',
  'Don\'t add libraries or paid services without asking the project owner',
]

export class RulesPanel {
  private r: Rules | null = null
  private lessons: Lesson[] = []

  constructor(private el: HTMLElement, private p: ControlProject) {
    el.addEventListener('click', (e) => void this.click(e.target as HTMLElement))
    void this.load()
  }

  private get url() { return `/api/projects/${enc(this.p.name)}/rules` }

  async load(): Promise<void> {
    try {
      ;[this.r, this.lessons] = await Promise.all([api<Rules>(this.url), api<Lesson[]>(`/api/projects/${enc(this.p.name)}/lessons`).catch(() => [])])
      this.render()
    } catch (e) { this.el.innerHTML = `<div class="wb-note">${esc((e as Error).message)}</div>` }
  }

  private render(): void {
    const r = this.r!
    const trades = this.p.trades
    const row = (x: Rules['business'][number], i: number) => `
      <div class="rl-row ${x.enabled ? '' : 'off'}" data-i="${i}">
        <label class="switch sm"><input type="checkbox" class="r-on" ${x.enabled ? 'checked' : ''}><span></span></label>
        <input class="r-text" value="${esc(x.description)}">
        <select class="r-trade"><option value="">All workflows</option>${trades.map((t) => `<option value="${esc(t.id)}" ${x.trade === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
        <button class="wb-btn sm icon" data-del="${i}" title="Delete rule">✕</button>
      </div>`
    this.el.innerHTML = `
      <section class="pj-card">
        <h3>Rules for agents</h3>
        <p class="wb-note">Every agent gets the enabled rules on every run and in chat. Reviewers reject work that breaks a rule. A workflow's built-in rules show here too; switch one off and agents no longer get it.</p>
        <div class="rl-list">${r.business.map(row).join('') || '<div class="wb-note">No rules yet.</div>'}</div>
        <div class="wb-actions"><button class="wb-btn sm" data-add-rule>＋ Add rule</button>
          <select id="rl-tpl"><option value="">＋ Add from template…</option>${TEMPLATES.map((t, i) => `<option value="${i}">${esc(t)}</option>`).join('')}</select></div>
      </section>
      <section class="pj-card">
        <h3>🎓 Lessons from reviews</h3>
        <p class="wb-note">Each time a reviewer rejects work, the problems it points out are recorded here and reminded to the agent that made them in later runs, so they don't happen again. Turn a lasting lesson into a rule; delete a wrong one.</p>
        <div class="ls-list">${this.lessons.map((l) => `
          <div class="ls-row">
            <div class="q-main"><div>${esc(l.text)}</div><div class="wb-note">${esc(this.tradeName(l.trade))} · for ${esc(l.agent)} · do ${esc(l.reviewer)} found${l.hits > 1 ? ` · <b>repeated ${l.hits} times</b>` : ''} · ${new Date(l.at).toLocaleDateString('en-GB')}</div></div>
            <button class="wb-btn sm" data-promote="${esc(l.id)}" title="Add as a rule for every agent of this workflow">→ Make it a rule</button>
            <button class="wb-btn sm icon" data-forget="${esc(l.id)}" title="Delete lesson">✕</button>
          </div>`).join('') || '<div class="wb-note">None yet. Lessons appear after the first reviewer rejection.</div>'}</div>
      </section>
      <section class="pj-card">
        <h3>Per-step limits</h3>
        <div class="wb-two">
          <label>Max time per agent (seconds)<input type="number" id="rl-time" min="30" max="7200" value="${r.timeoutSec}"></label>
          <label>Retries when the AI fails<input type="number" id="rl-retry" min="1" max="5" value="${r.retries}"></label>
        </div>
      </section>
      <div class="wb-actions"><button class="wb-btn primary" data-save-rules>Save rules</button><span class="wb-note" id="rl-msg"></span></div>`
    this.el.querySelector('#rl-tpl')?.addEventListener('change', (e) => {
      const i = (e.target as HTMLSelectElement).value
      if (i === '') return
      this.collect(); this.r!.business.push({ id: '', description: TEMPLATES[+i], trade: null, enabled: true }); this.render()
    })
  }

  private tradeName(id: string): string { return this.p.trades.find((t) => t.id === id)?.name ?? id }

  /** Read the inputs back into the model (so add/delete keep what was typed). */
  private collect(): void {
    this.el.querySelectorAll<HTMLElement>('.rl-row').forEach((row) => {
      const x = this.r!.business[+row.dataset.i!]
      x.description = row.querySelector<HTMLInputElement>('.r-text')!.value
      x.enabled = row.querySelector<HTMLInputElement>('.r-on')!.checked
      x.trade = row.querySelector<HTMLSelectElement>('.r-trade')!.value || null
    })
  }

  private async click(t: HTMLElement): Promise<void> {
    if (t.closest('[data-add-rule]')) { this.collect(); this.r!.business.push({ id: '', description: '', trade: null, enabled: true }); this.render(); this.el.querySelector<HTMLInputElement>('.rl-row:last-child .r-text')?.focus(); return }
    const del = t.closest<HTMLElement>('[data-del]')?.dataset.del
    if (del !== undefined) { this.collect(); this.r!.business.splice(+del, 1); this.render(); return }
    const pr = t.closest<HTMLElement>('[data-promote]')?.dataset.promote
    if (pr) {
      try {
        this.collect()
        const r = await api<{ lessons: Lesson[]; rules: Rules }>(`/api/projects/${enc(this.p.name)}/lessons/${enc(pr)}/promote`, {})
        // Keep what was typed but not saved yet; add the new rule
        const added = r.rules.business.filter((x) => !this.r!.business.some((y) => y.id === x.id))
        this.r!.business.push(...added)
        this.lessons = r.lessons
        this.render()
        this.el.querySelector('#rl-msg')!.textContent = 'Added as a rule.'
      } catch (e) { alert((e as Error).message) }
      return
    }
    const fo = t.closest<HTMLElement>('[data-forget]')?.dataset.forget
    if (fo) {
      try { this.collect(); this.lessons = await api<Lesson[]>(`/api/projects/${enc(this.p.name)}/lessons/${enc(fo)}/remove`, {}); this.render() } catch (e) { alert((e as Error).message) }
      return
    }
    if (t.closest('.r-on')) { t.closest('.rl-row')?.classList.toggle('off', !(t as HTMLInputElement).checked); return }
    if (t.closest('[data-save-rules]')) {
      this.collect()
      try {
        this.r = await api<Rules>(this.url, { business: this.r!.business, timeoutSec: +this.el.querySelector<HTMLInputElement>('#rl-time')!.value, retries: +this.el.querySelector<HTMLInputElement>('#rl-retry')!.value })
        this.render()
        this.el.querySelector('#rl-msg')!.textContent = 'Saved. Applies from the next run.'
      } catch (e) { alert((e as Error).message) }
    }
  }
}
