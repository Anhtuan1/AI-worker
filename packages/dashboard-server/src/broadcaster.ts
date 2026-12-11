// packages/dashboard-server/src/broadcaster.ts
import type WebSocket from 'ws'
import type { PipelineEngine } from '@ai-worker/pipeline-engine'

type AnyWs = Pick<WebSocket, 'readyState' | 'send'>

export class Broadcaster {
  private clients = new Set<AnyWs>()

  constructor(engine: PipelineEngine) {
    engine.on('log', (data) => this.broadcast({ type: 'log', ...data }))
    engine.on('agentStatus', (data) => this.broadcast({ type: 'agentStatus', ...data }))
    engine.on('pipelineStatus', (data) => this.broadcast({ type: 'pipelineStatus', ...data }))
    engine.on('done', (data) => this.broadcast({ type: 'done', ...data }))
    engine.on('error', (data) => this.broadcast({ type: 'error', ...data }))
    engine.on('start', (state) => this.broadcast({ type: 'init', state }))
    engine.on('paused',  () => this.broadcast({ type: 'pipelineStatus', status: 'paused' }))
    engine.on('resumed', () => this.broadcast({ type: 'pipelineStatus', status: 'running' }))
  }

  addClient(ws: AnyWs): void {
    this.clients.add(ws)
  }

  removeClient(ws: AnyWs): void {
    this.clients.delete(ws)
  }

  broadcast(msg: object): void {
    const json = JSON.stringify(msg)
    for (const ws of this.clients) {
      if (ws.readyState === 1 /* OPEN */) {
        ws.send(json)
      }
    }
  }

  broadcastTo(ws: AnyWs, msg: object): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg))
    }
  }
}
