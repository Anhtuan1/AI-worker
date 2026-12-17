// packages/dashboard-server/src/server.ts
import express from 'express'
import { WebSocketServer } from 'ws'
import cors from 'cors'
import { createServer } from 'http'
import { timingSafeEqual } from 'crypto'
import { Broadcaster } from './broadcaster.js'
import { answerQuestion, listPendingQuestions, NotificationStore, integrationStatus, ApprovalStore, approveAndRun, rejectApproval } from '@ai-worker/mcp-server'
import type { PipelineEngine } from '@ai-worker/pipeline-engine'
import type { Request, Response } from 'express'
import { mountControl, isSafeRequest, isLocalRequest, isLocalOrigin, setRemoteCheck, type RunControl } from './control.js'
import { mountWorkspace } from './workspace.js'
import { mountPlugins } from './plugins.js'
import { mountEditorTools } from './editor-tools.js'
import { mountSymbols } from './symbols.js'
import { RemoteAccess, viaTailnet, tailscaleInfo, COOKIE, LOGIN_PAGE } from './remote.js'
import { join, dirname } from 'path'
import { DB_PATH } from '@ai-worker/shared'
import { verifyHubSignature, parseGithubEvent, parseJiraEvent, parseFigmaEvent, type NotificationDraft } from './webhooks.js'

export interface DashboardServer {
  port: number
  url: string
  httpServer: import('http').Server
  close(): void
}

export interface DashboardServerOptions {
  /** Where webhook notifications are stored (default ~/.ai-worker/notifications.db) */
  notifications?: NotificationStore
  /** External-write approval queue (default ~/.ai-worker/approvals.db) */
  approvals?: ApprovalStore
  /** Env used for webhook secrets and integration status (default process.env) */
  env?: NodeJS.ProcessEnv
  /** Start/stop runs and browse results from the dashboard (given by `ai-worker serve`) */
  control?: RunControl
  /** Where the work queue is kept (default ~/.ai-worker/queue.json) */
  queueFile?: string
  /** Global settings file (default ~/.ai-worker/settings.json) */
  settingsFile?: string
  /** Remote access (Tailscale) settings and signed-in devices (default ~/.ai-worker/remote.json) */
  remoteFile?: string
  /** Installed plugins (default ~/.ai-worker/plugins) */
  pluginsDir?: string
}

export function createDashboardServer(
  engine: PipelineEngine,
  port = 4000,
  staticDir?: string,
  options: DashboardServerOptions = {}
): DashboardServer {
  const env = options.env ?? process.env
  const notifications = options.notifications ?? new NotificationStore()
  const approvals = options.approvals ?? new ApprovalStore()
  const app = express()
  const remote = new RemoteAccess(options.remoteFile ?? join(dirname(options.queueFile ?? join(DB_PATH, 'queue.json')), 'remote.json'))
  setRemoteCheck((req) => remote.authorized(req))

  // Who may use this server at all: this computer; webhooks (they check their own signatures);
  // and, when remote access is on, the owner's devices on their tailnet once signed in. Everyone else: 403.
  app.use((req, res, next) => {
    if (req.path.startsWith('/webhooks/') || isLocalRequest(req)) { next(); return }
    if (remote.enabled && viaTailnet(req)) {
      // The login call and the app's icon/manifest (so "Add to Home Screen" works) need no sign-in
      if (req.path === '/remote/login' || req.path === '/manifest.webmanifest' || req.path === '/icon.svg' || remote.authorized(req)) { next(); return }
      if (req.method === 'GET' && !req.path.startsWith('/api/')) { res.type('html').send(LOGIN_PAGE); return }
      res.status(401).json({ error: 'Sign in on this device first' }); return
    }
    res.status(403).type('text').send('AI-Worker only accepts requests from this computer (turn on Remote access in Settings to use a phone)')
  })

  // Browsers may call the API only from the dashboard itself (or the Vite dev server) on this machine
  app.use(cors({ origin: (origin, cb) => cb(null, !origin || isLocalOrigin(origin)) }))
  const broadcaster = new Broadcaster(engine)

  // ---- Webhooks (raw body, needed for signature checks — must come before express.json) ----
  const raw = express.raw({ type: '*/*', limit: '5mb' })

  const accept = (res: Response, draft: NotificationDraft | null) => {
    if (!draft) { res.status(202).json({ ok: true, ignored: true }); return }
    const n = notifications.add(draft)
    broadcaster.broadcast({ type: 'notification', notification: n })
    res.json({ ok: true, id: n.id })
  }
  const parseBody = (req: Request, res: Response): any | undefined => {
    try { return JSON.parse((req.body as Buffer).toString('utf8') || '{}') }
    catch { res.status(400).json({ error: 'invalid JSON' }); return undefined }
  }

  app.post('/webhooks/github', raw, (req, res) => {
    const secret = env.GITHUB_WEBHOOK_SECRET
    if (!secret) { res.status(503).json({ error: 'GITHUB_WEBHOOK_SECRET not set' }); return }
    if (!verifyHubSignature(secret, req.body as Buffer, req.header('x-hub-signature-256'))) {
      res.status(401).json({ error: 'bad signature' }); return
    }
    const event = req.header('x-github-event') ?? ''
    if (event === 'ping') { res.json({ ok: true, pong: true }); return }
    const body = parseBody(req, res)
    if (body !== undefined) accept(res, parseGithubEvent(event, body))
  })

  app.post('/webhooks/jira', raw, (req, res) => {
    const secret = env.JIRA_WEBHOOK_SECRET
    if (!secret) { res.status(503).json({ error: 'JIRA_WEBHOOK_SECRET not set' }); return }
    if (!verifyHubSignature(secret, req.body as Buffer, req.header('x-hub-signature'))) {
      res.status(401).json({ error: 'bad signature' }); return
    }
    const body = parseBody(req, res)
    if (body !== undefined) accept(res, parseJiraEvent(body, env.JIRA_BASE_URL))
  })

  app.post('/webhooks/figma', raw, (req, res) => {
    const passcode = env.FIGMA_WEBHOOK_PASSCODE
    if (!passcode) { res.status(503).json({ error: 'FIGMA_WEBHOOK_PASSCODE not set' }); return }
    const body = parseBody(req, res)
    if (body === undefined) return
    const a = Buffer.from(String(body.passcode ?? ''))
    const b = Buffer.from(passcode)
    if (a.length !== b.length || !timingSafeEqual(a, b)) { res.status(401).json({ error: 'bad passcode' }); return }
    if (body.event_type === 'PING') { res.json({ ok: true, pong: true }); return }
    accept(res, parseFigmaEvent(body))
  })

  app.use(express.json())

  // ---- Remote access (Tailscale) ----
  app.post('/remote/login', (req, res) => {
    if (!remote.enabled || !viaTailnet(req)) { res.status(403).json({ error: 'Remote access is off' }); return }
    try {
      const b = (req.body ?? {}) as { code?: string; name?: string }
      const token = remote.login(String(b.code ?? ''), String(b.name ?? 'Phone'), req.socket.remoteAddress)
      const secure = req.header('x-forwarded-proto') === 'https'
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure ? '; Secure' : ''}`)
      res.json({ ok: true })
    } catch (e) { res.status(401).json({ error: (e as Error).message }) }
  })
  app.post('/remote/logout', (req, res) => {
    remote.logout(req)
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`)
    res.json({ ok: true })
  })
  app.get('/api/whoami', (req, res) => {
    const s = isLocalRequest(req) ? undefined : remote.session(req)
    res.json({ remote: !isLocalRequest(req), device: s?.name })
  })
  // Managing remote access: only on the computer itself
  const localOnly = (req: Request, res: Response): boolean => {
    if (isLocalRequest(req)) return true
    res.status(403).json({ error: 'Remote access is managed on the computer itself' }); return false
  }
  app.get('/api/remote', async (req, res) => {
    if (!localOnly(req, res)) return
    res.json({ enabled: remote.enabled, port, tailscale: await tailscaleInfo(), code: remote.codeStatus(), sessions: remote.sessions() })
  })
  app.post('/api/remote', (req, res) => {
    if (!localOnly(req, res)) return
    remote.setEnabled((req.body ?? {}).enabled === true)
    res.json({ enabled: remote.enabled })
  })
  app.post('/api/remote/code', (req, res) => {
    if (!localOnly(req, res)) return
    try { res.json(remote.newCode()) } catch (e) { res.status(400).json({ error: (e as Error).message }) }
  })
  app.post('/api/remote/sessions/:id/remove', (req, res) => {
    if (!localOnly(req, res)) return
    remote.remove(req.params.id)
    res.json({ sessions: remote.sessions() })
  })

  // REST: integrations + notifications
  app.get('/api/integrations', (_, res) => {
    res.json(integrationStatus(env))
  })

  app.get('/api/notifications', (req, res) => {
    const limit = Math.min(parseInt(String(req.query.limit ?? '50')) || 50, 200)
    res.json(notifications.list({ unreadOnly: req.query.unread === '1', limit }))
  })

  // Approvals: requests are created by the MCP server process, so the dashboard polls this list
  app.get('/api/approvals', (req, res) => {
    const status = req.query.status === 'all' ? undefined : 'pending'
    res.json(approvals.list({ status, limit: 50 }))
  })

  // Deciding an approval runs a real push/PR/message: only from this machine, and never from another site's page
  app.use('/api/approvals/:id', (req, res, next) => {
    if (!isSafeRequest(req)) {
      res.status(403).json({ error: 'approvals can only be decided by the owner (this machine or a signed-in device)' })
      return
    }
    next()
  })

  app.post('/api/approvals/:id/approve', async (req, res) => {
    try {
      const a = await approveAndRun(req.params.id, approvals)
      broadcaster.broadcast({ type: 'approval', approval: a })
      res.json(a)
    } catch (e) {
      res.status(409).json({ error: (e as Error).message })
    }
  })

  app.post('/api/approvals/:id/reject', (req, res) => {
    try {
      const { reason } = (req.body ?? {}) as { reason?: string }
      const a = rejectApproval(req.params.id, reason, approvals)
      broadcaster.broadcast({ type: 'approval', approval: a })
      res.json(a)
    } catch (e) {
      res.status(409).json({ error: (e as Error).message })
    }
  })

  app.post('/api/notifications/read', (req, res) => {
    const { id } = (req.body ?? {}) as { id?: string }
    const changed = notifications.markRead(id)
    broadcaster.broadcast({ type: 'notificationsRead', id: id ?? null })
    res.json({ ok: true, changed })
  })

  // REST: get pending questions
  app.get('/api/questions', (_, res) => {
    res.json(listPendingQuestions())
  })

  // REST: answer a question
  app.post('/api/answer', (req, res) => {
    const { id, answer } = req.body as { id: string; answer: string }
    if (!id || !answer) {
      res.status(400).json({ error: 'id and answer required' })
      return
    }
    answerQuestion(id, answer)
    res.json({ ok: true })
  })

  const ctl = options.control
    ? mountControl(app, engine, options.control, { broadcast: (m) => broadcaster.broadcast(m), attach: (e, key) => broadcaster.attach(e, key) },
      { queueFile: options.queueFile, settingsFile: options.settingsFile, port })
    : undefined

  // Editor workspace (files, search, terminal) and plugins — before the SPA fallback
  const wsProjects = () => options.control?.projects() ?? []
  mountWorkspace(app, wsProjects)
  mountSymbols(app, wsProjects)
  mountEditorTools(app, wsProjects, options.control?.ask ? (p, prompt, tier) => options.control!.ask!(p, prompt, tier) : undefined)
  mountPlugins(app, wsProjects, { dir: options.pluginsDir, broadcast: (m) => broadcaster.broadcast(m) })

  // Serve built dashboard if staticDir provided (SPA fallback must come AFTER REST routes)
  if (staticDir) {
    app.use(express.static(staticDir))
    app.get('*', (_, res) => res.sendFile('index.html', { root: staticDir }))
  } else {
    app.get('/', (_, res) => res.send('<p>Dashboard not built. Run: pnpm --filter dashboard build</p>'))
  }

  const httpServer = createServer(app)
  const wss = new WebSocketServer({
    server: httpServer,
    // Another site's page must not be able to read logs or pause/stop runs
    verifyClient: ({ req }: { req: import('http').IncomingMessage }) => isSafeRequest(req),
  })

  wss.on('connection', (ws) => {
    broadcaster.addClient(ws)

    // Send current state on connect
    const state = engine.getState()
    if (state) {
      broadcaster.broadcastTo(ws, { type: 'init', state })
    }
    // Finished runs first, then anything still going, so a live run wins the view
    for (const snap of ctl?.queue.snapshots() ?? []) {
      if (ctl?.queue.active().has(snap.key)) continue
      broadcaster.broadcastTo(ws, { type: 'init', state: snap.state, runKey: snap.key, project: snap.project, replay: true })
    }
    // Every run in progress, tagged by its queue item
    for (const [key, e] of ctl?.queue.active() ?? []) {
      const s = e.getState()
      if (s) broadcaster.broadcastTo(ws, { type: 'init', state: s, runKey: key })
    }

    // Send pending questions on connect
    const questions = listPendingQuestions()
    for (const q of questions) {
      broadcaster.broadcastTo(ws, { type: 'question', question: q })
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; id?: string; answer?: string; runKey?: string; agentId?: string; text?: string }
        const target = msg.runKey ? ctl?.queue.active().get(msg.runKey) : engine
        if (msg.type === 'pause') target?.pause()
        if (msg.type === 'resume') target?.resume()
        if (msg.type === 'stop') target?.stop()
        if (msg.type === 'skip' && msg.agentId) target?.skip(msg.agentId)
        if (msg.type === 'pauseAgent' && msg.agentId) target?.pauseAgent(msg.agentId)
        if (msg.type === 'say' && msg.text) target?.ownerSay(msg.text, msg.agentId)
        if (msg.type === 'answer' && msg.id && msg.answer) {
          answerQuestion(msg.id, msg.answer)
          broadcaster.broadcast({ type: 'questionAnswered', id: msg.id })
        }
      } catch { /* ignore malformed messages */ }
    })

    ws.on('close', () => broadcaster.removeClient(ws))
  })

  httpServer.listen(port)

  return {
    port,
    url: `http://localhost:${port}`,
    httpServer,
    close: () => { ctl?.queue.close(); ctl?.autopilot.close(); wss.close(); httpServer.close() },
  }
}

