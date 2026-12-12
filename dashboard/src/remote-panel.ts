// Settings → Remote access: use AI-Worker from the phone over Tailscale.
// On the computer: switch, the phone's address, a one-time login code, signed-in devices.
// On a signed-in phone: which device this is, and sign out.
import { api, esc } from './api.js'

interface RemoteState {
  enabled: boolean; port: number
  tailscale: { found: boolean; addresses: string[]; dnsName?: string }
  code: { code: string; expires: number } | null
  sessions: Array<{ id: string; name: string; createdAt: number; lastSeen: number; address?: string }>
}

const when = (t: number) => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export class RemotePanel {
  private s: RemoteState | null = null
  private me: { remote: boolean; device?: string } = { remote: false }
  private timer = 0
  private msg = ''

  constructor(private el: HTMLElement) {
    el.addEventListener('click', (e) => void this.click(e.target as HTMLElement))
    el.addEventListener('change', (e) => void this.change(e.target as HTMLElement))
  }

  async load(): Promise<void> {
    this.me = await api<{ remote: boolean; device?: string }>('/api/whoami').catch(() => ({ remote: false }))
    if (!this.me.remote) this.s = await api<RemoteState>('/api/remote').catch(() => null)
    this.render()
  }

  private render(): void {
    clearInterval(this.timer)
    if (this.me.remote) {
      this.el.innerHTML = `<section class="pj-card on">
        <h3>📱 Remote access</h3>
        <p class="wb-note">You are using AI-Worker from <b>${esc(this.me.device ?? 'this device')}</b> over Tailscale. Remote access, start with Windows and signed-in devices are managed on the computer.</p>
        <div class="wb-actions"><button class="wb-btn sm" data-rm-logout>Sign out this device</button></div></section>`
      return
    }
    const s = this.s
    if (!s) { this.el.innerHTML = ''; return }
    const ts = s.tailscale
    const urls = [...(ts.dnsName ? [`https://${ts.dnsName}`] : []), ...ts.addresses.map((a) => `http://${a}:${s.port}`)]
    const left = s.code ? Math.max(0, Math.round((s.code.expires - Date.now()) / 1000)) : 0
    this.el.innerHTML = `<section class="pj-card ${s.enabled ? 'on' : ''}">
      <div class="ap-top"><label class="switch"><input type="checkbox" id="rm-on" ${s.enabled ? 'checked' : ''}><span></span></label>
        <div><h3>📱 Remote access (Tailscale)</h3>
        <div class="wb-note">Give work, approve, watch runs and read results from your phone, wherever you are. Only devices on <b>your</b> Tailscale network can reach AI-Worker, and each must sign in with a one-time code from this computer. Nothing is opened to the Internet.</div></div></div>
      ${!ts.found ? `<div class="rm-steps"><b>Tailscale is not running on this computer.</b><ol>
          <li>Install Tailscale on this computer and on your phone (free): <code>tailscale.com/download</code></li>
          <li>Sign in with the same account on both.</li>
          <li>Come back here and turn on Remote access.</li></ol></div>` : `
      <div class="rm-addr"><span class="wb-badge ok">✓ Tailscale connected</span>
        ${urls.length ? `<div>On the phone (with Tailscale on), open:${urls.map((u) => `<div class="rm-url"><code>${esc(u)}</code> <button class="wb-btn sm" data-rm-copy="${esc(u)}">Copy</button></div>`).join('')}</div>` : ''}</div>`}
      ${s.enabled ? `
      <div class="rm-code">${s.code && left > 0
        ? `<div class="rm-digits">${esc(s.code.code)}</div><div class="wb-note">Type this code on the phone. Valid for <b id="rm-left">${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b>, works once.</div>`
        : `<button class="wb-btn primary" data-rm-code>🔑 Get a login code for the phone</button>`}</div>
      <div class="rm-devices"><b>Signed-in devices</b>${s.sessions.length ? s.sessions.map((d) => `
        <div class="pv-row"><span>📱</span><div class="q-main"><b>${esc(d.name)}</b><div class="wb-note">Signed in ${when(d.createdAt)} · last used ${when(d.lastSeen)}${d.address ? ` · ${esc(d.address)}` : ''}</div></div>
          <button class="wb-btn sm" data-rm-remove="${esc(d.id)}">Sign out</button></div>`).join('') : '<div class="wb-note">None yet.</div>'}</div>
      ${ts.found && !ts.dnsName ? '' : ''}
      <details><summary class="wb-note">Phone notifications and the https address</summary>
        <p class="wb-note">Phones only allow notifications and "Add to Home Screen" as an app on https. Run once on this computer: <code>tailscale serve --bg ${s.port}</code>, then open <code>https://${esc(ts.dnsName ?? '<computer>.<tailnet>.ts.net')}</code> on the phone. It stays inside your tailnet.</p></details>` : ''}
      ${this.msg ? `<div class="wb-note">${esc(this.msg)}</div>` : ''}
    </section>`
    if (s.code && left > 0) this.timer = window.setInterval(() => {
      const l = Math.max(0, Math.round((s.code!.expires - Date.now()) / 1000))
      const b = this.el.querySelector('#rm-left')
      if (!b || l === 0) { void this.load(); return }
      b.textContent = `${Math.floor(l / 60)}:${String(l % 60).padStart(2, '0')}`
    }, 1000)
  }

  private async change(t: HTMLElement): Promise<void> {
    if (t.id !== 'rm-on') return
    const on = (t as HTMLInputElement).checked
    if (on && !confirm('Let your devices on Tailscale use AI-Worker after signing in with a code?')) { (t as HTMLInputElement).checked = false; return }
    await api('/api/remote', { enabled: on })
    this.msg = ''
    await this.load()
  }

  private async click(t: HTMLElement): Promise<void> {
    try {
      if (t.closest('[data-rm-code]')) { await api('/api/remote/code', {}); await this.load(); return }
      const id = t.closest<HTMLElement>('[data-rm-remove]')?.dataset.rmRemove
      if (id) { await api(`/api/remote/sessions/${encodeURIComponent(id)}/remove`, {}); await this.load(); return }
      const u = t.closest<HTMLElement>('[data-rm-copy]')?.dataset.rmCopy
      if (u) { await navigator.clipboard?.writeText(u).catch(() => {}); this.msg = `Copied ${u}`; this.render(); return }
      if (t.closest('[data-rm-logout]')) { await fetch('/remote/logout', { method: 'POST' }); location.replace('/'); return }
    } catch (e) { this.msg = (e as Error).message; this.render() }
  }
}
