// dashboard/src/topbar.ts
import type { DashboardState } from './state.js'
import type { WsClient } from './ws-client.js'

export class Topbar {
  private el: HTMLElement
  private ws: WsClient

  constructor(el: HTMLElement, state: DashboardState, ws: WsClient) {
    this.el = el
    this.ws = ws
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  private render(state: DashboardState): void {
    const pipeline = state.pipeline
    const status = pipeline?.status ?? 'idle'
    const pipelineName = pipeline ? `${pipeline.preset} — ${escapeHtml(pipeline.task.slice(0, 40))}` : 'No pipeline'
    const activeCount = pipeline ? Object.values(pipeline.agents).filter((a) => a.status === 'running').length : 0

    this.el.innerHTML = `
      <span class="topbar-logo">⚡ AI-WORKER</span>
      <span class="topbar-pipeline">${escapeHtml(pipelineName)}</span>
      ${activeCount > 0 ? `<span class="text-dim" style="font-size:10px">${activeCount} active</span>` : ''}
      <div class="topbar-right">
        <span class="badge-${status} badge-running">● ${status.toUpperCase()} ${this.runtime(pipeline?.startedAt)}</span>
        ${status === 'running'
          ? `<button class="btn" id="btn-pause">⏸ Pause</button>`
          : status === 'paused'
          ? `<button class="btn primary" id="btn-resume">▶ Resume</button>`
          : ''}
      </div>
    `

    this.el.querySelector('#btn-pause')?.addEventListener('click', () => this.ws.pause())
    this.el.querySelector('#btn-resume')?.addEventListener('click', () => this.ws.resume())
  }

  private runtime(startedAt?: number): string {
    if (!startedAt) return ''
    const s = Math.floor((Date.now() - startedAt) / 1000)
    return `${String(Math.floor(s / 60)).padStart(2,'0')}:${String(s % 60).padStart(2,'0')}`
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
