// dashboard/src/topbar.ts
import type { DashboardState } from './state.js'
import type { WsClient } from './ws-client.js'

export class Topbar {
  private el: HTMLElement
  private ws: WsClient
  private startedAt?: number

  constructor(el: HTMLElement, state: DashboardState, ws: WsClient) {
    this.el = el
    this.ws = ws
    this.render(state)
    state.subscribe(() => this.render(state))
    setInterval(() => {
      const t = this.el.querySelector('#tb-time')
      if (t && this.startedAt) t.textContent = this.runtime(this.startedAt)
    }, 1000)
  }

  private render(state: DashboardState): void {
    const pipeline = state.pipeline
    const status = pipeline?.status ?? 'idle'
    const busy = status === 'running' || status === 'paused'
    this.startedAt = busy ? pipeline?.startedAt : undefined
    const pipelineName = pipeline ? `${pipeline.trade ?? pipeline.preset} — ${pipeline.task.slice(0, 60)}` : 'Nothing running'
    const activeCount = pipeline ? Object.values(pipeline.agents).filter((a) => a.status === 'running').length : 0

    this.el.innerHTML = `
      <span class="topbar-logo">⚡ AI-WORKER</span>
      <span class="topbar-pipeline">${escapeHtml(pipelineName)}</span>
      ${activeCount > 0 ? `<span class="text-dim" style="font-size:10px">${activeCount} active</span>` : ''}
      <div class="topbar-right"><span id="tb-extra"></span>
        <span class="badge-${status} badge-running">● ${LABEL[status] ?? status} <span id="tb-time">${busy ? this.runtime(pipeline?.startedAt) : ''}</span></span>
        ${status === 'running'
          ? `<button class="btn" id="btn-pause">⏸ Pause</button>`
          : status === 'paused'
          ? `<button class="btn primary" id="btn-resume">▶ Resume</button>`
          : ''}
        ${busy ? `<button class="btn danger" id="btn-stop">■ Stop</button>` : ''}
      </div>
    `

    this.el.querySelector('#btn-pause')?.addEventListener('click', () => this.ws.pause())
    this.el.querySelector('#btn-resume')?.addEventListener('click', () => this.ws.resume())
    this.el.querySelector('#btn-stop')?.addEventListener('click', () => {
      if (confirm('Stop the running task? Work already done is kept.')) this.ws.stop()
    })
  }

  private runtime(startedAt?: number): string {
    if (!startedAt) return ''
    const s = Math.floor((Date.now() - startedAt) / 1000)
    return `${String(Math.floor(s / 60)).padStart(2,'0')}:${String(s % 60).padStart(2,'0')}`
  }
}

const LABEL: Record<string, string> = { idle: 'Ready', running: 'Running', paused: 'Paused', done: 'Xong', error: 'Stopped / error' }

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
