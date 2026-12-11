// dashboard/src/main.ts
import { WsClient } from './ws-client.js'
import { DashboardState } from './state.js'
import { Topbar } from './topbar.js'
import { Canvas } from './canvas.js'
import { TerminalPanels } from './terminal-panels.js'
import { SidebarLeft } from './sidebar-left.js'
import { SidebarRight } from './sidebar-right.js'
import { QuestionPanel } from './question-panel.js'
import type { AgentId, PendingQuestion } from '../../../packages/shared/src/types.js'

// ---- Determine WS URL ----
const wsPort = new URLSearchParams(window.location.search).get('port') ?? window.location.port ?? '4000'
const wsUrl = `ws://${window.location.hostname}:${wsPort}`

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
  (id: AgentId) => state.update({ selectedAgent: id })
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

// ---- Connect ----
ws.connect()

console.log(`⚡ AI-Worker Dashboard connected to ${wsUrl}`)
