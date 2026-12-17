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
import { Shell } from './shell.js'
import { AgentComposer } from './agent-composer.js'
import { LiveControls } from './live-controls.js'
import { AgentThread } from './agent-thread.js'
import { mergeRoster } from './roster.js'
import { readLive, settledStatus, slimLive } from './live-snapshot.js'
import { LoopPage } from './loop-page.js'
import { FileEditors, fileIcon } from './editor.js'
import { reg, host, syncPlugins, applyTheme, applyPrefs, currentTheme, notify, prefs } from './ext.js'
import { registerSearch, registerExtensions, registerTerminal, registerPages, registerTasks, registerAI } from './core-views.js'
import { markdown } from './markdown.js'
import { registerStats } from './stats.js'
import { registerDiff, compareWithVersion, compareRefs, openCompare } from './diff.js'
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
  (project: string, id: string) => openRun(project, id),
  (id: AgentId, act) => controlAgent(id, act),
)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _canvas = new Canvas(
  document.getElementById('canvas')!,
  state,
  (id: AgentId) => state.update({ selectedAgent: id })
)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _agentThread = new AgentThread(document.getElementById('agent-thread')!, state, (text, to) => ws.say(text, to))
const _liveControls = new LiveControls(
  document.getElementById('live-controls')!,
  state,
  (id, act) => controlAgent(id, act),
)

function controlAgent(id: AgentId, act: 'pause' | 'resume' | 'skip'): void {
  if (act === 'resume') { ws.resume(); return }
  if (act === 'pause') { ws.pauseAgent(id); return }
  const name = state.pipeline?.agents[id]?.name || id
  if (!confirm(`Skip ${name}? This agent stops. The other agents continue.`)) return
  ws.skipAgent(id)
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _terminalPanels = new TerminalPanels(document.getElementById('terminal-panels')!, state)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _sidebarRight  = new SidebarRight(document.getElementById('sidebar-right')!, state)

// ---- Views ----
// Home (project cards) → a project workspace (team, tasks, live run, results, backlog, settings).
// The library (agent templates, skills) and global settings are separate.
const PROJECT_TABS = [['team', '👥 Team'], ['task', '✍️ New task'], ['watch', '📺 Live'], ['results', '📦 Results'], ['backlog', '💡 Backlog'], ['psettings', '⚙️ Project settings']] as const
const GLOBAL_TABS = [['loop', '∞ Improvement loop'], ['agents', '📚 Agent library'], ['skills', '🧩 Skill'], ['settings', '⚙ Settings']] as const
const ALL = ['home', 'wizard', ...PROJECT_TABS.map((t) => t[0]), ...GLOBAL_TABS.map((t) => t[0])] as const
type Tab = typeof ALL[number] | `file:${string}` | `ext:${string}`
const isDyn = (t: string) => t.startsWith('file:') || t.startsWith('ext:')
const validTab = (t: string): t is Tab => ALL.includes(t as typeof ALL[number]) || isDyn(t)
const route: { project: string | null; tab: Tab } = { project: null, tab: 'home' }
let projectList: ControlProject[] = []
const toolbar = document.getElementById('canvas-toolbar')!
const appEl = document.getElementById('app')!

let queue: QueueItem[] = []
let settings: Pick<Settings, 'autopilot' | 'maxParallel'> = { autopilot: true, maxParallel: 2 }
const taskForm = new TaskForm(document.getElementById('tab-task')!, () => go(route.project, 'watch'))
const reloadProjects = () => {
  void api<{ projects: ControlProject[]; settings: Settings }>('/api/control').then((c) => { settings = c.settings; projectList = c.projects; renderExtra(); renderNav(); reg.changed() }).catch(() => {})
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
const setAlwaysOn = async (on: boolean) => {
  try { settings = await api<Settings>('/api/settings', { autopilot: on }); renderExtra(); reloadProjects() } catch (err) { alert((err as Error).message) }
}
// The workbench (VS Code-like shell) around every view
// Core features register themselves like plugins do (search, extensions, terminal, preferences, shortcuts)
applyTheme(currentTheme()); applyPrefs()
registerSearch(); registerExtensions(); registerTerminal(); registerPages(); registerTasks(); registerAI(); registerDiff(); registerStats()
const canvasWrap = document.getElementById('canvas-wrap')!
const files = new FileEditors(canvasWrap, () => { shell.renderTabs(); shell.renderStatus(); if (route.tab.startsWith('file:')) shell.render() })
const fileTab = () => route.tab.startsWith('file:') && route.project ? { project: route.project, path: route.tab.slice(5) } : null
const shell = new Shell({
  go: (p, tab) => void go(p, (validTab(tab) ? tab : 'home') as Tab),
  openRun: (p, id) => openRun(p, id),
  toggleAlwaysOn: setAlwaysOn,
  reloadProjects: () => reloadProjects(),
  openFile: (p, path, line, col) => void go(p, `file:${path}`).then(() => { if (line) void files.show(p, path, line, col) }),
  closeFile: (p, path) => !prefs().confirmClose && files.isDirty(p, path) ? (files.forget(p, path), true) : files.close(p, path),
  isDirty: (p, path) => files.isDirty(p, path),
  cursorInfo: (p, path) => files.cursorInfo(p, path),
  saveActive: () => { const f = fileTab(); if (f) void files.save(FileEditors.key(f.project, f.path)) },
  saveAll: () => void files.saveAll(),
  revertActive: () => { const f = fileTab(); if (f && (!files.isDirty(f.project, f.path) || confirm('Discard your changes to this file?'))) void files.revert(FileEditors.key(f.project, f.path)) },
  symbols: (p, path) => files.symbols(p, path),
  forgetFile: (p, path) => { files.forget(p, path); for (const t of shell.openTabs()) if (t.project === p && (t.tab === `file:${path}` || t.tab.startsWith(`file:${path}/`))) shell.closeTab(`${p}|${t.tab}`, true) },
})
// What plugins can reach
host.go = (p, tab) => void go(p, (validTab(tab) ? tab : 'home') as Tab)
host.compareRefs = (p, path, left, right) => void compareRefs(p, path, left, right)
host.openFile = (p, path, line, col) => void go(p, `file:${path}`).then(() => { if (line) void files.show(p, path, line, col) })
host.currentProject = () => route.project ?? lastProject
host.projects = () => projectList.map((p) => ({ name: p.name, path: p.path }))
host.queue = () => queue
host.showSidebar = (id) => shell.showActivity(id, false)
host.showPanel = (id) => shell.showPanel(id)
host.quickPick = (items, placeholder) => shell.quickPick(items, placeholder)
host.giveTask = (p, text) => giveTask(p, projectList.find((x) => x.name === p)?.defaultTrade ?? 'software', text)
// AI in the editor
const needFile = () => { const f = fileTab(); if (!f) notify('Open a file first', 'warn', { source: 'AI' }); return f }
reg.command({ id: 'ai.edit', title: 'AI: Edit Selection with AI (inline)', key: 'Ctrl+I', run: () => { const f = needFile(); if (f) files.aiEdit(f.project, f.path) } })
reg.command({ id: 'ai.explain', title: 'AI: Explain Selection (or File)', key: 'Ctrl+Alt+E', run: () => {
  const f = needFile(); if (!f) return
  const s = files.selection(f.project, f.path); if (!s) return
  shell.showPanel('ai')
  reg.emit('ai:explain', { project: f.project, path: f.path, code: s.code, line1: s.line1, line2: s.line2 })
} })
reg.command({ id: 'ai.toTeam', title: 'AI: Give Selection to the Team as a Task', run: () => {
  const f = needFile(); if (!f) return
  const s = files.selection(f.project, f.path, false)
  const where = s && !s.empty ? `\`${f.path}\` lines ${s.line1}-${s.line2}:\n\`\`\`\n${s.code.slice(0, 6000)}\n\`\`\`` : `\`${f.path}\``
  host.giveTask(f.project, `About ${where}\n\nWhat to do: `)
} })
reg.command({ id: 'editor.gotoSymbol', title: 'Go to Symbol in Editor…', key: 'Ctrl+Shift+O', run: async () => {
  const f = needFile(); if (!f) return
  const syms = files.symbols(f.project, f.path)
  if (!syms.length) { notify('No functions, classes or headings found in this file', 'info'); return }
  const KIND: Record<string, string> = { class: '◆', interface: '◇', enum: '▤', trait: '◇', type: 'T', fn: 'ƒ', method: 'ƒ', sel: '#', '@': '@' } // same marks as the Outline
  const pick = await shell.quickPick(syms.map((x, i) => ({ id: String(i), label: `${'  '.repeat(x.depth)}${KIND[x.kind] ?? '•'} ${x.name}`, hint: `line ${x.line} · ${x.kind}` })), `Go to a symbol in ${f.path.split('/').pop()}`)
  if (pick !== null) void files.show(f.project, f.path, syms[+pick].line)
} })
reg.command({ id: 'file.compareHead', title: 'File: Compare with HEAD (last commit)', run: () => { const f = needFile(); if (f) void compareWithVersion(f.project, f.path, 'HEAD', 'HEAD (last commit)') } })
reg.command({ id: 'file.compareSaved', title: 'File: Compare Unsaved Changes with Saved File', run: async () => {
  const f = needFile(); if (!f) return
  const buf = files.selection(f.project, f.path)?.code ?? ''
  try {
    const disk = await api<{ content: string }>(`/api/projects/${encodeURIComponent(f.project)}/file?path=${encodeURIComponent(f.path)}`)
    openCompare({ project: f.project, path: f.path, left: { label: 'Saved file (on disk)', content: disk.content }, right: { label: 'Your unsaved edits', content: buf } })
  } catch (e) { notify((e as Error).message, 'error') }
} })
reg.command({ id: 'editor.format', title: 'Format Document (Prettier)', key: 'Shift+Alt+F', run: () => { const f = needFile(); if (f) void files.format(f.project, f.path) } })
reg.command({ id: 'terminal.new', title: 'Terminal: Create New Terminal', key: 'Ctrl+Shift+`', run: () => { shell.showPanel('shell'); reg.emit('terminal:new') } })
// Files changed outside the editor (replace across files, plugins): reload the clean ones, warn about edited ones
reg.on('files:changed', (d: { project: string; paths: string[] }) => {
  shell.refreshFiles(d.project)
  const dirty: string[] = []
  for (const path of d.paths) {
    for (const ed of [files, sideFiles]) { if (ed.isDirty(d.project, path)) dirty.push(path); else void ed.refreshIfClean(d.project, path) }
  }
  if (dirty.length) notify(`${dirty.length} changed file(s) have unsaved edits here and were not reloaded: ${[...new Set(dirty)].slice(0, 3).join(', ')}`, 'warn', { source: 'Editor' })
})

// ---- Second editor group (split right) ----
const sideGroup = document.getElementById('side-group')!
const sideSash = document.querySelector<HTMLElement>('[data-sash="side-group"]')!
const sideBody = sideGroup.querySelector<HTMLElement>('.sg-body')!
type SideTab = { project: string; path: string }
const sideTabs: SideTab[] = []
let side: SideTab | null = null // the active tab of the right group
const same = (a: SideTab, b: SideTab) => a.project === b.project && a.path === b.path
const drawSide = () => {
  sideGroup.querySelector('.sg-title')!.innerHTML = sideTabs.map((t, i) => {
    const dirty = sideFiles.isDirty(t.project, t.path)
    return `<span class="sg-tab ${side && same(t, side) ? 'on' : ''} ${dirty ? 'dirty' : ''}" draggable="true" data-sg="${i}" title="${esc(t.project)} › ${esc(t.path)}">${fileIcon(t.path)} ${esc(t.path.split('/').pop()!)}<button data-sg-close="${i}" title="Close">${dirty ? '●' : '×'}</button></span>`
  }).join('')
}
const sideFiles = new FileEditors(sideBody, drawSide)
async function openSide(project: string, path: string): Promise<void> {
  sideGroup.hidden = false; sideSash.hidden = false
  sideGroup.style.width = localStorage.getItem('aiw.sideW') ?? '45%'
  const t = { project, path }
  if (!sideTabs.some((x) => same(x, t))) sideTabs.push(t)
  const pane = await sideFiles.show(project, path)
  sideBody.querySelectorAll<HTMLElement>(':scope > .tab-pane').forEach((p) => p.classList.toggle('active', p === pane))
  side = t
  drawSide()
}
/** Close one tab of the right group (asks first when it has unsaved edits). The group hides when its last tab closes. */
function closeSideTab(t: SideTab): boolean {
  if (!sideFiles.close(t.project, t.path)) return false
  const i = sideTabs.findIndex((x) => same(x, t))
  if (i >= 0) sideTabs.splice(i, 1)
  if (side && same(side, t)) {
    side = null
    const next = sideTabs[Math.min(i, sideTabs.length - 1)]
    if (next) { void openSide(next.project, next.path); return true }
  }
  if (!sideTabs.length) { sideGroup.hidden = true; sideSash.hidden = true }
  drawSide()
  return true
}
function closeSide(): boolean {
  for (const t of [...sideTabs]) if (!closeSideTab(t)) return false
  side = null; sideGroup.hidden = true; sideSash.hidden = true
  return true
}
sideGroup.querySelector('.sg-title')!.addEventListener('click', (e) => {
  const el = e.target as HTMLElement
  const c = el.closest<HTMLElement>('[data-sg-close]')?.dataset.sgClose
  if (c !== undefined) { e.stopPropagation(); const t = sideTabs[+c]; if (t) closeSideTab(t); return }
  const i = el.closest<HTMLElement>('[data-sg]')?.dataset.sg
  if (i !== undefined) { const t = sideTabs[+i]; if (t) void openSide(t.project, t.path) }
})
// drag between the groups: main tab → right group (shell emits tab:toSide); right tab → main editor
reg.on('tab:toSide', (d: { project: string; path: string; key: string }) => {
  if (files.isDirty(d.project, d.path)) { notify(`Save ${d.path.split('/').pop()} first, then move it to the other group`, 'warn'); return }
  shell.closeTab(d.key, true)
  void openSide(d.project, d.path)
})
let sideDrag = -1
sideGroup.addEventListener('dragstart', (e) => {
  const i = (e.target as HTMLElement).closest<HTMLElement>('[data-sg]')?.dataset.sg
  sideDrag = i === undefined ? -1 : +i
  if (sideDrag >= 0) e.dataTransfer?.setData('text/plain', 'side-tab')
})
const mainZone = (e: Event) => !!(e.target as HTMLElement).closest('#canvas-wrap, #editor-tabs')
document.addEventListener('dragover', (e) => { if (sideDrag >= 0 && mainZone(e)) e.preventDefault() })
document.addEventListener('dragend', () => { sideDrag = -1 })
document.addEventListener('drop', (e) => {
  if (sideDrag < 0) return
  const t = sideTabs[sideDrag]; sideDrag = -1
  if (!t || !mainZone(e)) return
  e.preventDefault()
  if (sideFiles.isDirty(t.project, t.path)) { notify(`Save ${t.path.split('/').pop()} first, then move it to the other group`, 'warn'); return }
  if (closeSideTab(t)) host.openFile(t.project, t.path)
})
sideGroup.querySelector('.sg-title')!.addEventListener('auxclick', (e) => {
  const i = (e as MouseEvent).button === 1 ? (e.target as HTMLElement).closest<HTMLElement>('[data-sg]')?.dataset.sg : undefined
  if (i !== undefined) { const t = sideTabs[+i]; if (t) closeSideTab(t) }
})
sideSash.addEventListener('pointerdown', (e) => {
  e.preventDefault(); sideSash.setPointerCapture(e.pointerId)
  const total = sideGroup.parentElement!.getBoundingClientRect()
  const move = (ev: PointerEvent) => { const w = Math.min(total.width - 240, Math.max(240, total.right - ev.clientX)); sideGroup.style.width = `${w}px` }
  const up = () => { sideSash.removeEventListener('pointermove', move); sideSash.removeEventListener('pointerup', up); localStorage.setItem('aiw.sideW', sideGroup.style.width) }
  sideSash.addEventListener('pointermove', move); sideSash.addEventListener('pointerup', up)
})
reg.command({ id: 'view.splitRight', title: 'View: Split Editor Right (open a file beside)', key: 'Ctrl+\\', run: async () => {
  const p = route.project ?? lastProject ?? projectList[0]?.name
  if (!p) return
  const cur = fileTab()
  const openFiles = shell.openTabs().filter((t) => t.project === p && t.tab.startsWith('file:') && t.tab !== route.tab).map((t) => t.tab.slice(5))
  let all: string[] = []
  try { all = (await api<{ files: string[] }>(`/api/projects/${encodeURIComponent(p)}/files`)).files } catch { /* offline */ }
  const items = [
    ...(cur ? [{ id: cur.path, label: `${fileIcon(cur.path)} ${cur.path.split('/').pop()} (this file again)`, hint: 'same file side by side — save one copy only' }] : []),
    ...openFiles.map((f) => ({ id: f, label: `${fileIcon(f)} ${f.split('/').pop()}`, hint: `open editor · ${f}` })),
    ...all.filter((f) => !openFiles.includes(f) && f !== cur?.path).map((f) => ({ id: f, label: `${fileIcon(f)} ${f.split('/').pop()}`, hint: f })),
  ]
  const pick = await shell.quickPick(items, `Open a file of ${p} in the right editor group`)
  if (pick) void openSide(p, pick)
} })
reg.command({ id: 'view.closeSide', title: 'View: Close Right Editor Group (all its files)', run: () => void closeSide() })
reg.command({ id: 'file.saveSide', title: 'File: Save File in Right Editor Group', run: () => { if (side) void sideFiles.save(FileEditors.key(side.project, side.path)) } })
reg.command({ id: 'view.swapSide', title: 'View: Move Right Editor File to Main Editor', run: () => { const s0 = side; if (s0 && closeSideTab(s0)) host.openFile(s0.project, s0.path) } })
reg.command({ id: 'view.closeSideTab', title: 'View: Close Active File in Right Editor Group', run: () => { if (side) closeSideTab(side) } })
reg.command({ id: 'md.preview', title: 'Markdown: Toggle Preview to the Side', key: 'Ctrl+K V', run: () => {
  const f = needFile(); if (!f) return
  if (!/\.(md|markdown)$/i.test(f.path)) { notify('Preview works for Markdown (.md) files', 'info'); return }
  files.togglePreview(f.project, f.path, markdown)
} })
// Plugin editor views get a pane each, created on first open
const extPanes = new Map<string, HTMLElement>()
function extPane(id: string): HTMLElement {
  let el = extPanes.get(id)
  if (el && !el.isConnected) { extPanes.delete(id); el = undefined }
  if (!el) {
    el = document.createElement('section')
    el.className = 'tab-pane ext-pane'
    canvasWrap.append(el)
    extPanes.set(id, el)
    const v = reg.editors.get(id)
    if (!v) el.innerHTML = `<div class="wb-empty">The view "${esc(id)}" is not available (is its extension enabled?).</div>`
    else { const inner = document.createElement('div'); inner.className = 'ext-inner'; el.append(inner); try { v.render(inner, { project: route.project ?? lastProject }) } catch (e) { inner.textContent = (e as Error).message } }
  }
  return el
}
reg.on('plugins', () => { for (const [id, el] of extPanes) if (!reg.editors.has(id)) { el.remove(); extPanes.delete(id) } })
void syncPlugins().then(() => { if (route.tab.startsWith('ext:')) void go(route.project, route.tab, true) })
const composer = new AgentComposer(document.getElementById('agent-chat')!,
  (project, started) => { void loadQueue(); if (started) setTimeout(() => void go(project, 'watch'), 600) },
  (it) => { if (it.status === 'running') void go(it.project, 'watch'); else if (it.runId) openRun(it.project, it.runId); else void go(it.project, 'task') })
const loopPage = new LoopPage(document.getElementById('tab-loop')!, (p, tab) => void go(p, tab as Tab), () => reloadProjects(), setAlwaysOn)
ws.onStatus((ok) => shell.setData({ connected: ok }))
const results = new Results(document.getElementById('tab-results')!, (runs) => { state.update({ runs }); shell.setData({ runs }) },
  (project) => projectList.find((p) => p.name === project)?.deploy ?? null,
  (r) => giveTask(r.project, r.trade, `\n\n---\nFollow-up to run ${r.id} (${r.verdict === 'approved' ? 'reviewer approved' : r.verdict === 'rejected' ? 'reviewer rejected' : r.status}). Previous task: ${r.task.split('\n')[0].slice(0, 300)}\nRead that run's results and review notes in .ai-worker/output/${r.id}/ before starting.`))
let teamFor = ''
let lastProject: string | null = null
let currentTab: Tab = 'home'

/** The shell (explorer, tabs, status bar…) and the side views follow the project list and settings. */
function renderNav(): void {
  shell.setData({ projects: projectList, alwaysOn: settings.autopilot, maxParallel: settings.maxParallel })
  composer.setProjects(projectList)
  composer.setProject(route.project)
  loopPage.set({ projects: projectList, master: settings.autopilot })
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
  if (tab.startsWith('file:') && !project) tab = 'home'
  const changed = project !== route.project
  route.project = PROJECT_TABS.some(([id]) => id === tab) || tab.startsWith('file:') ? project : tab.startsWith('ext:') ? (project ?? null) : null
  route.tab = tab
  currentTab = tab
  if (route.project) lastProject = route.project
  const hash = tab.startsWith('file:') ? `#/p/${encodeURIComponent(route.project!)}/file/${tab.slice(5).split('/').map(encodeURIComponent).join('/')}`
    : tab.startsWith('ext:') ? `#/ext/${encodeURIComponent(tab.slice(4))}${route.project ? `?p=${encodeURIComponent(route.project)}` : ''}`
    : route.project ? `#/p/${encodeURIComponent(route.project)}/${tab}` : `#/${tab === 'home' ? '' : tab}`
  // Each move is a browser history entry, so Back/Forward work; a move made from the URL itself adds none
  if (location.hash !== hash) { if (fromUrl || !location.hash) history.replaceState(null, '', hash); else history.pushState(null, '', hash) }
  appEl.dataset.tab = tab.startsWith('file:') ? 'file' : tab.startsWith('ext:') ? 'ext' : tab
  let pane: HTMLElement | null = null
  if (tab.startsWith('file:')) {
    const rec = JSON.parse(localStorage.getItem('aiw.recentFiles') ?? '[]') as Array<{ project: string; path: string; at: number }>
    localStorage.setItem('aiw.recentFiles', JSON.stringify([{ project: route.project!, path: tab.slice(5), at: Date.now() }, ...rec.filter((r) => r.project !== route.project || r.path !== tab.slice(5))].slice(0, 15)))
    pane = await files.show(route.project!, tab.slice(5))
  }
  else if (tab.startsWith('ext:')) pane = extPane(tab.slice(4))
  if (route.tab !== tab) return // the user moved on while the file loaded
  canvasWrap.querySelectorAll<HTMLElement>(':scope > .tab-pane').forEach((el) => el.classList.toggle('active', pane ? el === pane : el.id === `tab-${tab}`))
  if (!projectList.length || changed) { try { const c = await api<{ projects: ControlProject[]; settings: Settings }>('/api/control'); projectList = c.projects; settings = c.settings; reg.changed() } catch { /* offline */ } }
  shell.setRoute({ project: route.project, tab })
  renderNav()
  if (tab === 'loop') loopPage.render()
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
  if (tab === 'watch') {
    applySaved(route.project)
    adoptReplay(route.project)
    void loadSavedRun(route.project)
    state.update({}) // the canvas needs its real size to lay out
  }
  if (isDyn(tab)) shell.renderStatus()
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
  const f = /^#\/p\/([^/]+)\/file\/(.+)$/.exec(location.hash)
  if (f) { void go(decodeURIComponent(f[1]), `file:${f[2].split('/').map(decodeURIComponent).join('/')}`, true); return }
  const x = /^#\/ext\/([^?]+)(?:\?p=(.+))?$/.exec(location.hash)
  if (x) { void go(x[2] ? decodeURIComponent(x[2]) : null, `ext:${decodeURIComponent(x[1])}`, true); return }
  const m = /^#\/p\/([^/]+)\/(\w+)/.exec(location.hash) ?? /^#\/(\w+)/.exec(location.hash)
  if (m && m.length === 3) void go(decodeURIComponent(m[1]), (validTab(m[2]) ? m[2] : 'team') as Tab, true)
  else if (m && validTab(m[1])) void go(null, m[1] as Tab, true)
  else void go(null, projectList.length ? 'home' : 'wizard', true)
}
window.addEventListener('popstate', fromUrl)
window.addEventListener('hashchange', fromUrl)
void api<{ projects: ControlProject[]; settings: Settings }>('/api/control').then((c) => { projectList = c.projects; settings = c.settings; reg.changed() }).catch(() => {}).finally(fromUrl)
void results.refresh()
setInterval(() => void results.refresh(), 5000)

// ---- Several runs at once: each queue item streams its own engine (runKey) ----
const pipelines = new Map<string, PipelineState>()
const projectsOf = new Map<string, string>()
let watched = ''
let queueReady = false
const LIVE_STORE = 'aiw.live.v1'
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
const queueSaysLive = (key: string) => queue.some((q) => q.id === key && q.status === 'running')
// A restored "running" view is idle once the queue says that engine has exited
const watchedIsIdle = () => {
  const p = pipelines.get(watched)
  if (!live(p)) return true
  if (!queueReady) return false
  return !queueSaysLive(watched)
}

function settleWatched(): void {
  if (!queueReady) return
  let changed = false
  for (const [key, p] of pipelines) {
    const next = settledStatus(p.status, queue.find((q) => q.id === key)?.status, true)
    if (next === p.status) continue
    p.status = next
    p.heldAgent = undefined
    for (const agent of Object.values(p.agents)) {
      if (agent.status === 'running' || agent.status === 'waiting') agent.status = next === 'error' ? 'error' : 'done'
    }
    changed = true
  }
  if (!queueSaysLive(watched)) ws.runKey = undefined
  const running = [...pipelines.entries()].find(([key, p]) => queueSaysLive(key) && live(p))
  if (running && watchedIsIdle()) watch(running[0])
  else if (changed) state.update({})
}

/** Paint the team from this tab's last view, before the server answers. */
function applySaved(project: string | null): void {
  if (!project || (live(pipelines.get(watched)) && (!queueReady || queueSaysLive(watched)))) return
  let saved: ReturnType<typeof readLive>
  try { saved = readLive(sessionStorage.getItem(LIVE_STORE) ?? '') } catch { saved = null }
  if (!saved || saved.project !== project) return
  if (!pipelines.has(saved.key)) pipelines.set(saved.key, saved.state)
  projectsOf.set(saved.key, project)
  const cur = pipelines.get(watched)
  if (cur && projectsOf.get(watched) === project && cur.startedAt >= saved.state.startedAt) return
  watch(saved.key)
  settleWatched()
}

/** A replay already received for this project, when the tab has not kept a newer view. */
function adoptReplay(project: string | null): void {
  if (!project || (queueReady && queueSaysLive(watched) && live(pipelines.get(watched)))) return
  const found = [...pipelines.entries()].reverse().find(([key]) => projectsOf.get(key) === project)
  if (!found) return
  const cur = pipelines.get(watched)
  if (cur && (projectsOf.get(watched) === project || !projectsOf.get(watched)) && cur.startedAt >= found[1].startedAt) return
  watch(found[0])
  settleWatched()
}

let liveToken = 0
async function loadSavedRun(project: string | null): Promise<void> {
  if (!project) return
  const token = ++liveToken
  let body: { key?: string; state?: PipelineState | null }
  try { body = await api(`/api/projects/${encodeURIComponent(project)}/live`) } catch { return }
  if (token !== liveToken || route.project !== project || currentTab !== 'watch') return
  if (!body.state?.id || !body.key || !Object.keys(body.state.agents ?? {}).length) return
  if (queueReady && queueSaysLive(watched) && live(pipelines.get(watched))) return
  const cur = pipelines.get(watched)
  if (cur?.id === body.state.id && (cur.chat?.length ?? 0) >= (body.state.chat?.length ?? 0)) return
  if (cur && cur.id !== body.state.id && cur.startedAt > body.state.startedAt) return
  pipelines.set(body.key, body.state)
  projectsOf.set(body.key, project)
  watch(body.key)
  settleWatched()
}

function persistLive(): void {
  const p = pipelines.get(watched)
  if (!p || !watched) return
  const project = projectsOf.get(watched) || queue.find((q) => q.id === watched)?.project || (currentTab === 'watch' ? route.project : null)
  if (!project) return
  try { sessionStorage.setItem(LIVE_STORE, JSON.stringify({ key: watched, project, state: slimLive(p) })) } catch { /* private mode or a full disk */ }
}

ws.on('init', (msg: any) => {
  const key = keyOf(msg)
  const s = msg.state as PipelineState
  if (!s?.id || !s.agents) return
  pipelines.set(key, s)
  if (typeof msg.project === 'string' && msg.project) projectsOf.set(key, msg.project)
  const replay = msg.replay === true
  const sameProject = !route.project || !msg.project || msg.project === route.project
  // Follow a new run when nothing else is being watched live. A finished replay stays on its project.
  if ((key === watched || watchedIsIdle()) && (!replay || (sameProject && !!route.project))) {
    const fresh = state.pipeline?.id !== s.id
    watch(key)
    if (!replay && fresh && live(s) && (currentTab === 'task' || currentTab === 'team')) showTab('watch')
  } else renderSwitcher()
  settleWatched()
})

ws.on('agentChat', (msg: any) => {
  const p = pipelines.get(keyOf(msg))
  if (!p || !msg.text) return
  p.chat = p.chat ?? []
  const last = p.chat[p.chat.length - 1]
  if (last && last.agentId === msg.agentId && last.at === msg.at && last.text === msg.text) return
  p.chat.push({
    agentId: msg.agentId, name: msg.name || msg.agentId, emoji: msg.emoji,
    text: msg.text, to: msg.to, revision: msg.revision ?? 0, at: msg.at ?? Date.now(),
  })
  if (keyOf(msg) === watched) state.update({})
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
  if (p) {
    p.status = msg.status
    if ('heldAgent' in msg) p.heldAgent = msg.heldAgent || undefined
  }
  if (keyOf(msg) === watched) state.update({})
  renderSwitcher()
})

ws.on('agentHold', (msg: any) => {
  const p = pipelines.get(keyOf(msg))
  if (p) p.heldAgent = msg.agentId || undefined
  if (keyOf(msg) === watched) state.update({})
})

ws.on('roster', (msg: any) => {
  const key = keyOf(msg)
  const p = pipelines.get(key)
  if (p && msg.state) mergeRoster(p, msg.state as PipelineState)
  if (key === watched) state.update({})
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
  queueReady = true
  taskForm.setQueue(items)
  home.setQueue(items)
  shell.setData({ queue: items })
  composer.setQueue(items)
  loopPage.set({ queue: items })
  renderSwitcher()
  renderExtra()
  settleWatched()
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
ws.on('settings', (msg: any) => { settings = msg.settings; renderNav() })
ws.on('plugins', () => void syncPlugins())
ws.on('plugin', (msg: any) => reg.emit(`plugin:${msg.plugin}`, msg.data))

const QDONE: Record<string, string> = { done: 'done', failed: 'failed', cancelled: 'stopped', skipped: 'skipped' }
ws.on('queueFinished', (msg: any) => {
  const it = msg.item as QueueItem
  const what = it.kind === 'deploy' ? 'Deploy' : it.trade === 'po' ? 'PO proposal' : (it.task ?? '').split('\n')[0].slice(0, 80)
  const verdict = it.verdict === 'rejected' ? ' (reviewer rejected)' : it.verdict === 'approved' && it.kind === 'task' && it.trade !== 'po' ? ' (reviewer approved)' : ''
  desktopNotify(`${it.project}: ${QDONE[it.status] ?? it.status}${verdict}`, what)
  notify(`${it.project}: ${what} — ${QDONE[it.status] ?? it.status}${verdict}`, it.status === 'failed' || it.verdict === 'rejected' ? 'warn' : 'info', {
    source: 'Runs', actions: it.runId ? [{ title: 'Open results', run: () => openRun(it.project, it.runId!) }] : undefined })
  // agents may have changed files: refresh the tree and reload open files that have no unsaved edits
  shell.refreshFiles(it.project)
  for (const t of shell.openTabs()) if (t.project === it.project && t.tab.startsWith('file:')) void files.refreshIfClean(it.project, t.tab.slice(5))
  reg.emit('queueFinished', it)
  if (route.project === it.project && route.tab === 'backlog') void backlog.refresh(it.project)
  if (route.project === it.project && route.tab === 'team') team?.load() // an agent may have learned a skill
})

function desktopNotify(title: string, body: string): void {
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
  desktopNotify('An agent needs your answer', String(msg.question?.question ?? '').slice(0, 120))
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

window.addEventListener('aiw-integrations', () => {
  fetch(`${apiBase}/api/integrations`)
    .then((r) => r.json() as Promise<IntegrationStatus[]>)
    .then((integrations) => state.update({ integrations }))
    .catch(() => {})
})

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
let persistTimer: number | undefined
state.subscribe(() => {
  clearTimeout(persistTimer)
  persistTimer = window.setTimeout(persistLive, 300)
})
window.addEventListener('pagehide', persistLive)
ws.connect()

console.log(`⚡ AI-Worker Dashboard connected to ${wsUrl}`)
