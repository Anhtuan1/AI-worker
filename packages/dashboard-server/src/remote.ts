// Remote access from the owner's phone over Tailscale.
// Off by default. When on, a request that is not from this machine is let in only if it comes through the
// owner's tailnet (100.64.0.0/10, fd7a:115c:a1e0::/48, or `tailscale serve` on a *.ts.net name) AND carries a
// session cookie. A phone gets that cookie once, by typing a 6-digit code shown on this machine.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { networkInterfaces } from 'os'
import { execFile } from 'child_process'
import type { IncomingMessage } from 'http'

export const COOKIE = 'aiw_session'
const CODE_TTL = 10 * 60_000
const MAX_TRIES = 5
const MAX_SESSIONS = 20

export interface RemoteSession { id: string; hash: string; name: string; createdAt: number; lastSeen: number; address?: string }
interface RemoteFile { enabled: boolean; sessions: RemoteSession[] }
export interface TailscaleInfo { found: boolean; addresses: string[]; dnsName?: string; serve?: boolean }

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const plain = (a?: string) => (a ?? '').replace(/^::ffff:/, '')

/** An address inside the Tailscale ranges */
export function isTailnet(addr?: string): boolean {
  const a = plain(addr)
  const m = /^100\.(\d+)\.\d+\.\d+$/.exec(a)
  if (m) return +m[1] >= 64 && +m[1] <= 127
  return a.toLowerCase().startsWith('fd7a:115c:a1e0:')
}

const isLoop = (a?: string) => { const p = plain(a); return p === '::1' || p.startsWith('127.') }
const hostOf = (req: IncomingMessage) => (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '')

/** Came through the tailnet: straight from a tailnet address, or proxied by `tailscale serve` (loopback + *.ts.net host) */
export function viaTailnet(req: IncomingMessage): boolean {
  const addr = req.socket.remoteAddress
  if (isTailnet(addr)) return true
  return isLoop(addr) && hostOf(req).endsWith('.ts.net')
}

export function readCookie(req: IncomingMessage, name = COOKIE): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return undefined
}

export class RemoteAccess {
  private data: RemoteFile
  private code: { value: string; expires: number; tries: number } | null = null
  private seenSaved = 0

  constructor(private file: string) {
    this.data = { enabled: false, sessions: [] }
    try { if (existsSync(file)) this.data = { ...this.data, ...JSON.parse(readFileSync(file, 'utf8')) } } catch { /* start fresh */ }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.data, null, 2), { mode: 0o600 })
  }

  get enabled(): boolean { return this.data.enabled }

  setEnabled(on: boolean): void {
    this.data.enabled = on
    if (!on) this.code = null
    this.save()
  }

  /** A new one-time login code, valid 10 minutes */
  newCode(): { code: string; expires: number } {
    if (!this.data.enabled) throw new Error('Turn on remote access first')
    this.code = { value: String(randomInt(0, 1_000_000)).padStart(6, '0'), expires: Date.now() + CODE_TTL, tries: 0 }
    return { code: this.code.value, expires: this.code.expires }
  }

  codeStatus(): { code: string; expires: number } | null {
    return this.code && this.code.expires > Date.now() ? { code: this.code.value, expires: this.code.expires } : null
  }

  /** Trade a correct code for a session token. Five wrong tries burn the code. */
  login(code: string, name: string, address?: string): string {
    if (!this.data.enabled) throw new Error('Remote access is off')
    const c = this.code
    if (!c || c.expires < Date.now()) throw new Error('No valid code: get a new one on the computer (Settings → Remote access)')
    const a = Buffer.from(String(code).trim()), b = Buffer.from(c.value)
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      if (++c.tries >= MAX_TRIES) this.code = null
      throw new Error(this.code ? `Wrong code (${MAX_TRIES - c.tries} tries left)` : 'Too many wrong tries: get a new code on the computer')
    }
    this.code = null
    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    this.data.sessions.push({ id: randomBytes(6).toString('hex'), hash: sha(token), name: name.slice(0, 80) || 'Device', createdAt: now, lastSeen: now, address: plain(address) })
    this.data.sessions = this.data.sessions.slice(-MAX_SESSIONS)
    this.save()
    return token
  }

  /** The session a request carries, if remote access is on */
  session(req: IncomingMessage): RemoteSession | undefined {
    if (!this.data.enabled) return undefined
    const token = readCookie(req)
    if (!token) return undefined
    const h = Buffer.from(sha(token))
    const s = this.data.sessions.find((x) => { const y = Buffer.from(x.hash); return y.length === h.length && timingSafeEqual(y, h) })
    if (s) {
      s.lastSeen = Date.now()
      s.address = plain(req.socket.remoteAddress)
      if (Date.now() - this.seenSaved > 60_000) { this.seenSaved = Date.now(); this.save() }
    }
    return s
  }

  /** Remote request the owner signed in for: through the tailnet, with a session, and not a page of another site */
  authorized(req: IncomingMessage): boolean {
    if (!viaTailnet(req) || !this.session(req)) return false
    const origin = req.headers.origin
    if (!origin) return true
    try { return new URL(origin).host.toLowerCase() === (req.headers.host ?? '').toLowerCase() } catch { return false }
  }

  sessions(): Array<Omit<RemoteSession, 'hash'>> {
    return this.data.sessions.map(({ hash: _h, ...s }) => s).sort((a, b) => b.lastSeen - a.lastSeen)
  }

  remove(id: string): void {
    this.data.sessions = this.data.sessions.filter((s) => s.id !== id)
    this.save()
  }

  logout(req: IncomingMessage): void {
    const s = this.session(req)
    if (s) this.remove(s.id)
  }
}

/** This machine's Tailscale addresses and name (from the network interfaces and, if installed, the tailscale CLI). */
export function tailscaleInfo(): Promise<TailscaleInfo> {
  const addresses = Object.values(networkInterfaces()).flat().filter((x) => x && isTailnet(x.address)).map((x) => x!.address)
  return new Promise((resolve) => {
    execFile('tailscale', ['status', '--json'], { timeout: 4000, windowsHide: true }, (err, out) => {
      if (err) { resolve({ found: addresses.length > 0, addresses }); return }
      try {
        const j = JSON.parse(out) as { Self?: { DNSName?: string; TailscaleIPs?: string[] } }
        const ips = j.Self?.TailscaleIPs ?? []
        resolve({ found: true, addresses: [...new Set([...addresses, ...ips])].filter((a) => !a.includes(':')), dnsName: j.Self?.DNSName?.replace(/\.$/, '') })
      } catch { resolve({ found: addresses.length > 0, addresses }) }
    })
  })
}

/** The phone's login page: no app code, works on any mobile browser. */
export const LOGIN_PAGE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0a0a14"><title>AI-Worker · Sign in</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a14;color:#e6e9f5;font:16px system-ui,sans-serif}
form{width:min(340px,90vw);display:flex;flex-direction:column;gap:14px;padding:26px;border:1px solid #2c3566;border-radius:14px;background:#11142a}
h1{font-size:20px;margin:0}p{margin:0;color:#8089a8;font-size:14px;line-height:1.5}
input{font:600 28px/1 ui-monospace,monospace;letter-spacing:10px;text-align:center;padding:12px;border-radius:10px;border:1px solid #2c3566;background:#0a0a14;color:#fff}
button{font:600 16px system-ui;padding:13px;border:0;border-radius:10px;background:#18a86c;color:#fff}#e{color:#ff8a8a;min-height:1em}</style></head>
<body><form id="f"><h1>⚡ AI-Worker</h1><p>Enter the 6-digit code shown on your computer in <b>Settings → Remote access</b>.</p>
<input id="c" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autofocus>
<button>Sign in</button><p id="e"></p></form>
<script>document.getElementById('f').onsubmit=async(ev)=>{ev.preventDefault();const e=document.getElementById('e');e.textContent=''
const ua=navigator.userAgent,m=ua.match(/Android[^;]*;\\s*([^;)]+)/)
const name=/iPhone/.test(ua)?'iPhone':/iPad/.test(ua)?'iPad':m?'Android · '+m[1].replace(/\\s*Build.*$/,''):/Android/.test(ua)?'Android':/Macintosh/.test(ua)?'Mac':/Windows/.test(ua)?'Windows PC':'Browser'
const r=await fetch('/remote/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:document.getElementById('c').value,name})})
const j=await r.json().catch(()=>({}));if(r.ok)location.replace('/');else e.textContent=j.error||'Sign-in failed'}</script></body></html>`
