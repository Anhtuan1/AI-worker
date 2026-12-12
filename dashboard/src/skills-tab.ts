// "Skill" tab: the skill library. Built-in skills can be read and copied; the owner's own can be edited.
import { api, esc, type Skill } from './api.js'
import { markdown } from './markdown.js'

export class SkillsTab {
  private skills: Skill[] = []
  private sel: string | null = null
  private editing = false
  private filter = ''

  constructor(private el: HTMLElement) {
    el.addEventListener('click', (e) => void this.click(e.target as HTMLElement))
    el.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (t.id === 'sk-filter') { this.filter = t.value.toLowerCase(); this.renderList() } })
  }

  async load(): Promise<void> {
    try { this.skills = await api<Skill[]>('/api/skills'); if (!this.sel && this.skills[0]) this.sel = this.skills[0].id; this.render() }
    catch (e) { this.el.innerHTML = `<div class="wb-empty">${esc((e as Error).message)}</div>` }
  }

  private get s(): Skill | undefined { return this.skills.find((x) => x.id === this.sel) }

  private render(): void {
    this.el.innerHTML = `<div class="pj-list"><input id="sk-filter" class="sk-filter" placeholder="Search skills…" value="${esc(this.filter)}"><div id="sk-items"></div>
      <button class="wb-btn pj-add" data-new>＋ New skill</button></div><div class="pj-detail" id="sk-detail"></div>`
    this.renderList()
    this.renderDetail()
  }

  private renderList(): void {
    const box = this.el.querySelector('#sk-items')!
    const list = this.skills.filter((s) => !this.filter || `${s.name} ${s.description} ${s.tags.join(' ')}`.toLowerCase().includes(this.filter))
    box.innerHTML = list.map((s) => `<button class="pj-item ${s.id === this.sel ? 'active' : ''}" data-sel="${esc(s.id)}">
      <span class="pj-name">${esc(s.name)}</span><span class="pj-sub">${s.scope === 'built-in' ? 'Built-in' : s.scope === 'user' ? 'Yours' : 'Project\'s'} · ${esc(s.tags.join(', '))}</span></button>`).join('') || '<div class="wb-note">No skills</div>'
  }

  private renderDetail(): void {
    const box = this.el.querySelector('#sk-detail')!
    const s = this.s
    if (this.editing) {
      box.innerHTML = `<div class="wb-form sk-form">
        <h2>${s ? 'Edit skill' : 'New skill'}</h2>
        <p class="wb-note">A skill is written-down know-how or procedure. Attach skills to an agent from the project's Team tab → ✎ Edit. The content is added to the agent's instructions on every run.</p>
        <div class="wb-two"><label>Name<input id="sk-name" value="${esc(s?.name ?? '')}" placeholder="e.g. SEO-ready articles"></label>
          <label>Id (lowercase, dashes)<input id="sk-id" value="${esc(s?.id ?? '')}" ${s?.scope === 'user' ? 'readonly' : ''} placeholder="viet-bai-seo"></label></div>
        <label>Short description<input id="sk-desc" value="${esc(s?.description ?? '')}"></label>
        <label>Tags (comma-separated)<input id="sk-tags" value="${esc(s?.tags.join(', ') ?? '')}"></label>
        <label>Content (markdown)<textarea id="sk-body" rows="16" class="mono" placeholder="- Step 1…&#10;- Always check…">${esc(s?.body ?? '')}</textarea></label>
        <div class="wb-actions"><button class="wb-btn primary" data-save>Save skill</button><button class="wb-btn" data-cancel>Cancel</button><span class="wb-note" id="sk-msg"></span></div></div>`
      return
    }
    if (!s) { box.innerHTML = '<div class="wb-empty">Pick or create a skill.</div>'; return }
    box.innerHTML = `<div class="pj-head"><div><h2>${esc(s.name)}</h2><div class="wb-note">${esc(s.description)} · <code>${esc(s.id)}</code> · ${s.scope === 'built-in' ? 'Built-in skill' : 'Your skill'}</div></div>
      <div class="wb-actions">${s.scope === 'built-in' ? '<button class="wb-btn sm" data-copy>⧉ Copy to edit</button>' : '<button class="wb-btn sm primary" data-edit>✎ Edit</button><button class="wb-btn sm" data-del>🗑 Delete</button>'}</div></div>
      <section class="pj-card"><div class="md">${markdown(s.body)}</div></section>`
  }

  private async click(t: HTMLElement): Promise<void> {
    const sel = t.closest<HTMLElement>('[data-sel]')?.dataset.sel
    if (sel) { this.sel = sel; this.editing = false; this.renderList(); this.renderDetail(); return }
    if (t.closest('[data-new]')) { this.sel = null; this.editing = true; this.renderList(); this.renderDetail(); return }
    if (t.closest('[data-edit]')) { this.editing = true; this.renderDetail(); return }
    if (t.closest('[data-copy]')) {
      const s = this.s!
      this.editing = true; this.renderDetail()
      this.q<HTMLInputElement>('#sk-id').value = `${s.id}-mine`
      this.q<HTMLInputElement>('#sk-name').value = `${s.name} (mine)`
      return
    }
    if (t.closest('[data-cancel]')) { this.editing = false; this.renderDetail(); return }
    try {
      if (t.closest('[data-del]')) {
        if (!confirm(`Delete skill "${this.s!.name}"? Agents using it will no longer get this skill.`)) return
        await api(`/api/skills/${encodeURIComponent(this.sel!)}/remove`, {}); this.sel = null; await this.load(); return
      }
      if (t.closest('[data-save]')) {
        const v = (id: string) => this.q<HTMLInputElement>(id).value
        const id = v('#sk-id').trim() || v('#sk-name').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
        const s = await api<Skill>('/api/skills', { id, name: v('#sk-name'), description: v('#sk-desc'), tags: v('#sk-tags').split(',').map((x) => x.trim()).filter(Boolean), body: v('#sk-body') })
        this.sel = s.id; this.editing = false; await this.load()
      }
    } catch (e) { const m = this.el.querySelector('#sk-msg'); if (m) m.textContent = (e as Error).message; else alert((e as Error).message) }
  }

  private q<T extends HTMLElement>(s: string): T { return this.el.querySelector(s) as T }
}
