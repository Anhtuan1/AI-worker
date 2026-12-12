// dashboard/src/main.ts
import { WsClient } from './ws-client.js'
import { DashboardState } from './state.js'
import { Topbar } from './topbar.js'
import { Canvas } from './canvas.js'
import { TerminalPanels } from './terminal-panels.js'
import { SidebarLeft } from './sidebar-left.js'
import { SidebarRight } from './sidebar-right.js'
import { QuestionPanel } from './question-panel.js'
import { Results } from './results.js'
import { TaskForm } from './task-form.js'
import { Projects } from './projects.js'
import { Home } from './home.js'
import { Wizard } from './wizard.js'
import { WorkflowPanel } from './workflow-panel.js'
import { SettingsTab } from './settings-tab.js'
import { SkillsTab } from './skills-tab.js'
import { AgentsTab } from './agents-tab.js'
import { apiBase, api, esc, type ControlProject, type QueueItem, type Settings } from './api.js'
import { colorOf } from './agent-style.js'
import type { AgentId, PendingQuestion, PipelineState, TeamNotification, IntegrationStatus, ApprovalRequest } from '../../packages/shared/src/types.js'

// ---- Determine WS URL ----
const wsPort = new URLSearchParams(window.location.search).get('port')
const wsUrl = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${wsPort ? `${window.location.hostname}:${wsPort}` : window.location.host}`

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
  },
  (project: string, id: string) => openRun(project, id)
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

// ---- Views ----
// Home (project cards) → a project workspace (team, tasks, live run, results, backlog, settings).
// The library (agent templates, skills) and global settings are separate.
const PROJECT_TABS = [['team', '👥 Team'], ['task', '✍️ New task'], ['watch', '📺 Live'], ['results', '📦 Results'], ['backlog', '💡 Backlog'], ['psettings', '⚙️ Project settings']] as const
const GLOBAL_TABS = [['agents', '📚 Agent library'], ['skills', '🧩 Skill'], ['settings', '⚙ Settings']] as const
const ALL = ['home', 'wizard', ...PROJECT_TABS.map((t) => t[0]), ...GLOBAL_TABS.map((t) => t[0])] as const
type Tab = typeof ALL[number]
const route: { project: string | null; tab: Tab } = { project: null, tab: 'home' }
let projectList: ControlProject[] = []
const toolbar = document.getElementById('canvas-toolbar')!
const appEl = document.getElementById('app')!

let queue: QueueItem[] = []
let settings: Pick<Settings, 'autopilot' | 'maxParallel'> = { autopilot: true, maxParallel: 2 }
const taskForm = new TaskForm(document.getElementById('tab-task')!, () => go(route.project, 'watch'))
const reloadProjects = () => {
  void api<{ projects: ControlProject[]; settings: Settings }>('/api/control').then((c) => { settings = c.settings; projectList = c.projects; renderExtra(); renderNav() }).catch(() => {})
  if (route.tab === 'home') void home.load()
}
const giveTask = (project: string, trade: string, text: string) => { void go(project, 'task').then(() => taskForm.prefill(project, trade, text)) }
const home = new Home(document.getElementById('tab-home')!, (name) => void go(name, 'team'), () => void go(null, 'wizard'))
const wizard = new Wizard(document.getElementById('tab-wizard')!, (name, tab) => { reloadProjects(); void go(name, tab) }, () => void go(null, 'home'))
const backlog = new Projects(document.getElementById('tab-backlog')!, reloadProjects, (p, id) => openRun(p, id), giveTask)
const projectSettings = new Projects(document.getElementById('tab-psettings')!, reloadProjects, (p, id) => openRun(p, id), giveTask)
projectSettings.onRemoved = () => { reloadProjects(); void go(null, 'home') }
const skillsTab = new SkillsTab(document.getElementById('tab-skills')!)
const agentsTab = new AgentsTab(document.getElementById('tab-agents')!, () => reloadProjects())
const settingsTab = new SettingsTab(document.getElementById('tab-settings')!, (s) => { settings = s; renderExtra() })
const results = new Results(document.getElementById('tab-results')!, (runs) => state.update({ runs }),
  (project) => projectList.find((p) => p.name === project)?.deploy ?? null,
  (r) => giveTask(r.project, r.trade, `\n\n---\nFollow-up to run ${r.id} (${r.verdict === 'approved' ? 'reviewer approved' : r.verdict === 'rejected' ? 'reviewer rejected' : r.status}). Previous task: ${r.task.split('\n')[0].slice(0, 300)}\nRead that run's results and review notes in .ai-worker/output/${r.id}/ before starting.`))
let teamFor = ''
let lastProject: string | null = null
let currentTab: Tab = 'home'

function renderNav(): void {
  const p = route.project
  const glob = GLOBAL_TABS.map(([id, label]) => { const [ic, ...rest] = label.split(' '); return `<button class="canvas-tab ${p ? 'icon' : 'g'} ${route.tab === id ? 'active' : ''}" data-tab="${id}" title="${label}"><span class="tab-ic">${ic}</span>${p ? '' : `<span class="g-lb">${rest.join(' ')}</span>`}</button>` }).join('')
  toolbar.innerHTML = p
    ? `<button class="nav-back" data-home title="All projects">← Projects</button>
       <select id="nav-project" title="Switch project">${projectList.map((x) => `<option ${x.name === p ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}<option value="">＋ New project…</option></select>
       <span class="nav-tabs">${PROJECT_TABS.map(([id, label]) => { const [ic, ...rest] = label.split(' '); return `<button class="canvas-tab ${route.tab === id ? 'active' : ''}" data-tab="${id}"><span class="tab-ic">${ic}</span><span class="tab-lb">${rest.join(' ')}</span><span class="tab-count" id="count-${id}"></span></button>` }).join('')}</span>
       <span class="nav-global">${glob}</span>`
    : `<button class="canvas-tab ${route.tab === 'home' || route.tab === 'wizard' ? 'active' : ''}" data-home>🏠 Projects</button>${lastProject && projectList.some((x) => x.name === lastProject) && route.tab !== 'home' && route.tab !== 'wizard' ? `<button class="canvas-tab" data-back-project>← ${esc(lastProject)}</button>` : ''}<span class="nav-global">${glob}</span>`
  renderSwitcher(); renderExtra()
}
toolbar.addEventListener('click', (e) => {
  const t = e.target as HTMLElement
  if (t.closest('[data-home]')) { void go(null, 'home'); return }
  if (t.closest('[data-back-project]')) { void go(lastProject, 'team'); return }
  const tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined
  if (!tab) return
  void go(GLOBAL_TABS.some(([id]) => id === tab) ? null : route.project, tab)
})
toolbar.addEventListener('change', (e) => {
  const t = e.target as HTMLSelectElement
  if (t.id === 'nav-project') void (t.value ? go(t.value, route.tab === 'home' ? 'team' : route.tab) : go(null, 'wizard'))
})

/** Open a view: a project's tab, or a global page. Kept in the URL (#/p/<project>/<tab>). */
async function go(project: string | null, tab: Tab, fromUrl = false): Promise<void> {
  if (PROJECT_TABS.some(([id]) => id === tab) && !project) { project = route.project ?? projectList[0]?.name ?? null; if (!project) tab = 'home' }
  const changed = project !== route.project
  route.project = PROJECT_TABS.some(([id]) => id === tab) ? project : null
  route.tab = tab
  currentTab = tab
  if (route.project) lastProject = route.project
  const hash = route.project ? `#/p/${encodeURIComponent(route.project)}/${tab}` : `#/${tab === 'home' ? '' : tab}`
  // Each move is a browser history entry, so Back/Forward work; a move made from the URL itself adds none
  if (location.hash !== hash) { if (fromUrl || !location.hash) history.replaceState(null, '', hash); else history.pushState(null, '', hash) }
  appEl.dataset.tab = tab
  for (const id of ALL) document.getElementById(`tab-${id}`)?.classList.toggle('active', id === tab)
  if (!projectList.length || changed) { try { const c = await api<{ projects: ControlProject[]; settings: Settings }>('/api/control'); projectList = c.projects; settings = c.settings } catch { /* offline */ } }
  renderNav()
  const p = projectList.find((x) => x.name === route.project)
  if (changed) { results.setProject(route.project); void taskForm.setProject(route.project) }
  if (tab === 'home') void home.load()
  if (tab === 'wizard') void wizard.start()
  if (tab === 'team' && p && (teamFor !== p.name || changed)) mountTeam(p)
  if (tab === 'team' && p && teamFor === p.name && !changed) team?.load()
  if (tab === 'task' && !changed) void taskForm.setProject(route.project)
  if (tab === 'results') void results.refresh()
  if (tab === 'backlog' && p) void backlog.focus(p.name, ['backlog'])
  if (tab === 'psettings' && p) void projectSettings.focus(p.name, ['auto', 'rules', 'workflow'])
  if (tab === 'settings') void settingsTab.load()
  if (tab === 'skills') void skillsTab.load()
  if (tab === 'agents') void agentsTab.load()
  if (tab === 'watch') state.update({}) // the canvas needs its real size to lay out
}
const showTab = (tab: Tab) => void go(route.project, tab)

let team: WorkflowPanel | null = null
function mountTeam(p: ControlProject): void {
  teamFor = p.name
  const el = document.getElementById('tab-team')!
  el.replaceChildren()
  const box = document.createElement('div')
  box.className = 'team-view'
  el.append(box)
  team = new WorkflowPanel(box, p, () => reloadProjects(), (trade, text) => giveTask(p.name, trade, text), {
    mode: 'team', onAssigned: (started) => { if (started) setTimeout(() => void go(p.name, 'watch'), 600) },
  })
}
function openRun(project: string, id: string): void { void go(project, 'results').then(() => results.open(project, id)) }

// Go where the URL says: on load, on Back/Forward, and when a link or the address bar changes the hash
function fromUrl(): void {
  const m = /^#\/p\/([^/]+)\/(\w+)/.exec(location.hash) ?? /^#\/(\w+)/.exec(location.hash)
  if (m && m.length === 3) void go(decodeURIComponent(m[1]), (ALL.includes(m[2] as Tab) ? m[2] : 'team') as Tab, true)
  else if (m && ALL.includes(m[1] as Tab)) void go(null, m[1] as Tab, true)
  else void go(null, projectList.length ? 'home' : 'wizard', true)
}
window.addEventListener('popstate', fromUrl)
window.addEventListener('hashchange', fromUrl)
void api<{ projects: ControlProject[]; settings: Settings }>('/api/control').then((c) => { projectList = c.projects; settings = c.settings }).catch(() => {}).finally(fromUrl)
void results.refresh()
setInterval(() => void results.refresh(), 5000)

// ---- Several runs at once: each queue item streams its own engine (runKey) ----
const pipelines = new Map<string, PipelineState>()
let watched = ''
const switcher = document.getElementById('run-switch')!
const logPane = document.getElementById('tab-logs')!

function watch(key: string): void {
  const p = pipelines.get(key)
  if (!p) return
  watched = key
  ws.runKey = key || undefined
  state.update({ pipeline: p, selectedAgent: null })
  logPane.replaceChildren()
  Object.entries(p.agents).flatMap(([id, a]) => a.logs.map((l) => [id, l] as const))
    .sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, l]) => logRow(id, l))
  renderSwitcher()
}

function renderSwitcher(): void {
  const live = [...pipelines.entries()].filter(([, p]) => ['running', 'paused'].includes(p.status))
  const shown = [...pipelines.entries()].filter(([k, p]) => k === watched || ['running', 'paused'].includes(p.status))
  switcher.innerHTML = shown.length > 1 || live.length
    ? `<span class="wb-note">Watching:</span>${shown.map(([k, p]) => {
      const q = queue.find((x) => x.id === k)
      return `<button class="rs-chip ${k === watched ? 'active' : ''}" data-watch="${esc(k)}"><i class="dot ${['running', 'paused'].includes(p.status) ? 'run' : ''}"></i>${esc(q?.project ?? '')} · ${esc((p.task ?? '').split('\n')[0].slice(0, 50))}</button>`
    }).join('')}`
    : ''
  const count = document.getElementById('count-watch')
  if (count) count.textContent = live.length ? ` ${live.length}` : ''
}
switcher.addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('[data-watch]')?.dataset.watch
  if (k !== undefined) watch(k)
})

function logRow(agentId: string, line: string): void {
  const row = document.createElement('div')
  row.className = 'log-row'
  const b = document.createElement('b')
  b.textContent = agentId
  b.style.color = colorOf(agentId, state.pipeline?.agents[agentId])
  row.append(b, line)
  const follow = logPane.scrollHeight - logPane.scrollTop - logPane.clientHeight < 60
  logPane.append(row)
  if (follow) logPane.scrollTop = logPane.scrollHeight
}

const keyOf = (msg: any) => String(msg.runKey ?? '')
const live = (p?: PipelineState) => !!p && ['running', 'paused'].includes(p.status)
const watchedIsIdle = () => !live(pipelines.get(watched))

ws.on('init', (msg: any) => {
  const key = keyOf(msg)
  const s = msg.state as PipelineState
  pipelines.set(key, s)
  // Follow a new run when nothing else is being watched live
  if (key === watched || watchedIsIdle()) {
    const fresh = state.pipeline?.id !== s.id
    watch(key)
    if (fresh && live(s) && (currentTab === 'task' || currentTab === 'team')) showTab('watch')
  } else renderSwitcher()
})

ws.on('log', (msg: any) => {
  const p = pipelines.get(keyOf(msg))
  p?.agents[msg.agentId]?.logs.push(msg.line)
  if (keyOf(msg) === watched) { state.update({}); logRow(msg.agentId, msg.line) }
})

ws.on('agentStatus', (msg: any) => {
  const p = pipelines.get(keyOf(msg))
  if (p?.agents[msg.agentId]) p.agents[msg.agentId].status = msg.status
  if (keyOf(msg) === watched) state.update({})
})

ws.on('pipelineStatus', (msg: any) => {
  const p = pipelines.get(keyOf(msg))
  if (p) p.status = msg.status
  if (keyOf(msg) === watched) state.update({})
  renderSwitcher()
})

const ended = (msg: any, status: 'done' | 'error') => {
  const key = keyOf(msg)
  const p = pipelines.get(key)
  if (p) p.status = status
  if (status === 'error' && msg.agentId && key === watched) logRow(msg.agentId, msg.error)
  if (key === watched) state.update({})
  void results.refresh()
  // Move to another live run, or show the result when everything is quiet
  setTimeout(() => {
    const next = [...pipelines.entries()].find(([, x]) => live(x))
    if (next && key === watched) watch(next[0])
    else if (!next && currentTab === 'watch' && key === watched) { showTab('results'); void results.openLatest() }
    renderSwitcher()
  }, 1500)
}
ws.on('done', (msg: any) => ended(msg, 'done'))
ws.on('error', (msg: any) => ended(msg, 'error'))

// ---- Queue, projects, settings pushed by the server ----
function setQueue(items: QueueItem[]): void {
  queue = items
  taskForm.setQueue(items)
  home.setQueue(items)
  renderSwitcher()
  renderExtra()
}
ws.on('queue', (msg: any) => setQueue(msg.items as QueueItem[]))
const loadQueue = () => api<QueueItem[]>('/api/queue').then(setQueue).catch(() => {})
void loadQueue()

let projectTimer: number | undefined
ws.on('project', (msg: any) => {
  clearTimeout(projectTimer)
  projectTimer = window.setTimeout(() => {
    if (route.tab === 'backlog') void backlog.refresh(msg.project)
    if (route.tab === 'psettings') void projectSettings.refresh(msg.project)
    if (route.tab === 'home') void home.load()
  }, 400)
})
ws.on('settings', (msg: any) => { settings = msg.settings; renderExtra() })

const QDONE: Record<string, string> = { done: 'done', failed: 'failed', cancelled: 'stopped', skipped: 'skipped' }
ws.on('queueFinished', (msg: any) => {
  const it = msg.item as QueueItem
  const what = it.kind === 'deploy' ? 'Deploy' : it.trade === 'po' ? 'PO proposal' : (it.task ?? '').split('\n')[0].slice(0, 80)
  const verdict = it.verdict === 'rejected' ? ' (reviewer rejected)' : it.verdict === 'approved' && it.kind === 'task' && it.trade !== 'po' ? ' (reviewer approved)' : ''
  notify(`${it.project}: ${QDONE[it.status] ?? it.status}${verdict}`, what)
  if (route.project === it.project && route.tab === 'backlog') void backlog.refresh(it.project)
  if (route.project === it.project && route.tab === 'team') team?.load() // an agent may have learned a skill
})

function notify(title: string, body: string): void {
  if (!('Notification' in window) || Notification.permission !== 'granted' || document.hasFocus()) return
  const n = new Notification(title, { body, tag: title })
  n.onclick = () => { window.focus(); n.close() }
}

// Top bar: how many run, what waits for the owner, and the master always-on switch
function renderExtra(): void {
  const el = document.getElementById('tb-extra')
  if (!el) return
  const running = queue.filter((q) => q.status === 'running').length
  const waiting = queue.filter((q) => q.status === 'waiting').length
  el.innerHTML = `
    ${running ? `<span class="wb-badge run" title="Running / maximum">● ${running}/${settings.maxParallel} running</span>` : ''}
    ${waiting ? `<button class="wb-badge warn tb-wait" data-goto="task" title="Tasks waiting for your approval">⏳ ${waiting} to approve</button>` : ''}
    <label class="switch sm" title="Master always-on switch (all projects)"><input type="checkbox" id="tb-auto" ${settings.autopilot ? 'checked' : ''}><span></span></label><span class="tb-auto-label">∞ Always-on</span>`
  document.title = `${waiting ? `(${waiting}) ` : ''}${running ? '● ' : ''}AI-Worker`
  const c = document.getElementById('count-task')
  const mine = queue.filter((q) => q.project === route.project && q.status === 'waiting').length
  if (c) c.textContent = mine ? ` ${mine}` : ''
}
state.subscribe(renderExtra)
document.getElementById('topbar')!.addEventListener('click', (e) => {
  const t = e.target as HTMLElement
  if (t.closest('[data-goto]')) { const w = queue.find((q) => q.status === 'waiting'); void go(w?.project ?? route.project, 'task') }
})
document.getElementById('topbar')!.addEventListener('change', async (e) => {
  const t = e.target as HTMLInputElement
  if (t.id !== 'tb-auto') return
  try { settings = await api<Settings>('/api/settings', { autopilot: t.checked }); renderExtra(); reloadProjects() } catch (err) { alert((err as Error).message) }
})

ws.on('question', (msg: any) => {
  state.addQuestion(msg.question as PendingQuestion)
  questionPanel.show()
  notify('An agent needs your answer', String(msg.question?.question ?? '').slice(0, 120))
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
