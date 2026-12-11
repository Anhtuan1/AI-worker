// packages/dashboard-server/src/server.ts
import express from 'express'
import { WebSocketServer } from 'ws'
import cors from 'cors'
import { createServer } from 'http'
import { Broadcaster } from './broadcaster.js'
import { answerQuestion, listPendingQuestions } from '@ai-worker/mcp-server'
import type { PipelineEngine } from '@ai-worker/pipeline-engine'

export interface DashboardServer {
  port: number
  url: string
  close(): void
}

export function createDashboardServer(
  engine: PipelineEngine,
  port = 4000,
  staticDir?: string
): DashboardServer {
  const app = express()
  app.use(cors())
  app.use(express.json())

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
  const broadcaster = new Broadcaster(engine)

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
    close: () => { wss.close(); httpServer.close() },
  }
}
