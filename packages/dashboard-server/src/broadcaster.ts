// packages/dashboard-server/src/broadcaster.ts
import type WebSocket from 'ws'
import type { PipelineEngine } from '@ai-worker/pipeline-engine'

type AnyWs = Pick<WebSocket, 'readyState' | 'send'>

export class Broadcaster {
  private clients = new Set<AnyWs>()

  constructor(engine?: PipelineEngine) {
    if (engine) this.attach(engine)
  }

  /** Stream an engine's events; with a key every message carries `runKey` so the dashboard can tell runs apart. */
  attach(engine: PipelineEngine, key?: string): void {
    const tag = (m: object) => this.broadcast(key ? { ...m, runKey: key } : m)
    engine.on('log', (data) => tag({ type: 'log', ...data }))
    engine.on('agentChat', (data) => tag({ type: 'agentChat', ...data }))
    engine.on('agentStatus', (data) => tag({ type: 'agentStatus', ...data }))
    engine.on('pipelineStatus', (data) => tag({ type: 'pipelineStatus', ...data }))
    engine.on('done', (data) => tag({ type: 'done', ...data }))
    engine.on('error', (data) => tag({ type: 'error', ...data }))
    engine.on('start', (state) => tag({ type: 'init', state }))
    engine.on('roster', (state) => tag({ type: 'roster', state }))
    engine.on('paused', (data?: { heldAgent?: string }) => tag({ type: 'pipelineStatus', status: 'paused', heldAgent: data?.heldAgent ?? null }))
    engine.on('resumed', () => tag({ type: 'pipelineStatus', status: 'running', heldAgent: null }))
    engine.on('agentHold', (data?: { agentId?: string | null }) => tag({ type: 'agentHold', agentId: data?.agentId ?? null }))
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
