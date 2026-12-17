// dashboard/src/sidebar-left.ts
import type { DashboardState } from './state.js'
import { runBadge } from './api.js'
import { colorOf, emojiOf, nameOf } from './agent-style.js'
import type { AgentId } from '../../packages/shared/src/types.js'
import { liveAgentActions, type AgentAct } from './agent-controls.js'

const SOURCE_ICON: Record<string, string> = { github: '🐙', jira: '📌', figma: '🎨', slack: '💬' }

export class SidebarLeft {
  private el: HTMLElement
  private onShowQuestions: () => void
  private onSelectAgent: (id: AgentId) => void
  private onMarkRead: () => void
  private onDecide: (id: string, decision: 'approve' | 'reject') => void

  constructor(
    el: HTMLElement,
    state: DashboardState,
    onShowQuestions: () => void,
    onSelectAgent: (id: AgentId) => void,
    onMarkRead: () => void = () => {},
    onDecide: (id: string, decision: 'approve' | 'reject') => void = () => {},
    private onOpenRun: (project: string, id: string) => void = () => {},
    private onControl: (id: AgentId, act: AgentAct) => void = () => {},
  ) {
    this.el = el
    this.onShowQuestions = onShowQuestions
    this.onSelectAgent = onSelectAgent
    this.onMarkRead = onMarkRead
    this.onDecide = onDecide
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  private render(state: DashboardState): void {
    const agents = state.pipeline ? Object.entries(state.pipeline.agents) : []
    const qCount = state.pendingQuestions.length
    const unread = state.notifications.filter((n) => !n.readAt).length
    const integrations = state.integrations.length
      ? state.integrations
      : [{ id: 'github', name: 'GitHub', connected: false, webhookSecured: false, missing: [] }]

    this.el.innerHTML = `
      <!-- Workers -->
      <div class="sidebar-section">
        <h4>Team</h4>
        ${agents.map(([id, a]) => {
          const color = colorOf(id, a)
          const emoji = escapeHtml(emojiOf(id, a))
          const acts = state.pipeline ? liveAgentActions(state.pipeline, id, a) : ''
          return `
            <div class="worker-item ${a.status}" data-agent="${id}">
              <div class="worker-dot dot-${dotClass(a.status)}"></div>
              <div style="flex:1;min-width:0">
                <div class="worker-name">${emoji} ${escapeHtml(nameOf(id, a))}</div>
                <div class="worker-model" style="color:${color}66">${a.status}</div>
                ${acts ? `<div class="worker-acts">${acts}</div>` : ''}
              </div>
            </div>
          `
        }).join('') || '<div class="text-dim" style="font-size:9px;padding:4px 7px">Nothing running</div>'}
      </div>

      <!-- Questions -->
      <div class="sidebar-section" style="cursor:pointer" id="questions-toggle">
        <h4 style="display:flex;align-items:center">
          Questions
          <span class="question-badge ${qCount === 0 ? 'hidden' : ''}">${qCount}</span>
        </h4>
        ${qCount > 0 ? `<div class="text-orange" style="font-size:9px">${qCount} pending — click to answer</div>` : '<div class="text-dim" style="font-size:9px">No questions</div>'}
      </div>

      <!-- Approvals: external writes waiting for a person -->
      ${state.approvals.length ? `
      <div class="sidebar-section">
        <h4 style="display:flex;align-items:center">
          Waiting for approval
          <span class="question-badge">${state.approvals.length}</span>
        </h4>
        ${state.approvals.map((a) => `
          <div class="history-item">
            <div class="history-title">${escapeHtml(a.summary)}</div>
            <div class="history-time">${escapeHtml(a.tool)}${a.requestedBy ? ' · ' + escapeHtml(a.requestedBy) : ''} · ${new Date(a.createdAt).toLocaleTimeString()}</div>
            <div style="display:flex;gap:6px;margin-top:4px">
              <span class="hbadge hbadge-done" style="cursor:pointer" data-approve="${escapeHtml(a.id)}">✓ approve</span>
              <span class="hbadge hbadge-fail" style="cursor:pointer" data-reject="${escapeHtml(a.id)}">✗ reject</span>
            </div>
          </div>
        `).join('')}
      </div>` : ''}

      <!-- Integrations -->
      <div class="sidebar-section">
        <h4>Integrations</h4>
        <div class="integration-grid">
          ${integrations.map((i) => `
            <button type="button" class="integration-item ${i.connected ? 'connected' : ''}" data-int="${escapeHtml(i.id)}"
                 title="${escapeHtml(i.connected ? 'Connected' + (i.webhookSecured ? ', webhook secured' : '') + '. Click to manage.' : 'Not connected. Click to add ' + (i.missing.join(', ') || 'credentials'))}">
              <div class="i-dot"></div>${escapeHtml(i.name)}
            </button>
          `).join('')}
        </div>
      </div>

      <!-- Team notifications -->
      <div class="sidebar-section">
        <h4 style="display:flex;align-items:center">
          Group
          <span class="question-badge ${unread === 0 ? 'hidden' : ''}">${unread}</span>
          ${unread ? '<span id="notif-read" class="text-dim" style="margin-left:auto;font-size:9px;cursor:pointer">mark read</span>' : ''}
        </h4>
        ${state.notifications.slice(0, 6).map((n) => `
          <div class="history-item" style="${n.readAt ? 'opacity:.55' : ''}">
            <div class="history-title">${SOURCE_ICON[n.source] ?? '•'} ${n.url && /^https:\/\//.test(n.url)
              ? `<a href="${escapeHtml(n.url)}" target="_blank" rel="noopener" style="color:inherit">${escapeHtml(n.title)}</a>`
              : escapeHtml(n.title)}</div>
            ${n.detail ? `<div class="history-time">${escapeHtml(n.detail)}</div>` : ''}
            <div class="history-time">${new Date(n.createdAt).toLocaleTimeString()}</div>
          </div>
        `).join('') || '<div class="text-dim" style="font-size:9px">No activity yet</div>'}
      </div>

      <!-- History label -->
      <div class="sidebar-section" style="flex-shrink:0">
        <h4>Run history</h4>
      </div>

      <!-- History list -->
      <div class="history-list">
        ${state.runs.slice(0, 12).map((r) => {
          const b = runBadge(r)
          return `
          <button class="history-item hist-link" data-hist="${escapeHtml(r.id)}" data-hist-project="${escapeHtml(r.project)}">
            <div class="history-title">${escapeHtml((r.task || r.trade).slice(0, 70))}</div>
            <div class="history-time">${escapeHtml(r.project)} · ${new Date(r.startedAt).toLocaleString('en-GB')}</div>
            <span class="wb-badge ${b.cls}">${b.text}</span>
          </button>`
        }).join('') || '<div class="text-dim" style="font-size:11px;padding:0 10px">None yet</div>'}
      </div>
    `

    // Click handlers
    this.el.querySelectorAll('.worker-item[data-agent]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')
        if (act?.dataset.act && act.dataset.agent) {
          e.preventDefault()
          e.stopPropagation()
          this.onControl(act.dataset.agent as AgentId, act.dataset.act as AgentAct)
          return
        }
        const id = el.getAttribute('data-agent') as AgentId
        this.onSelectAgent(id)
      })
    })
    this.el.querySelectorAll<HTMLElement>('[data-hist]').forEach((el) =>
      el.addEventListener('click', () => this.onOpenRun(el.dataset.histProject!, el.dataset.hist!)))
    this.el.querySelector('#questions-toggle')?.addEventListener('click', this.onShowQuestions)
    this.el.querySelector('#notif-read')?.addEventListener('click', this.onMarkRead)
    this.el.querySelectorAll<HTMLElement>('[data-int]').forEach((el) =>
      el.addEventListener('click', () => {
        sessionStorage.setItem('aiw.scroll', 'integrations')
        if (location.hash === '#/settings') window.dispatchEvent(new CustomEvent('aiw-open-integrations'))
        else location.hash = '#/settings'
      }))
    this.el.querySelectorAll<HTMLElement>('[data-approve]').forEach((el) =>
      el.addEventListener('click', () => this.onDecide(el.dataset.approve!, 'approve')))
    this.el.querySelectorAll<HTMLElement>('[data-reject]').forEach((el) =>
      el.addEventListener('click', () => this.onDecide(el.dataset.reject!, 'reject')))
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

function dotClass(status: string): string {
  if (status === 'running') return 'green'
  if (status === 'waiting') return 'blue'
  if (status === 'done')    return 'gray'
  if (status === 'error')   return 'orange'
  return 'gray'
}
