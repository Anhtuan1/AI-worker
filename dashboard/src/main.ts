// dashboard/src/main.ts
import { WsClient } from './ws-client.js'
import { DashboardState } from './state.js'
import { Topbar } from './topbar.js'
import { Canvas } from './canvas.js'
import { TerminalPanels } from './terminal-panels.js'
import { SidebarLeft } from './sidebar-left.js'
import { SidebarRight } from './sidebar-right.js'
import { QuestionPanel } from './question-panel.js'
import type { AgentId, PendingQuestion, TeamNotification, IntegrationStatus, ApprovalRequest } from '../../packages/shared/src/types.js'

// ---- Determine WS URL ----
const wsPort = new URLSearchParams(window.location.search).get('port') ?? window.location.port ?? '4000'
const wsUrl = `ws://${window.location.hostname}:${wsPort}`
const apiBase = `${window.location.protocol}//${window.location.hostname}:${wsPort}`

const ws = new WsClient(wsUrl)
const state = new DashboardState()

// ---- Mount components ----
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _topbar        = new Topbar(document.getElementById('topbar')!, state, ws)
const questionPanel  = new QuestionPanel(document.getElementById('question-panel')!, state, ws)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _sidebarLeft   = new SidebarLeft(
  document.getElementById('sidebar-left')!, state,
  () => questionPanel.toggle(),
  (id: AgentId) => state.update({ selectedAgent: id }),
  () => {
    fetch(`${apiBase}/api/notifications/read`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }).catch(() => {})
    state.markNotificationsRead(null)
  },
  (id: string, decision: 'approve' | 'reject') => {
    const label = decision === 'approve' ? 'Approve and run this now?' : 'Reject this request?'
    if (!confirm(label)) return
    fetch(`${apiBase}/api/approvals/${encodeURIComponent(id)}/${decision}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    })
      .then(async (r) => {
        const body = await r.json() as ApprovalRequest & { error?: string }
        if (!r.ok) alert(body.error ?? 'Request failed')
        else if (body.status === 'failed') alert(`Ran but failed: ${body.result ?? ''}`)
      })
      .catch(() => alert('Server unreachable'))
      .finally(loadApprovals)
  }
)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _canvas = new Canvas(
  document.getElementById('canvas')!,
  state,
  (id: AgentId) => state.update({ selectedAgent: id })
)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _terminalPanels = new TerminalPanels(document.getElementById('terminal-panels')!, state)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _sidebarRight  = new SidebarRight(document.getElementById('sidebar-right')!, state)

// ---- Canvas toolbar tabs ----
document.getElementById('canvas-toolbar')!.innerHTML = `
  <div class="canvas-tab active" data-tab="canvas">Canvas</div>
  <div class="canvas-tab" data-tab="logs">Logs</div>
  <div class="canvas-tab" data-tab="output">Output</div>
`
document.querySelectorAll('.canvas-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.canvas-tab').forEach((t) => t.classList.remove('active'))
    tab.classList.add('active')
  })
})

// ---- Wire WebSocket events to state ----
ws.on('init', (msg: any) => {
  state.update({ pipeline: msg.state })
})

ws.on('log', (msg: any) => {
  state.appendLog(msg.agentId as AgentId, msg.line)
})

ws.on('agentStatus', (msg: any) => {
  state.setAgentStatus(msg.agentId as AgentId, msg.status)
})

ws.on('pipelineStatus', (msg: any) => {
  if (state.pipeline) {
    state.pipeline.status = msg.status
    state.update({})
  }
})

ws.on('done', (msg: any) => {
  if (state.pipeline) {
    state.pipeline.status = 'done'
    state.update({})
  }
})

ws.on('error', (msg: any) => {
  if (state.pipeline) {
    state.pipeline.status = 'error'
    state.update({})
  }
})

ws.on('question', (msg: any) => {
  state.addQuestion(msg.question as PendingQuestion)
  questionPanel.show()
})

ws.on('questionAnswered', (msg: any) => {
  state.removeQuestion((msg as any).id)
})

ws.on('notification', (msg: any) => {
  state.addNotification(msg.notification as TeamNotification)
})

ws.on('notificationsRead', (msg: any) => {
  state.markNotificationsRead(msg.id ?? null)
})

// ---- Initial REST data ----
Promise.all([
  fetch(`${apiBase}/api/integrations`).then((r) => r.json() as Promise<IntegrationStatus[]>),
  fetch(`${apiBase}/api/notifications?limit=20`).then((r) => r.json() as Promise<TeamNotification[]>),
]).then(([integrations, notifications]) => {
  state.update({ integrations, notifications })
}).catch(() => { /* server without Plan 3 endpoints — keep defaults */ })

ws.on('approval', () => loadApprovals())

// Approval requests come from the MCP server process (separate from this server), so poll
function loadApprovals(): void {
  fetch(`${apiBase}/api/approvals`)
    .then((r) => r.json() as Promise<ApprovalRequest[]>)
    .then((approvals) => {
      const same = approvals.length === state.approvals.length && approvals.every((a, i) => a.id === state.approvals[i]?.id)
      if (!same) state.update({ approvals })
    })
    .catch(() => {})
}
loadApprovals()
setInterval(loadApprovals, 5000)

// ---- Connect ----
ws.connect()

console.log(`⚡ AI-Worker Dashboard connected to ${wsUrl}`)
