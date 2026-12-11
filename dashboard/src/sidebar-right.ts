// dashboard/src/sidebar-right.ts
import type { DashboardState } from './state.js'
import type { AgentId } from '../../../packages/shared/src/types.js'

const AGENT_TOOLS: Record<AgentId, string[]> = {
  pm:       ['question_ask', 'jira_read'],
  po:       ['question_ask', 'jira_read'],
  planner:  ['fs_read', 'jira_read'],
  coder:    ['fs_read', 'fs_write', 'github_push'],
  reviewer: ['fs_read'],
  reporter: ['fs_write'],
}

const MODELS = [
  'claude-opus-4', 'claude-sonnet-4-6', 'claude-haiku-4-5',
  'gpt-4o', 'gpt-4o-mini', 'gemini-2.0-flash', 'ollama/llama3',
]

const DEFAULT_MODELS: Record<AgentId, string> = {
  pm: 'claude-sonnet-4-6', po: 'claude-sonnet-4-6', planner: 'claude-sonnet-4-6',
  coder: 'gpt-4o', reviewer: 'gemini-2.0-flash', reporter: 'claude-sonnet-4-6',
}

const EMOJIS: Record<AgentId, string> = {
  pm: '📋', po: '🎯', planner: '🧠',
  coder: '⚡', reviewer: '🔍', reporter: '📝',
}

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
          Click an agent to inspect
        </div>
      `
      return
    }

    const a = state.pipeline.agents[id]
    const model = DEFAULT_MODELS[id]
    const tools = AGENT_TOOLS[id] ?? []
    const emoji = EMOJIS[id]
    const logs = a.logs
    const lastOutput = logs.slice(-3).join('\n')

    this.el.innerHTML = `
      <div class="detail-header">
        <h3 style="color:${statusColor(a.status)}">${emoji} ${id.toUpperCase()}</h3>
        <div class="sub">Worker config &amp; detail</div>
      </div>

      <div class="detail-section">
        <label>AI MODEL</label>
        <select class="model-select">
          ${MODELS.map((m) => `<option ${m === model ? 'selected' : ''}>${m}</option>`).join('')}
        </select>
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

      <div class="detail-section">
        <label>MCP TOOLS</label>
        <div class="tool-tags">
          ${tools.map((t) => `<div class="tool-tag active">${t}</div>`).join('')}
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
