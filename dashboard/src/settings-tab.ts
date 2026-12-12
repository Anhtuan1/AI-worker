// "Settings" tab: parallel limit, master always-on switch, AI providers with a test button, notifications.
import { api, esc, type Settings, type AuditEntry, type Autostart } from './api.js'
import { RemotePanel } from './remote-panel.js'

export class SettingsTab {
  private s: Settings | null = null
  private auto: Autostart | null = null
  private log: AuditEntry[] = []
  private logProject = ''
  private remoteBox = document.createElement('div')
  private remote = new RemotePanel(Object.assign(this.remoteBox, { id: 'st-remote' }))
  private isRemote = false

  constructor(private el: HTMLElement, private onChanged: (s: Settings) => void) {
    el.addEventListener('click', (e) => void this.click(e.target as HTMLElement))
    el.addEventListener('change', (e) => void this.change(e.target as HTMLElement))
  }

  async load(): Promise<void> {
    try {
      let me: { remote: boolean }
      ;[this.s, this.auto, this.log, me] = await Promise.all([
        api<Settings>('/api/settings'),
        api<Autostart>('/api/settings/autostart').catch(() => null),
        this.fetchLog(),
        api<{ remote: boolean }>('/api/whoami').catch(() => ({ remote: false })),
      ])
      this.isRemote = me.remote
      this.render()
      void this.remote.load()
    } catch (e) { this.el.innerHTML = `<div class="wb-empty">${esc((e as Error).message)}</div>` }
  }

  private render(): void {
    const s = this.s!
    const notif = 'Notification' in window ? Notification.permission : 'unsupported'
    this.el.innerHTML = `<div class="wb-form">
      <h2>Settings</h2>
      <div id="st-remote"></div>
      <section class="pj-card">
        <h3>Parallel work</h3>
        <p class="wb-note">Each project runs one task at a time (so agents don't overwrite each other). Several projects can run at once, up to:</p>
        <label class="inline">Tasks at once <input type="number" id="st-par" min="1" max="8" value="${s.maxParallel}"></label>
      </section>
      <section class="pj-card">
        <div class="ap-top"><label class="switch"><input type="checkbox" id="st-auto" ${s.autopilot ? 'checked' : ''}><span></span></label>
        <div><h3>Master switch "Always-on"</h3><div class="wb-note">Turning this off stops the PO proposing and building in every project (a running task still finishes). Switch each project on or off in its Project settings.</div></div></div>
      </section>
      ${this.auto?.supported && !this.isRemote ? `<section class="pj-card">
        <div class="ap-top"><label class="switch"><input type="checkbox" id="st-boot" ${this.auto.enabled ? 'checked' : ''}><span></span></label>
        <div><h3>Start with Windows</h3><div class="wb-note">"Always-on" only runs while the dashboard runs. Turn on to start the dashboard in the background (port ${this.auto.port}) every time you sign in to Windows, with no window to open.${this.auto.enabled && this.auto.log ? `<br>Server log: <code>${esc(this.auto.log)}</code>` : ''}</div></div></div>
      </section>` : ''}
      <section class="pj-card">
        <h3>Notifications</h3>
        <p class="wb-note">Notify when a task finishes, fails or waits for your approval, even when you are in another tab.</p>
        ${notif === 'granted' ? '<span class="wb-badge ok">On</span>' : notif === 'denied' ? '<span class="wb-badge bad">Blocked by the browser; allow it in the site settings</span>' : notif === 'unsupported' ? '<span class="wb-note">Not supported by this browser</span>' : '<button class="wb-btn sm primary" data-notif>🔔 Turn on notifications</button>'}
      </section>
      <section class="pj-card">
        <h3>AI providers</h3>
        <p class="wb-note">Choose the AI per project or per agent in the project. API keys go in the file <code>.env</code> of AI-Worker.</p>
        <div class="pv-list">${s.providers.map((p) => `
          <div class="pv-row">
            <span class="wb-badge ${p.available ? 'ok' : 'warn'}">${p.available ? '✓ Available' : 'Not installed'}</span>
            <div class="q-main"><b>${esc(p.label)}</b><div class="wb-note">${esc(p.cost)}${p.vision ? '' : ' · no images'}${p.available ? '' : ` · needs ${esc(p.needs.join(', '))}`}<br>${p.models.map((m) => `<code>${esc(m)}</code>`).join(' ')}</div></div>
            ${p.available ? `<button class="wb-btn sm" data-check="${esc(p.models[0])}">Test AI</button>` : ''}
          </div>`).join('')}</div>
        <div class="wb-note" id="st-check"></div>
      </section>
      <section class="pj-card">
        <div class="au-head"><h3>Audit log</h3>
          <select id="st-logp"><option value="">All projects</option>${[...new Set(this.log.map((e) => e.project).filter(Boolean))].map((p) => `<option ${p === this.logProject ? 'selected' : ''}>${esc(p!)}</option>`).join('')}</select></div>
        <p class="wb-note">Every change made in the dashboard, work "Always-on" did by itself, and every deploy.</p>
        <div class="au-list">${this.log.slice(0, 100).map((e) => `
          <div class="au-row ${e.ok ? '' : 'bad'}">
            <span class="au-time">${new Date(e.at).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
            <span class="au-by">${e.by === 'autopilot' ? '∞' : e.by === 'queue' ? '⬆' : '👤'}</span>
            <div class="q-main"><b>${esc(e.action)}</b>${e.ok ? '' : ' <span class="wb-badge bad">failed</span>'}${e.project ? ` · ${esc(e.project)}` : ''}${e.detail ? `<div class="wb-note">${esc(e.detail)}</div>` : ''}</div>
          </div>`).join('') || '<div class="wb-note">No changes yet.</div>'}</div>
      </section>
    </div>`
    this.el.querySelector('#st-remote')?.replaceWith(this.remoteBox)
  }

  private async click(t: HTMLElement): Promise<void> {
    if (t.closest('[data-notif]')) { await Notification.requestPermission(); this.render(); return }
    const m = t.closest<HTMLElement>('[data-check]')?.dataset.check
    if (m) {
      const box = this.el.querySelector('#st-check')!
      box.textContent = `Asking ${m}…`
      try {
        const r = await api<{ ok: boolean; ms: number; message: string }>('/api/settings/check-ai', { model: m })
        box.innerHTML = r.ok ? `<span class="wb-badge ok">✓ ${esc(m)} answered in ${r.ms} ms</span>` : `<span class="wb-badge bad">✗ ${esc(m)}: ${esc(r.message)}</span>`
      } catch (e) { box.textContent = (e as Error).message }
    }
  }

  private fetchLog(): Promise<AuditEntry[]> {
    return api<AuditEntry[]>(`/api/audit?limit=200${this.logProject ? `&project=${encodeURIComponent(this.logProject)}` : ''}`).catch(() => [])
  }

  private async change(t: HTMLElement): Promise<void> {
    try {
      if (t.id === 'st-logp') { this.logProject = (t as HTMLSelectElement).value; this.log = await this.fetchLog(); this.render(); return }
      if (t.id === 'st-boot') {
        const on = (t as HTMLInputElement).checked
        if (on && !confirm('Start AI-Worker in the background every time you sign in to Windows?')) { (t as HTMLInputElement).checked = false; return }
        this.auto = await api<Autostart>('/api/settings/autostart', { enabled: on })
        this.log = await this.fetchLog()
        this.render()
        return
      }
      if (t.id === 'st-par') this.s = { ...this.s!, ...(await api<Settings>('/api/settings', { maxParallel: +(t as HTMLInputElement).value })) }
      if (t.id === 'st-auto') this.s = { ...this.s!, ...(await api<Settings>('/api/settings', { autopilot: (t as HTMLInputElement).checked })) }
      this.onChanged(this.s!)
    } catch (e) { alert((e as Error).message); await this.load() }
  }
}
