import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { request } from 'http'
import type { AddressInfo } from 'net'
import { EventEmitter } from 'events'
import { NotificationStore, ApprovalStore } from '@ai-worker/mcp-server'
import { createDashboardServer, type DashboardServer } from './server.js'
import { isTailnet } from './remote.js'

/** A phone reaching the server through `tailscale serve`: loopback socket, *.ts.net host */
const PHONE = 'pc.tail1234.ts.net'

describe('remote access (Tailscale)', () => {
  let dir: string
  let server: DashboardServer
  let port: number

  const call = (path: string, opts: { method?: string; host?: string; cookie?: string; origin?: string; body?: object } = {}) =>
    new Promise<{ status: number; body: string; cookie?: string }>((done, fail) => {
      const data = opts.body ? JSON.stringify(opts.body) : undefined
      const req = request({ host: '127.0.0.1', port, path, method: opts.method ?? (data ? 'POST' : 'GET'), headers: {
        host: opts.host ?? `localhost:${port}`, ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.origin ? { origin: opts.origin } : {}),
        ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}),
      } }, (res) => {
        let body = ''
        res.on('data', (c) => (body += c))
        res.on('end', () => done({ status: res.statusCode!, body, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] }))
      })
      req.on('error', fail)
      req.end(data)
    })

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ai-worker-remote-'))
    const engine = Object.assign(new EventEmitter(), { getState: () => null, isBusy: () => false, pause() {}, resume() {}, stop() {} })
    server = createDashboardServer(engine as any, 0, undefined, {
      notifications: new NotificationStore(join(dir, 'n.db')), approvals: new ApprovalStore(join(dir, 'a.db')),
      queueFile: join(dir, 'queue.json'), settingsFile: join(dir, 'settings.json'),
      control: { projects: () => [], start: async () => ({ outputDir: dir }) },
    })
    await new Promise((r) => server.httpServer.once('listening', r))
    port = (server.httpServer.address() as AddressInfo).port
  })
  afterEach(() => { server.close(); rmSync(dir, { recursive: true, force: true }) })

  it('knows the Tailscale address ranges', () => {
    expect(isTailnet('100.101.5.9')).toBe(true)
    expect(isTailnet('::ffff:100.64.0.1')).toBe(true)
    expect(isTailnet('fd7a:115c:a1e0::1')).toBe(true)
    expect(isTailnet('100.128.0.1')).toBe(false)
    expect(isTailnet('192.168.1.5')).toBe(false)
  })

  it('is closed by default, also to API routes that used to be open', async () => {
    expect((await call('/', { host: PHONE })).status).toBe(403)
    expect((await call('/api/questions', { host: PHONE })).status).toBe(403)
    expect((await call('/api/answer', { host: PHONE, body: { id: 'x', answer: 'y' } })).status).toBe(403)
    expect((await call('/remote/login', { host: PHONE, body: { code: '000000' } })).status).toBe(403)
    expect((await call('/api/control')).status).toBe(200) // this computer
  })

  it('lets a phone in only after it signs in with the one-time code', async () => {
    expect((await call('/api/remote', { body: { enabled: true } })).status).toBe(200)
    // Not signed in: pages get the login form, the API says 401
    const page = await call('/', { host: PHONE })
    expect(page.status).toBe(200)
    expect(page.body).toContain('6-digit code')
    expect((await call('/api/control', { host: PHONE })).status).toBe(401)
    // No code yet, then a wrong code
    expect((await call('/remote/login', { host: PHONE, body: { code: '123456' } })).status).toBe(401)
    const { code } = JSON.parse((await call('/api/remote/code', { body: {} })).body)
    const wrong = code === '000000' ? '000001' : '000000'
    expect(JSON.parse((await call('/remote/login', { host: PHONE, body: { code: wrong } })).body).error).toMatch(/4 tries left/)
    const ok = await call('/remote/login', { host: PHONE, body: { code, name: 'iPhone' } })
    expect(ok.status).toBe(200)
    expect(ok.cookie).toMatch(/^aiw_session=/)
    // The code works once
    expect((await call('/remote/login', { host: PHONE, body: { code } })).status).toBe(401)
    // Signed in: the API works, from the phone's own page
    expect((await call('/api/control', { host: PHONE, cookie: ok.cookie })).status).toBe(200)
    expect((await call('/api/runs', { host: PHONE, cookie: ok.cookie, origin: `https://${PHONE}`, body: { project: 'nope', task: 'x' } })).status).toBe(400)
    expect(JSON.parse((await call('/api/whoami', { host: PHONE, cookie: ok.cookie })).body)).toEqual({ remote: true, device: 'iPhone' })
    // ...but not from another site's page, and not the computer-only settings
    expect((await call('/api/control', { host: PHONE, cookie: ok.cookie, origin: 'https://evil.example' })).status).toBe(401)
    expect((await call('/api/remote', { host: PHONE, cookie: ok.cookie, body: { enabled: false } })).status).toBe(403)
    expect((await call('/api/settings/autostart', { host: PHONE, cookie: ok.cookie, body: { enabled: true } })).status).toBe(403)
    // The token is stored hashed only
    expect(readFileSync(join(dir, 'remote.json'), 'utf8')).not.toContain(ok.cookie!.split('=')[1])
    // Signing the device out on the computer locks it out
    const { sessions } = JSON.parse((await call('/api/remote')).body)
    expect(sessions).toHaveLength(1)
    await call(`/api/remote/sessions/${sessions[0].id}/remove`, { body: {} })
    expect((await call('/api/control', { host: PHONE, cookie: ok.cookie })).status).toBe(401)
  })

  it('burns the code after five wrong tries, and turning remote off locks phones out', async () => {
    await call('/api/remote', { body: { enabled: true } })
    const { code } = JSON.parse((await call('/api/remote/code', { body: {} })).body)
    const wrong = code === '000000' ? '000001' : '000000'
    for (let i = 0; i < 5; i++) await call('/remote/login', { host: PHONE, body: { code: wrong } })
    expect((await call('/remote/login', { host: PHONE, body: { code } })).status).toBe(401)
    const c2 = JSON.parse((await call('/api/remote/code', { body: {} })).body).code
    const ok = await call('/remote/login', { host: PHONE, body: { code: c2 } })
    expect((await call('/api/control', { host: PHONE, cookie: ok.cookie })).status).toBe(200)
    await call('/api/remote', { body: { enabled: false } })
    expect((await call('/api/control', { host: PHONE, cookie: ok.cookie })).status).toBe(403)
  })
})
