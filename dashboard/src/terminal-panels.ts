// dashboard/src/terminal-panels.ts
import type { DashboardState } from './state.js'
import type { AgentId } from '../../../packages/shared/src/types.js'

const AGENT_COLORS: Record<AgentId, string> = {
  pm: '#00ff88', po: '#a855f7', planner: '#00ccff',
  coder: '#0088ff', reviewer: '#ff6600', reporter: '#a855f7',
}

const AGENT_EMOJIS: Record<AgentId, string> = {
  pm: '📋', po: '🎯', planner: '🧠',
  coder: '⚡', reviewer: '🔍', reporter: '📝',
}

export class TerminalPanels {
  private el: HTMLElement
  private lastAgentIds: AgentId[] = []

  constructor(el: HTMLElement, state: DashboardState) {
    this.el = el
    this.renderAll(state)
    state.subscribe(() => this.onStateChange(state))
  }

  private onStateChange(state: DashboardState): void {
    if (!state.pipeline) return
    const agentIds = Object.keys(state.pipeline.agents) as AgentId[]

    // If agent list changed, full re-render
    if (JSON.stringify(agentIds) !== JSON.stringify(this.lastAgentIds)) {
      this.renderAll(state)
      return
    }

    // Otherwise just append new log lines
    for (const id of agentIds) {
      const body = this.el.querySelector(`#term-body-${id}`)
      if (!body) continue
      const logs = state.pipeline.agents[id].logs
      const existing = body.children.length
      for (let i = existing; i < logs.length; i++) {
        const line = logs[i]
        const div = document.createElement('div')
        div.className = `term-line ${classifyLine(line)}`
        div.textContent = line
        body.appendChild(div)
      }
      // Auto-scroll
      body.scrollTop = body.scrollHeight
    }

    // Update status dots
    for (const id of agentIds) {
      const header = this.el.querySelector(`#term-header-${id}`)
      if (!header) continue
      const dot = header.querySelector('.worker-dot') as HTMLElement
      if (dot) {
        dot.className = `worker-dot dot-${dotClass(state.pipeline.agents[id].status)}`
      }
    }
  }

  private renderAll(state: DashboardState): void {
    if (!state.pipeline) { this.el.innerHTML = ''; return }
    const agentIds = Object.keys(state.pipeline.agents) as AgentId[]
    this.lastAgentIds = agentIds

    this.el.innerHTML = agentIds.map((id) => {
      const a = state.pipeline!.agents[id]
      const color = AGENT_COLORS[id]
      const emoji = AGENT_EMOJIS[id]
      const logsHtml = a.logs.map((l) =>
        `<div class="term-line ${classifyLine(l)}">${escapeHtml(l)}</div>`
      ).join('')

      return `
        <div class="term-panel">
          <div class="term-header" id="term-header-${id}">
            <div class="worker-dot dot-${dotClass(a.status)}"></div>
            <span class="term-title" style="color:${color}">${emoji} ${id.toUpperCase()}</span>
            <span class="term-model">${getModelShort(id)}</span>
          </div>
          <div class="term-body" id="term-body-${id}">
            ${logsHtml}
            ${a.status === 'running' ? '<span class="cursor"></span>' : ''}
          </div>
        </div>
      `
    }).join('')

    // Scroll all to bottom
    agentIds.forEach((id) => {
      const body = this.el.querySelector(`#term-body-${id}`)
      if (body) body.scrollTop = body.scrollHeight
    })
  }
}

function classifyLine(line: string): string {
  if (line.includes('✓') || line.includes('done') || line.includes('complete')) return 'active'
  if (line.includes('error') || line.includes('failed')) return 'warn'
  if (line.includes('Connecting') || line.includes('waiting') || line.includes('queued')) return 'info'
  return ''
}

function dotClass(status: string): string {
  if (status === 'running') return 'green'
  if (status === 'waiting') return 'blue'
  if (status === 'done')    return 'gray'
  if (status === 'error')   return 'orange'
  return 'gray'
}

function getModelShort(id: AgentId): string {
  const models: Record<AgentId, string> = {
    pm: 'claude-s4', po: 'claude-s4', planner: 'claude-s4',
    coder: 'gpt-4o', reviewer: 'gemini-2', reporter: 'claude-s4',
  }
  return models[id] ?? ''
}

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
