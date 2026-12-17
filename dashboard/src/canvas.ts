// dashboard/src/canvas.ts
import type { DashboardState } from './state.js'
import { colorOf, emojiOf, nameOf } from './agent-style.js'
import type { AgentId, AgentStatus } from '../../packages/shared/src/types.js'

// Preset pipelines define connection order
const PIPELINE_ORDER: AgentId[] = ['pm', 'po', 'planner', 'coder', 'reviewer', 'reporter']

interface NodePos { x: number; y: number }

export class Canvas {
  private el: HTMLElement
  private nodePositions = new Map<AgentId, NodePos>()
  private dragState: { id: AgentId; dx: number; dy: number } | null = null
  private onSelectAgent: (id: AgentId) => void

  constructor(el: HTMLElement, state: DashboardState, onSelectAgent: (id: AgentId) => void) {
    this.el = el
    this.onSelectAgent = onSelectAgent
    window.addEventListener('mousemove', (e) => {
      if (!this.dragState) return
      this.nodePositions.set(this.dragState.id, {
        x: e.clientX - this.dragState.dx,
        y: e.clientY - this.dragState.dy,
      })
      const node = this.el.querySelector(`[data-agent="${this.dragState.id}"]`) as HTMLElement
      if (node) {
        const p = this.nodePositions.get(this.dragState.id)!
        node.style.left = `${p.x}px`
        node.style.top  = `${p.y}px`
      }
    })
    window.addEventListener('mouseup', () => { this.dragState = null })
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  private computeLayout(agentIds: AgentId[]): void {
    const W = this.el.clientWidth || 800
    const H = this.el.clientHeight || 300
    const count = agentIds.length
    const spacing = Math.min(160, (W - 140) / Math.max(count - 1, 1))
    const startX = (W - spacing * (count - 1)) / 2 - 56
    const baseY = H / 2 - 55

    agentIds.forEach((id, i) => {
      if (!this.nodePositions.has(id)) {
        this.nodePositions.set(id, { x: startX + i * spacing, y: baseY + (i % 2 === 0 ? 0 : 30) })
      }
    })
  }

  private render(state: DashboardState): void {
    if (!state.pipeline) {
      this.el.innerHTML = '<div class="wb-empty" style="display:flex;flex-direction:column;gap:6px;align-items:center;justify-content:center;height:100%"><b style="font-size:15px;color:var(--text-primary)">Nothing is running</b><span>Give the team a task in the agent panel (Ctrl+Alt+B) or the New task tab; the agents and their output appear here and in the Terminal panel.</span></div>'
      return
    }

    const agents = state.pipeline.agents
    const agentIds = Object.keys(agents) as AgentId[]
    this.computeLayout(agentIds)

    // Build ordered connection pairs
    // Trade runs list agents in pipeline order; core presets use the fixed order
    const orderedActive = state.pipeline.trade ? agentIds : PIPELINE_ORDER.filter((id) => agentIds.includes(id))
    const connections: Array<[AgentId, AgentId]> = []
    for (let i = 0; i < orderedActive.length - 1; i++) {
      connections.push([orderedActive[i], orderedActive[i + 1]])
    }

    // Build SVG connections
    const svgPaths = connections.map(([from, to]) => {
      const a = this.nodePositions.get(from)
      const b = this.nodePositions.get(to)
      if (!a || !b) return ''
      const ax = a.x + 112, ay = a.y + 40
      const bx = b.x,       by = b.y + 40
      const mx = (ax + bx) / 2
      const isActive = agents[from]?.status === 'running' || agents[from]?.status === 'done'
      const color = colorOf(from, agents[from])
      const opacity = isActive ? '0.7' : '0.15'
      const animDur = isActive ? '1.4s' : '0s'
      const path = `M ${ax} ${ay} C ${mx} ${ay}, ${mx} ${by}, ${bx} ${by}`
      return `
        <path class="conn-path ${isActive ? 'active' : 'idle'}"
          d="${path}" stroke="${color}" opacity="${opacity}" />
        ${isActive ? `
        <circle class="conn-dot" fill="${color}" opacity="0.9">
          <animateMotion dur="${animDur}" repeatCount="indefinite"
            path="${path}" />
        </circle>` : ''}
      `
    }).join('')

    // Build node HTML
    const nodesHtml = agentIds.map((id) => {
      const a = agents[id]
      const pos = this.nodePositions.get(id)!
      const color = colorOf(id, a)
      const emoji = escapeHtml(emojiOf(id, a))
      const lastLog = a.logs.slice(-1)[0] ?? ''
      const shortLog = lastLog.replace(/^\[[\d:]+\]\s*/, '').slice(0, 28)
      const selectedStyle = state.selectedAgent === id ? `box-shadow:0 0 0 2px ${color};` : ''

      return `
        <div class="agent-node node-${id}" data-agent="${id}"
          style="left:${pos.x}px;top:${pos.y}px;${selectedStyle}">
          <div class="node-header">
            <span class="node-emoji">${emoji}</span>
            <div>
              <div class="node-title">${escapeHtml(nameOf(id, a).toUpperCase())}</div>
            </div>
            <div class="worker-dot dot-${dotClass(a.status)}" style="margin-left:auto"></div>
          </div>
          <div class="node-body">
            <div class="node-model">${a.status === 'running' ? '▶ running' : a.status}</div>
            <div class="node-log">
              <div class="${a.status === 'running' ? 'active' : ''}">${escapeHtml(shortLog) || '—'}</div>
            </div>
          </div>
          <div class="node-footer">
            <span class="node-runtime ws-${a.status}">${statusIcon(a.status)}</span>
            <div class="node-port" style="border-color:${color};background:${color}33"></div>
          </div>
        </div>
      `
    }).join('')

    this.el.innerHTML = `
      <svg class="conn-svg">${svgPaths}</svg>
      ${nodesHtml}
    `

    // Attach click handlers
    this.el.querySelectorAll('.agent-node').forEach((node) => {
      node.addEventListener('click', () => {
        const id = node.getAttribute('data-agent') as AgentId
        this.onSelectAgent(id)
      })
      this.attachDrag(node as HTMLElement)
    })
  }

  private attachDrag(el: HTMLElement): void {
    el.addEventListener('mousedown', (e) => {
      const id = el.getAttribute('data-agent') as AgentId
      const pos = this.nodePositions.get(id)!
      this.dragState = { id, dx: e.clientX - pos.x, dy: e.clientY - pos.y }
      e.preventDefault()
    })
  }
}

function dotClass(status: AgentStatus): string {
  if (status === 'running') return 'green'
  if (status === 'waiting') return 'blue'
  if (status === 'done')    return 'gray'
  if (status === 'error')   return 'orange'
  return 'gray'
}

function statusIcon(status: AgentStatus): string {
  if (status === 'running') return '▶'
  if (status === 'done')    return '✓'
  if (status === 'error')   return '✗'
  if (status === 'waiting') return '◐'
  if (status === 'skipped') return '–'
  return '○'
}

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
