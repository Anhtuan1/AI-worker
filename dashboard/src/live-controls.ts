import type { DashboardState } from './state.js'
import type { AgentId } from '../../packages/shared/src/types.js'
import { nameOf } from './agent-style.js'
import { liveAgentActions, type AgentAct } from './agent-controls.js'

/** One row on the Live tab: every agent, with Pause and Skip on the ones still in the run. */
export class LiveControls {
  constructor(
    private el: HTMLElement,
    private state: DashboardState,
    private onControl: (id: AgentId, act: AgentAct) => void,
  ) {
    this.el.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')
      const act = btn?.dataset.act as AgentAct | undefined
      const id = btn?.dataset.agent as AgentId | undefined
      if (!act || !id) return
      e.preventDefault()
      e.stopPropagation()
      this.onControl(id, act)
    })
    this.render()
    state.subscribe(() => this.render())
  }

  private render(): void {
    const p = this.state.pipeline
    if (!p || (p.status !== 'running' && p.status !== 'paused')) {
      this.el.replaceChildren()
      return
    }
    this.el.innerHTML = Object.entries(p.agents).map(([id, a]) => {
      const selected = this.state.selectedAgent === id ? ' selected' : ''
      return `<span class="live-agent is-${a.status}${selected}"><b>${escapeHtml(nameOf(id, a))}</b> <i>${a.status}</i>${liveAgentActions(p, id, a)}</span>`
    }).join('')
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}
