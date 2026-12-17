// dashboard/src/ws-client.ts

type Handler = (data: unknown) => void

export class WsClient {
  private ws: WebSocket | null = null
  private handlers = new Map<string, Set<Handler>>()
  private url: string
  private reconnectDelay = 1000

  constructor(url: string) {
    this.url = url
  }

  connect(): void {
    this.ws = new WebSocket(this.url)

    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as { type: string }
        const handlers = this.handlers.get(msg.type)
        if (handlers) handlers.forEach((h) => h(msg))
      } catch { /* ignore malformed */ }
    }

    this.ws.onopen = () => this.statusHandlers.forEach((h) => h(true))
    this.ws.onclose = () => {
      this.statusHandlers.forEach((h) => h(false))
      setTimeout(() => this.connect(), this.reconnectDelay)
    }

    this.ws.onerror = () => {
      this.ws?.close()
    }
  }

  private statusHandlers = new Set<(connected: boolean) => void>()
  /** Connected / disconnected, for the status bar */
  onStatus(h: (connected: boolean) => void): void { this.statusHandlers.add(h) }

  on(type: string, handler: Handler): () => void {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set())
    this.handlers.get(type)!.add(handler)
    return () => this.handlers.get(type)?.delete(handler)
  }

  send(msg: object): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
    }
  }

  /** The run the dashboard is watching (queue item id); controls go to it */
  runKey?: string
  pause(): void  { this.send({ type: 'pause', runKey: this.runKey }) }
  stop(): void   { this.send({ type: 'stop', runKey: this.runKey }) }
  resume(): void { this.send({ type: 'resume', runKey: this.runKey }) }
  /** Stop one agent and let the others continue. */
  skipAgent(agentId: string): void { this.send({ type: 'skip', runKey: this.runKey, agentId }) }
  /** Pause the running agent, or pause when this agent is about to start. */
  pauseAgent(agentId: string): void { this.send({ type: 'pauseAgent', runKey: this.runKey, agentId }) }
  /** Write into the live conversation. The next agent reads it. */
  say(text: string, to?: string): void { this.send({ type: 'say', runKey: this.runKey, text, agentId: to }) }
  answer(id: string, answer: string): void { this.send({ type: 'answer', id, answer }) }
}
