// packages/dashboard-server/src/server.ts
import express from 'express'
import { WebSocketServer } from 'ws'
import cors from 'cors'
import { createServer } from 'http'
import { timingSafeEqual } from 'crypto'
import { Broadcaster } from './broadcaster.js'
import { answerQuestion, listPendingQuestions, NotificationStore, integrationStatus } from '@ai-worker/mcp-server'
import type { PipelineEngine } from '@ai-worker/pipeline-engine'
import type { Request, Response } from 'express'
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
  /** Env used for webhook secrets and integration status (default process.env) */
  env?: NodeJS.ProcessEnv
}

export function createDashboardServer(
  engine: PipelineEngine,
  port = 4000,
  staticDir?: string,
  options: DashboardServerOptions = {}
): DashboardServer {
  const env = options.env ?? process.env
  const notifications = options.notifications ?? new NotificationStore()
  const app = express()
  app.use(cors())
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

  // REST: integrations + notifications
  app.get('/api/integrations', (_, res) => {
    res.json(integrationStatus(env))
  })

  app.get('/api/notifications', (req, res) => {
    const limit = Math.min(parseInt(String(req.query.limit ?? '50')) || 50, 200)
    res.json(notifications.list({ unreadOnly: req.query.unread === '1', limit }))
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

  // Serve built dashboard if staticDir provided (SPA fallback must come AFTER REST routes)
  if (staticDir) {
    app.use(express.static(staticDir))
    app.get('*', (_, res) => res.sendFile('index.html', { root: staticDir }))
  } else {
    app.get('/', (_, res) => res.send('<p>Dashboard not built. Run: pnpm --filter dashboard build</p>'))
  }

  const httpServer = createServer(app)
  const wss = new WebSocketServer({ server: httpServer })

  wss.on('connection', (ws) => {
    broadcaster.addClient(ws)

    // Send current state on connect
    const state = engine.getState()
    if (state) {
      broadcaster.broadcastTo(ws, { type: 'init', state })
    }

    // Send pending questions on connect
    const questions = listPendingQuestions()
    for (const q of questions) {
      broadcaster.broadcastTo(ws, { type: 'question', question: q })
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; id?: string; answer?: string }
        if (msg.type === 'pause') engine.pause()
        if (msg.type === 'resume') engine.resume()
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
    close: () => { wss.close(); httpServer.close() },
  }
}
