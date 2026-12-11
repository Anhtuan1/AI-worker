import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'crypto'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type { AddressInfo } from 'net'
import { EventEmitter } from 'events'
import { NotificationStore, ApprovalStore } from '@ai-worker/mcp-server'
import { verifyHubSignature, parseGithubEvent, parseJiraEvent, parseFigmaEvent } from './webhooks.js'
import { createDashboardServer, type DashboardServer } from './server.js'

const sign = (secret: string, body: string) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

describe('verifyHubSignature', () => {
  it('accepts the right signature and rejects others', () => {
    const body = '{"a":1}'
    expect(verifyHubSignature('s', body, sign('s', body))).toBe(true)
    expect(verifyHubSignature('s', body, sign('other', body))).toBe(false)
    expect(verifyHubSignature('s', body, undefined)).toBe(false)
    expect(verifyHubSignature('s', body, 'sha1=abc')).toBe(false)
  })
})

describe('event parsers', () => {
  it('summarises a GitHub push', () => {
    const n = parseGithubEvent('push', {
      ref: 'refs/heads/auth-module', repository: { full_name: 'o/r' }, pusher: { name: 'devb' },
      compare: 'https://github.com/o/r/compare/a...b',
      commits: [{ added: ['a.ts'], modified: ['b.ts'], removed: [] }, { added: [], modified: ['b.ts', 'c.ts'], removed: [] }],
      head_commit: { message: 'feat: login\n\nbody' },
    })
    expect(n).toEqual({
      source: 'github', event: 'push', actor: 'devb',
      title: 'devb pushed to o/r:auth-module',
      detail: '2 commits, 3 files changed — feat: login',
      url: 'https://github.com/o/r/compare/a...b',
    })
  })

  it('marks a closed+merged PR as merged and ignores noisy actions', () => {
    const pr = { number: 5, title: 'T', merged: true, html_url: 'u', head: { ref: 'f' }, base: { ref: 'main' } }
    expect(parseGithubEvent('pull_request', { action: 'closed', pull_request: pr, repository: { full_name: 'o/r' } })!.event).toBe('pull_request.merged')
    expect(parseGithubEvent('pull_request', { action: 'synchronize', pull_request: pr })).toBeNull()
    expect(parseGithubEvent('star', {})).toBeNull()
  })

  it('only reports failed CI runs', () => {
    const run = (conclusion: string) => ({ action: 'completed', repository: { full_name: 'o/r' }, workflow_run: { conclusion, name: 'CI', head_branch: 'main', head_sha: 'abcdef123' } })
    expect(parseGithubEvent('workflow_run', run('success'))).toBeNull()
    expect(parseGithubEvent('workflow_run', run('failure'))!.detail).toBe('main @ abcdef1')
  })

  it('summarises a Jira status change', () => {
    const n = parseJiraEvent({
      webhookEvent: 'jira:issue_updated', user: { displayName: 'PO' },
      issue: { key: 'PROJ-42', fields: { summary: 'Auth' } },
      changelog: { items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] },
    }, 'https://x.atlassian.net')
    expect(n).toMatchObject({ title: 'PROJ-42 updated', detail: 'Auth — status To Do → In Progress', url: 'https://x.atlassian.net/browse/PROJ-42' })
  })

  it('summarises a Figma update', () => {
    expect(parseFigmaEvent({ event_type: 'FILE_UPDATE', file_key: 'K', file_name: 'App' }))
      .toMatchObject({ source: 'figma', title: 'Figma file changed: App', url: 'https://www.figma.com/design/K' })
  })
})

describe('webhook endpoints', () => {
  let dir: string
  let server: DashboardServer
  let base: string
  let store: NotificationStore
  let approvals: ApprovalStore

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ai-worker-hook-'))
    store = new NotificationStore(join(dir, 'n.db'))
    approvals = new ApprovalStore(join(dir, 'a.db'))
    const engine = Object.assign(new EventEmitter(), { getState: () => null, pause() {}, resume() {} })
    server = createDashboardServer(engine as any, 0, undefined, {
      notifications: store,
      approvals,
      env: { GITHUB_WEBHOOK_SECRET: 'hook-secret', FIGMA_WEBHOOK_PASSCODE: 'pc' },
    })
    await new Promise((r) => server.httpServer.once('listening', r))
    base = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`
  })
  afterEach(() => {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const pushBody = JSON.stringify({ ref: 'refs/heads/main', repository: { full_name: 'o/r' }, pusher: { name: 'x' }, commits: [] })

  it('stores a signed GitHub push', async () => {
    const res = await fetch(`${base}/webhooks/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-hub-signature-256': sign('hook-secret', pushBody) },
      body: pushBody,
    })
    expect(res.status).toBe(200)
    expect(store.list()[0]).toMatchObject({ source: 'github', title: 'x pushed to o/r:main' })

    const api = await (await fetch(`${base}/api/notifications`)).json()
    expect(api).toHaveLength(1)
  })

  it('rejects a bad signature', async () => {
    const res = await fetch(`${base}/webhooks/github`, {
      method: 'POST',
      headers: { 'x-github-event': 'push', 'x-hub-signature-256': sign('wrong', pushBody) },
      body: pushBody,
    })
    expect(res.status).toBe(401)
    expect(store.list()).toHaveLength(0)
  })

  it('refuses Jira when no secret is configured', async () => {
    const res = await fetch(`${base}/webhooks/jira`, { method: 'POST', body: '{}' })
    expect(res.status).toBe(503)
  })

  it('checks the Figma passcode', async () => {
    const bad = await fetch(`${base}/webhooks/figma`, { method: 'POST', body: JSON.stringify({ passcode: 'no', event_type: 'FILE_UPDATE' }) })
    expect(bad.status).toBe(401)
    const ok = await fetch(`${base}/webhooks/figma`, { method: 'POST', body: JSON.stringify({ passcode: 'pc', event_type: 'FILE_UPDATE', file_key: 'K' }) })
    expect(ok.status).toBe(200)
  })

  it('reports integration status without secret values', async () => {
    const s = await (await fetch(`${base}/api/integrations`)).json()
    expect(JSON.stringify(s)).not.toContain('hook-secret')
    expect(s.find((i: any) => i.id === 'github')).toMatchObject({ connected: false, webhookSecured: true })
  })

  it('lists pending approvals and refuses decisions from another site', async () => {
    const a = approvals.create({ tool: 'slack_send', params: { channel: 'c', text: 't' }, summary: 'Post' })
    const list = await (await fetch(`${base}/api/approvals`)).json()
    expect(list.map((x: any) => x.id)).toEqual([a.id])

    const evil = await fetch(`${base}/api/approvals/${a.id}/approve`, { method: 'POST', headers: { Origin: 'https://evil.example' } })
    expect(evil.status).toBe(403)
    expect(approvals.get(a.id)!.status).toBe('pending')
  })

  it('rejects an approval from the local dashboard', async () => {
    const a = approvals.create({ tool: 'slack_send', params: { channel: 'c', text: 't' }, summary: 'Post' })
    const res = await fetch(`${base}/api/approvals/${a.id}/reject`, {
      method: 'POST', headers: { Origin: 'http://localhost:4000', 'Content-Type': 'application/json' }, body: '{"reason":"no"}',
    })
    expect(res.status).toBe(200)
    expect(approvals.get(a.id)).toMatchObject({ status: 'rejected', result: 'no' })
    const again = await fetch(`${base}/api/approvals/${a.id}/reject`, { method: 'POST' })
    expect(again.status).toBe(409)
  })

  it('does not grant CORS to other sites', async () => {
    const res = await fetch(`${base}/api/approvals`, { headers: { Origin: 'https://evil.example' } })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    const ok = await fetch(`${base}/api/approvals`, { headers: { Origin: 'http://localhost:5173' } })
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
  })
})
