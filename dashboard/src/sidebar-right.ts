// dashboard/src/sidebar-right.ts
import type { DashboardState } from './state.js'
import { emojiOf, nameOf } from './agent-style.js'
import type { AgentId } from '../../packages/shared/src/types.js'

export class SidebarRight {
  private el: HTMLElement

  constructor(el: HTMLElement, state: DashboardState) {
    this.el = el
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  private render(state: DashboardState): void {
    const id = state.selectedAgent
    if (!id || !state.pipeline?.agents[id]) {
      this.el.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-dim);font-size:10px;font-family:var(--font-mono)">
          Click an agent to see details
        </div>
      `
      return
    }

    const a = state.pipeline.agents[id]
    const emoji = escapeHtml(emojiOf(id, a))
    const logs = a.logs
    const lastOutput = logs.slice(-3).join('\n')

    this.el.innerHTML = `
      <div class="detail-header">
        <h3 style="color:${statusColor(a.status)}">${emoji} ${escapeHtml(nameOf(id, a).toUpperCase())}</h3>
        <div class="sub">Worker config &amp; detail</div>
      </div>

      <div class="detail-section">
        <label>AI MODEL</label>
        <div class="detail-val">${escapeHtml(a.model ?? '—')}</div>
      </div>

      <div class="detail-section">
        <label>STATS</label>
        <div class="detail-row">
          <span class="detail-key">Status</span>
          <span class="detail-val ${statusColorClass(a.status)}">● ${a.status.toUpperCase()}</span>
        </div>
        <div class="detail-row">
          <span class="detail-key">Tokens</span>
          <span class="detail-val">${a.tokensUsed.toLocaleString()}</span>
        </div>
        <div class="detail-row">
          <span class="detail-key">Logs</span>
          <span class="detail-val">${a.logs.length} lines</span>
        </div>
        <div class="progress-bar">
          <div class="progress-fill" style="width:${progressPct(a.status)}%"></div>
        </div>
      </div>

      <div class="output-preview">
        <label>LAST LOGS</label>
        <div class="output-box">${lastOutput ? escapeHtml(lastOutput) : '<span class="text-dim">No output yet</span>'}</div>
      </div>
    `
  }
}

function statusColor(status: string): string {
  if (status === 'running') return '#00ff88'
  if (status === 'done')    return '#446644'
  if (status === 'error')   return '#ff4444'
  if (status === 'waiting') return '#0088ff'
  return '#444'
}

function statusColorClass(status: string): string {
  if (status === 'running') return 'green'
  if (status === 'done')    return 'text-dim'
  if (status === 'error')   return 'text-orange'
  if (status === 'waiting') return 'blue'
  return ''
}

function progressPct(status: string): number {
  if (status === 'done')    return 100
  if (status === 'running') return 50
  return 0
}

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
