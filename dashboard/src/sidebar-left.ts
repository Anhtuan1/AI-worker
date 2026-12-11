// dashboard/src/sidebar-left.ts
import type { DashboardState } from './state.js'
import type { AgentId } from '../../packages/shared/src/types.js'

const AGENT_COLORS: Record<AgentId, string> = {
  pm: '#00ff88', po: '#a855f7', planner: '#00ccff',
  coder: '#0088ff', reviewer: '#ff6600', reporter: '#a855f7',
}
const AGENT_EMOJIS: Record<AgentId, string> = {
  pm: '📋', po: '🎯', planner: '🧠',
  coder: '⚡', reviewer: '🔍', reporter: '📝',
}

const SOURCE_ICON: Record<string, string> = { github: '🐙', jira: '📌', figma: '🎨', slack: '💬' }

const MOCK_HISTORY = [
  { title: 'Build auth module', time: 'Today 14:32', status: 'done' },
  { title: 'Generate API report', time: 'Today 11:05', status: 'done' },
  { title: 'Video script gen',   time: 'Yesterday',   status: 'fail' },
]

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
    onDecide: (id: string, decision: 'approve' | 'reject') => void = () => {}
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
        <h4>Workers</h4>
        ${agents.map(([id, a]) => {
          const color = AGENT_COLORS[id as AgentId]
          const emoji = AGENT_EMOJIS[id as AgentId]
          return `
            <div class="worker-item ${a.status}" data-agent="${id}">
              <div class="worker-dot dot-${dotClass(a.status)}"></div>
              <div style="flex:1;overflow:hidden">
                <div class="worker-name">${emoji} ${id.charAt(0).toUpperCase() + id.slice(1)}</div>
                <div class="worker-model" style="color:${color}66">${a.status}</div>
              </div>
            </div>
          `
        }).join('') || '<div class="text-dim" style="font-size:9px;padding:4px 7px">No pipeline running</div>'}
        <div class="worker-item" style="border:1px dashed var(--border);color:var(--text-dim);font-size:10px;cursor:pointer">
          <span>＋</span> Add Worker
        </div>
      </div>

      <!-- Questions -->
      <div class="sidebar-section" style="cursor:pointer" id="questions-toggle">
        <h4 style="display:flex;align-items:center">
          Questions
          <span class="question-badge ${qCount === 0 ? 'hidden' : ''}">${qCount}</span>
        </h4>
        ${qCount > 0 ? `<div class="text-orange" style="font-size:9px">${qCount} pending — click to answer</div>` : '<div class="text-dim" style="font-size:9px">No pending questions</div>'}
      </div>

      <!-- Approvals: external writes waiting for a person -->
      ${state.approvals.length ? `
      <div class="sidebar-section">
        <h4 style="display:flex;align-items:center">
          Approvals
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
            <div class="integration-item ${i.connected ? 'connected' : ''}"
                 title="${escapeHtml(i.connected ? 'API connected' + (i.webhookSecured ? ', webhook secured' : '') : 'Missing: ' + i.missing.join(', '))}">
              <div class="i-dot"></div>${escapeHtml(i.name)}
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Team notifications -->
      <div class="sidebar-section">
        <h4 style="display:flex;align-items:center">
          Team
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
        `).join('') || '<div class="text-dim" style="font-size:9px">No team activity yet</div>'}
      </div>

      <!-- History label -->
      <div class="sidebar-section" style="flex-shrink:0">
        <h4>History</h4>
      </div>

      <!-- History list -->
      <div class="history-list">
        ${MOCK_HISTORY.map((h) => `
          <div class="history-item">
            <div class="history-title">${h.title}</div>
            <div class="history-time">${h.time}</div>
            <span class="hbadge hbadge-${h.status === 'done' ? 'done' : 'fail'}">
              ${h.status === 'done' ? '✓ done' : '✗ failed'}
            </span>
          </div>
        `).join('')}
      </div>
    `

    // Click handlers
    this.el.querySelectorAll('.worker-item[data-agent]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-agent') as AgentId
        this.onSelectAgent(id)
      })
    })
    this.el.querySelector('#questions-toggle')?.addEventListener('click', this.onShowQuestions)
    this.el.querySelector('#notif-read')?.addEventListener('click', this.onMarkRead)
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
