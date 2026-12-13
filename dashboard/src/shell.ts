// dashboard/src/shell.ts
// The workbench, laid out like VS Code / Antigravity:
// title bar (command center) · activity bar · side bar (explorer with project files, search, runs, loop, library,
// extensions and plugin views) · editor (tabs: views, files, plugin editors; breadcrumbs) · panel (agents, output,
// problems, queue, terminal, plugin panels) · agent panel · status bar · command palette · notifications.
import { api, esc, type ControlProject, type QueueItem, type RunInfo } from './api.js'
import { reg, notify, applyTheme, currentTheme, prefs, setPrefs, allToolProblems, type CommandDef } from './ext.js'
import { fileIcon } from './editor.js'
import { compareWithVersion } from './diff.js'

export interface Route { project: string | null; tab: string }

export const VIEW: Record<string, [string, string]> = {
  home: ['🏠', 'Welcome'], wizard: ['✨', 'New project'],
  team: ['👥', 'Team'], task: ['✍️', 'New task'], watch: ['📺', 'Live'], results: ['📦', 'Results'],
  backlog: ['💡', 'Backlog'], psettings: ['⚙️', 'Project settings'],
  loop: ['∞', 'Improvement loop'], agents: ['📚', 'Agent library'], skills: ['🧩', 'Skills'], settings: ['⚙', 'Settings'],
}
export const PROJECT_VIEWS = ['team', 'task', 'watch', 'results', 'backlog', 'psettings']

const ICON: Record<string, string> = {
  explorer: '<svg viewBox="0 0 24 24"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/></svg>',
  runs: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z"/></svg>',
  loop: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 13.7-5.6L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15"/><path d="M4 20v-5h5"/></svg>',
  library: '<svg viewBox="0 0 24 24"><path d="M4 4h4v16H4zM10 4h4v16h-4z"/><path d="m16 5 3.8-1 2.2 15.5-3.8 1z"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
}
const CORE_ACTIVITIES: Array<[string, string, number]> = [['explorer', 'Explorer (Ctrl+Shift+E)', 0], ['runs', 'Runs and queue (Ctrl+Shift+R)', 2], ['loop', 'Improvement loop (always-on)', 4], ['library', 'Library — agents and skills', 5]]
const CORE_PANELS: Array<[string, string]> = [['terminal', 'AGENTS'], ['output', 'OUTPUT'], ['problems', 'PROBLEMS'], ['queue', 'QUEUE']]

interface Layout { sidebar: boolean; panel: boolean; auxbar: boolean; panelMax: boolean; zen: boolean; sideW: number; panelH: number; auxW: number; panelTab: string; activity: string }
interface Entry { name: string; path: string; dir: boolean; size: number }
const LAYOUT_KEY = 'aiw.layout.v1'
const TABS_KEY = 'aiw.tabs.v1'

export interface ShellDeps {
  go(project: string | null, tab: string): void
  openRun(project: string, id: string): void
  toggleAlwaysOn(on: boolean): Promise<void>
  reloadProjects(): void
  openFile(project: string, path: string, line?: number, col?: number): void
  closeFile(project: string, path: string): boolean
  isDirty(project: string, path: string): boolean
  cursorInfo(project: string, path: string): string
  saveActive(): void
  saveAll(): void
  revertActive(): void
  forgetFile(project: string, path: string): void
  symbols(project: string, path: string): Array<{ name: string; kind: string; line: number; depth: number }>
}
interface PaletteItem { id: string; label: string; hint?: string; key?: string; run: () => void; preview?: () => void }

export class Shell {
  route: Route = { project: null, tab: 'home' }
  projects: ControlProject[] = []
  queue: QueueItem[] = []
  runs: RunInfo[] = []
  alwaysOn = false
  maxParallel = 2
  connected = true
  private tabs: Route[] = []
  private expanded = new Set<string>()
  private fileKids = new Map<string, Entry[]>()
  private fileOpen = new Set<string>()
  private layout: Layout
  private paletteSel = 0
  private paletteMode: 'commands' | 'goto' | 'theme' | 'files' | 'pick' | 'symbols' = 'commands'
  private pickItems: PaletteItem[] = []
  private pickDone: ((v: string | null) => void) | null = null
  private pickPlaceholder = ''
  private paletteThemeBefore = ''
  private quickFiles = new Map<string, string[]>()
  private quickSyms = new Map<string, Array<{ name: string; kind: string; line: number; path: string }>>()
  private sideViews = new Map<string, HTMLElement>()
  private panelViews = new Map<string, HTMLElement>()
  private chord = false
  private timeline: { key: string; entries: Array<{ kind: 'git' | 'local'; ref: string; label: string; author?: string; time: number }> | null } = { key: '', entries: null }
  private timelineOpen = localStorage.getItem('aiw.timelineOpen') !== '0'
  private $ = (id: string) => document.getElementById(id)!

  constructor(private deps: ShellDeps) {
    const saved = (() => { try { return JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') } catch { return {} } })()
    const phone = window.innerWidth < 760
    this.layout = { sidebar: !phone, panel: false, auxbar: window.innerWidth >= 1200, panelMax: false, zen: false, sideW: 260, panelH: 240, auxW: 340, panelTab: 'terminal', activity: 'explorer', ...saved }
    if (phone) { this.layout.sidebar = false; this.layout.auxbar = false }
    try { this.tabs = JSON.parse(localStorage.getItem(TABS_KEY) ?? '[]') } catch { this.tabs = [] }
    this.registerCommands()
    this.bind()
    this.applyLayout()
    this.render()
    reg.onChange(() => this.render())
    reg.on('toast', (t) => this.toast(t))
    reg.on('fileSaved', () => { this.timeline.key = ''; this.renderTabs(); if (this.layout.activity === 'explorer') this.renderSidebar() })
    let cur = 0
    reg.on('cursor', () => { cancelAnimationFrame(cur); cur = requestAnimationFrame(() => this.renderStatus()) })
    reg.on('doc:changed', () => { if (this.layout.sidebar && this.layout.activity === 'explorer') this.renderSidebar() })
    reg.on('problems', () => { this.renderProblems(); this.renderPanelTabs(); this.renderStatus() })
  }

  // ---------- state from main ----------
  setRoute(r: Route): void {
    this.route = { ...r }
    if (r.project) this.expanded.add(r.project)
    if (!this.tabs.some((t) => same(t, r))) {
      if (r.tab === 'home' || r.tab === 'wizard') this.tabs = this.tabs.filter((t) => t.tab !== 'home' && t.tab !== 'wizard')
      // like VS Code's preview: a newly opened tab goes right after the active one
      const i = this.tabs.findIndex((t) => same(t, this.lastActive ?? r))
      this.tabs.splice(i >= 0 ? i + 1 : this.tabs.length, 0, { ...r })
      if (this.tabs.length > 20) { const drop = this.tabs.findIndex((t) => !t.tab.startsWith('file:')); this.tabs.splice(drop >= 0 ? drop : 0, 1) }
    }
    this.lastActive = { ...r }
    if (r.tab === 'watch' && window.innerWidth >= 760 && !this.layout.panel) this.showPanel('terminal')
    this.saveTabs()
    reg.emit('route', r)
    this.render()
  }
  private lastActive: Route | null = null
  setData(d: Partial<Pick<Shell, 'projects' | 'queue' | 'runs' | 'alwaysOn' | 'maxParallel' | 'connected'>>): void {
    Object.assign(this, d)
    if (d.projects) this.tabs = this.tabs.filter((t) => !t.project || this.projects.some((p) => p.name === t.project))
    if (d.connected === false) notify('Lost the connection to the AI-Worker server. Reconnecting…', 'warn', { source: 'Connection' })
    this.render()
  }
  openTabs(): Route[] { return [...this.tabs] }
  private saveTabs(): void { localStorage.setItem(TABS_KEY, JSON.stringify(this.tabs)) }

  // ---------- layout ----------
  private save(): void { localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...this.layout, zen: false })) }
  private applyLayout(): void {
    const app = this.$('app')
    const L = this.layout
    app.classList.toggle('no-sidebar', !L.sidebar || L.zen)
    app.classList.toggle('no-panel', !L.panel || L.zen)
    app.classList.toggle('no-auxbar', !L.auxbar || L.zen)
    app.classList.toggle('panel-max', L.panel && L.panelMax)
    app.classList.toggle('zen', L.zen)
    app.style.setProperty('--side-w', `${L.sideW}px`)
    app.style.setProperty('--panel-h', `${L.panelH}px`)
    app.style.setProperty('--aux-w', `${L.auxW}px`)
    this.mountPanelViews()
    document.querySelectorAll<HTMLElement>('.ptab').forEach((el) => el.classList.toggle('active', el.dataset.ptab === L.panelTab))
    window.dispatchEvent(new Event('resize'))
  }
  toggle(part: 'sidebar' | 'panel' | 'auxbar' | 'panel-max' | 'zen'): void {
    if (part === 'panel-max') { this.layout.panelMax = !this.layout.panelMax; if (this.layout.panelMax) this.layout.panel = true }
    else if (part === 'zen') { this.layout.zen = !this.layout.zen; if (this.layout.zen) notify('Zen mode — press Ctrl+K Z or Esc Esc to leave', 'info', { source: 'View' }) }
    else {
      this.layout[part] = !this.layout[part]
      if (window.innerWidth < 760 && this.layout[part]) { if (part === 'sidebar') this.layout.auxbar = false; if (part === 'auxbar') this.layout.sidebar = false }
    }
    this.save(); this.applyLayout(); this.render()
  }
  showPanel(tab: string): void { this.layout.panel = true; this.layout.panelTab = tab; this.save(); this.applyLayout(); this.renderPanelTabs(); reg.emit('panel:show', tab) }
  showActivity(a: string, toggleIfOpen = true): void {
    if (toggleIfOpen && this.layout.activity === a && this.layout.sidebar) { this.toggle('sidebar'); return }
    this.layout.activity = a; this.layout.sidebar = true
    if (window.innerWidth < 760) this.layout.auxbar = false
    this.save(); this.applyLayout(); this.render()
  }
  private closeDrawersOnPhone(): void {
    if (window.innerWidth >= 760 || (!this.layout.sidebar && !this.layout.auxbar)) return
    this.layout.sidebar = false; this.layout.auxbar = false; this.applyLayout(); this.render()
  }

  // ---------- render ----------
  render(): void {
    this.renderActivityBar(); this.renderSidebar(); this.renderTabs(); this.renderBreadcrumbs(); this.renderPanelTabs(); this.renderStatus(); this.renderProblems(); this.renderQueue()
  }
  private count(s: QueueItem['status'], project?: string): number { return this.queue.filter((q) => q.status === s && (!project || q.project === project)).length }

  private activities(): Array<{ id: string; title: string; icon: string; order: number }> {
    const core = CORE_ACTIVITIES.map(([id, title, order]) => ({ id, title, icon: ICON[id], order }))
    const ext = [...reg.sidebars.values()].map((v) => ({ id: v.id, title: v.title, icon: v.icon.trim().startsWith('<svg') ? v.icon : `<span class="ab-emoji">${esc(v.icon)}</span>`, order: v.order ?? 50 }))
    return [...core, ...ext].sort((a, b) => a.order - b.order)
  }

  private renderActivityBar(): void {
    const running = this.count('running'), waiting = this.count('waiting')
    const badge: Record<string, string> = { runs: running || waiting ? String(running + waiting) : '', loop: this.alwaysOn ? '∞' : '' }
    this.$('activitybar').innerHTML = `<div class="ab-top">${this.activities().map((a) => `<button class="ab-item ${this.layout.sidebar && this.layout.activity === a.id ? 'active' : ''}" data-activity="${esc(a.id)}" title="${esc(a.title)}">${a.icon}${badge[a.id] ? `<i class="ab-badge ${a.id === 'runs' && waiting ? 'warn' : ''}">${badge[a.id]}</i>` : ''}</button>`).join('')}</div>
      <div class="ab-bottom"><button class="ab-item ${this.layout.auxbar ? 'active' : ''}" data-toggle="auxbar" title="Agent — ask the team (Ctrl+Alt+B)">${ICON.chat}${waiting ? `<i class="ab-badge warn">${waiting}</i>` : ''}</button><button class="ab-item ${['settings', 'ext:core.prefs', 'ext:core.keys'].includes(this.route.tab) ? 'active' : ''}" data-gear title="Manage">${ICON.settings}</button></div>`
  }

  private renderSidebar(): void {
    const a = this.layout.activity
    const ext = reg.sidebars.get(a)
    const core = CORE_ACTIVITIES.some(([id]) => id === a)
    if (!core && !ext) { this.layout.activity = 'explorer'; return this.renderSidebar() }
    const title: Record<string, string> = { explorer: 'EXPLORER', runs: 'RUNS', loop: 'IMPROVEMENT LOOP', library: 'LIBRARY' }
    this.$('sidebar-title').textContent = core ? title[a] : ext!.title.toUpperCase()
    const acts: Record<string, string> = {
      explorer: `<button data-cmd="file.new" title="New file…">🗋</button><button data-cmd="file.newFolder" title="New folder…">🗀</button><button data-cmd="new-project" title="New project">＋</button><button data-cmd="collapse" title="Collapse all">⊟</button><button data-cmd="refresh" title="Refresh">⟳</button>`,
      runs: `<button data-cmd="new-task" title="New task">＋</button><button data-cmd="show-queue" title="Open queue in panel">▤</button>`,
      loop: `<button data-open-global="loop" title="Open the loop overview">⤢</button>`,
      library: '',
    }
    this.$('sidebar-acts').innerHTML = core ? acts[a] : (ext!.actions ?? []).map((x, i) => `<button data-view-act="${i}" title="${esc(x.title)}">${esc(x.icon)}</button>`).join('')
    const body = this.$('sidebar-body')
    let coreEl = body.querySelector<HTMLElement>(':scope > .sb-core')
    if (!coreEl) { coreEl = document.createElement('div'); coreEl.className = 'sb-core'; body.append(coreEl) }
    if (core) {
      coreEl.style.display = ''
      const scroll = body.scrollTop
      coreEl.innerHTML = a === 'explorer' ? this.explorerView() : a === 'runs' ? this.runsView() : a === 'loop' ? this.loopView() : this.libraryView()
      body.scrollTop = scroll
    } else coreEl.style.display = 'none'
    for (const [id, el] of this.sideViews) el.style.display = id === a && !core ? '' : 'none'
    if (ext && !this.sideViews.has(a)) {
      const el = document.createElement('div')
      el.className = 'sb-ext'
      body.append(el)
      this.sideViews.set(a, el)
      try { ext.render(el) } catch (e) { el.innerHTML = `<div class="sb-empty bad">${esc((e as Error).message)}</div>` }
    }
    // a plugin view that was removed
    for (const [id, el] of this.sideViews) if (!reg.sidebars.has(id)) { el.remove(); this.sideViews.delete(id) }
  }

  // ----- explorer: projects, their views, team and files -----
  private explorerView(): string {
    const r = this.route
    const proj = this.projects.map((p) => {
      const open = this.expanded.has(p.name)
      const run = this.count('running', p.name), wait = this.count('waiting', p.name)
      const team = p.trades.find((t) => t.id === p.defaultTrade)
      const kids = PROJECT_VIEWS.map((v) => {
        const [ic, lb] = VIEW[v]
        const n = v === 'watch' ? run : v === 'task' ? wait : 0
        const agents = v === 'team' && team ? team.agents.map((ag) => `<button class="tree-row" style="--lvl:3" data-go="${esc(p.name)}|team" title="${esc(ag)}"><span class="tw"></span><span class="ti">${esc([...ag][0] ?? '🤖')}</span><span class="tl">${esc(ag.replace(/^\S+\s*/, '') || ag)}</span></button>`).join('') : ''
        return `<button class="tree-row ${r.project === p.name && r.tab === v ? 'sel' : ''}" style="--lvl:2" data-go="${esc(p.name)}|${v}"><span class="tw"></span><span class="ti">${ic}</span><span class="tl">${lb}</span>${n ? `<i class="tree-badge ${v === 'task' ? 'warn' : 'run'}">${n}</i>` : ''}</button>${agents}`
      }).join('')
      const fkey = `${p.name}|`
      const files = `<button class="tree-row" style="--lvl:2" data-fdir="${esc(fkey)}" data-ctx-dir="${esc(p.name)}|"><span class="tw">${this.fileOpen.has(fkey) ? '▾' : '▸'}</span><span class="ti">🗂</span><span class="tl">Files</span><span class="tdim">${esc(p.path.split(/[\\/]/).pop() ?? '')}</span></button>${this.fileOpen.has(fkey) ? this.fileTree(p.name, '', 3) : ''}`
      return `<div class="tree-node"><button class="tree-row ${r.project === p.name ? 'cur' : ''}" style="--lvl:1" data-expand="${esc(p.name)}"><span class="tw">${open ? '▾' : '▸'}</span><span class="ti">📁</span><span class="tl">${esc(p.name)}</span>${p.autopilot?.enabled ? '<i class="tree-badge ok" title="Always-on">∞</i>' : ''}${run ? '<i class="tree-dot run" title="Running"></i>' : wait ? '<i class="tree-dot warn" title="Waiting for you"></i>' : ''}</button>${open ? files + kids : ''}</div>`
    }).join('')
    const openEd = this.tabs.map((t) => `<button class="tree-row ${same(t, r) ? 'sel' : ''}" style="--lvl:1" data-tab-open="${esc(tkey(t))}"><span class="tw">${this.isTabDirty(t) ? '●' : ''}</span><span class="ti">${this.tabIcon(t)}</span><span class="tl">${esc(this.tabLabel(t))}</span><span class="tdim">${esc(t.project ?? '')}</span></button>`).join('')
    const f = r.tab.startsWith('file:') && r.project ? r.tab.slice(5) : ''
    const syms = f ? this.deps.symbols(r.project!, f) : []
    const KIND: Record<string, string> = { class: '◆', interface: '◇', enum: '▤', trait: '◇', type: 'T', fn: 'ƒ', method: 'ƒ', sel: '#', '@': '@' }
    const outline = f ? `<div class="sb-section outline"><div class="sb-sec-head">OUTLINE <span class="sb-count">${syms.length}</span><span class="tdim">${esc(f.split('/').pop()!)}</span></div>${syms.map((x) => `<button class="tree-row" style="--lvl:${x.depth + 1}" data-goto-line="${esc(r.project!)}|${esc(f)}|${x.line}" title="Line ${x.line}"><span class="tw"></span><span class="ti sym-${esc(x.kind.replace('@', 'at'))}">${KIND[x.kind] ?? '¶'}</span><span class="tl">${esc(x.name)}</span><span class="tdim">${x.line}</span></button>`).join('') || '<div class="sb-empty">No symbols found.</div>'}</div>` : ''
    let timeline = ''
    if (f) {
      const key = `${r.project}|${f}`
      if (this.timeline.key !== key) { this.timeline = { key, entries: null }; void this.loadTimeline(r.project!, f, key) }
      const ents = this.timeline.entries
      timeline = `<div class="sb-section timeline"><button class="sb-sec-head sb-toggle" data-tl-toggle>${this.timelineOpen ? '▾' : '▸'} TIMELINE ${ents ? `<span class="sb-count">${ents.length}</span>` : ''}</button>${!this.timelineOpen ? '' : ents === null ? '<div class="sb-empty">Loading…</div>' : ents.length
        ? ents.map((x) => `<button class="tree-row" style="--lvl:1" data-tl="${esc(x.ref)}" data-tl-label="${esc(x.kind === 'git' ? `${x.ref} · ${x.label}` : `Saved ${time(x.time)}`)}" title="${esc(x.kind === 'git' ? `${x.ref} — ${x.author ?? ''}: ${x.label}` : 'Version kept before an edit or replace')}  (click to compare with the file now)"><span class="tw"></span><span class="ti">${x.kind === 'git' ? '◉' : '💾'}</span><span class="tl">${esc(x.label)}</span><span class="tdim">${time(x.time)}</span></button>`).join('')
        : '<div class="sb-empty">No history yet (not committed, never saved here).</div>'}</div>`
    }
    return `<div class="sb-section"><div class="sb-sec-head">OPEN EDITORS <span class="sb-count">${this.tabs.length}</span></div>${openEd}</div>${outline}${timeline}
      <div class="sb-section"><div class="sb-sec-head">PROJECTS <span class="sb-count">${this.projects.length}</span></div>
      ${proj || '<div class="sb-empty">No project yet.</div>'}
      <button class="tree-row sb-add" style="--lvl:1" data-cmd="new-project"><span class="tw"></span><span class="ti">＋</span><span class="tl">New project…</span></button></div>`
  }
  private fileTree(project: string, dir: string, lvl: number): string {
    const kids = this.fileKids.get(`${project}|${dir}`)
    if (!kids) return `<div class="tree-row tdim" style="--lvl:${lvl}"><span class="tw"></span>Loading…</div>`
    if (!kids.length) return `<div class="tree-row tdim" style="--lvl:${lvl}"><span class="tw"></span><i>empty</i></div>`
    const cur = this.route.tab.startsWith('file:') && this.route.project === project ? this.route.tab.slice(5) : ''
    return kids.map((e) => {
      const key = `${project}|${e.path}`
      if (e.dir) return `<button class="tree-row" style="--lvl:${lvl}" data-fdir="${esc(key)}" data-ctx-dir="${esc(key)}"><span class="tw">${this.fileOpen.has(key) ? '▾' : '▸'}</span><span class="ti">${this.fileOpen.has(key) ? '📂' : '📁'}</span><span class="tl">${esc(e.name)}</span></button>${this.fileOpen.has(key) ? this.fileTree(project, e.path, lvl + 1) : ''}`
      return `<button class="tree-row ${cur === e.path ? 'sel' : ''}" style="--lvl:${lvl}" data-file="${esc(key)}" data-ctx-file="${esc(key)}" title="${esc(e.path)} · ${fmtSize(e.size)}"><span class="tw">${this.deps.isDirty(project, e.path) ? '●' : ''}</span><span class="ti">${fileIcon(e.name)}</span><span class="tl">${esc(e.name)}</span></button>`
    }).join('')
  }
  private async loadTimeline(project: string, path: string, key: string): Promise<void> {
    try {
      const r = await api<{ entries: Array<{ kind: 'git' | 'local'; ref: string; label: string; author?: string; time: number }> }>(`/api/projects/${encodeURIComponent(project)}/timeline?path=${encodeURIComponent(path)}`)
      if (this.timeline.key === key) { this.timeline.entries = r.entries; if (this.layout.activity === 'explorer') this.renderSidebar() }
    } catch { if (this.timeline.key === key) this.timeline.entries = [] }
  }

  private async loadDir(project: string, dir: string): Promise<void> {
    try {
      const r = await api<{ entries: Entry[] }>(`/api/projects/${encodeURIComponent(project)}/tree?dir=${encodeURIComponent(dir)}`)
      this.fileKids.set(`${project}|${dir}`, r.entries)
    } catch (e) { this.fileKids.set(`${project}|${dir}`, []); notify((e as Error).message, 'error', { source: 'Explorer' }) }
    this.renderSidebar()
  }
  /** Reload the folders that are open (after a file operation or when an agent changed files). */
  refreshFiles(project?: string): void {
    for (const k of [...this.fileKids.keys()]) {
      const [p, dir] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)]
      if (project && p !== project) continue
      if (this.fileOpen.has(k)) void this.loadDir(p, dir); else this.fileKids.delete(k)
    }
  }
  /** Show a file in the tree: open its folders. */
  reveal(project: string, path: string): void {
    this.expanded.add(project)
    const parts = path.split('/')
    this.fileOpen.add(`${project}|`)
    if (!this.fileKids.has(`${project}|`)) void this.loadDir(project, '')
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join('/')
      this.fileOpen.add(`${project}|${d}`)
      if (!this.fileKids.has(`${project}|${d}`)) void this.loadDir(project, d)
    }
    this.showActivity('explorer', false)
    setTimeout(() => this.$('sidebar-body').querySelector('.tree-row.sel')?.scrollIntoView({ block: 'center' }), 300)
  }

  private runsView(): string {
    const group = (title: string, items: QueueItem[]) => items.length ? `<div class="sb-section"><div class="sb-sec-head">${title} <span class="sb-count">${items.length}</span></div>${items.map((q) => this.queueRow(q)).join('')}</div>` : ''
    const recent = this.queue.filter((q) => q.finishedAt).sort((a, b) => b.finishedAt! - a.finishedAt!).slice(0, 25)
    const body = group('RUNNING', this.queue.filter((q) => q.status === 'running'))
      + group('WAITING FOR YOU', this.queue.filter((q) => q.status === 'waiting'))
      + group('QUEUED', this.queue.filter((q) => q.status === 'queued'))
      + group('RECENT', recent)
    return body || '<div class="sb-empty">No runs yet. Press ＋ to give the team a task.</div>'
  }
  private queueRow(q: QueueItem): string {
    const S: Record<string, [string, string]> = { running: ['●', 'run'], waiting: ['⏳', 'warn'], queued: ['◌', 'dim'], done: [q.verdict === 'rejected' ? '✗' : '✓', q.verdict === 'rejected' ? 'bad' : 'ok'], failed: ['⚠', 'bad'], cancelled: ['■', 'dim'], skipped: ['↷', 'dim'] }
    const [ic, cls] = S[q.status] ?? ['·', 'dim']
    const what = q.kind === 'deploy' ? 'Deploy' : q.trade === 'po' ? 'PO looks for improvements' : (q.task ?? '').split('\n')[0]
    const when = q.finishedAt ?? q.startedAt ?? q.createdAt
    return `<button class="run-row" data-queue="${esc(q.id)}" title="${esc(what)}"><span class="rr-ic ${cls}">${ic}</span><span class="rr-main"><span class="rr-t">${esc(what.slice(0, 90) || '(task)')}</span><span class="rr-s">${esc(q.project)}${q.source === 'autopilot' ? ' · ∞' : ''} · ${time(when)}</span></span></button>`
  }

  private loopView(): string {
    const rows = this.projects.map((p) => {
      const ap = p.autopilot
      const on = !!ap?.enabled
      const last = this.queue.filter((q) => q.project === p.name && q.source === 'autopilot').sort((a, b) => b.createdAt - a.createdAt)[0]
      return `<div class="loop-row"><div class="loop-head"><span class="tl">${esc(p.name)}</span>
          <label class="switch sm" title="Always-on for this project"><input type="checkbox" data-loop-toggle="${esc(p.name)}" ${on ? 'checked' : ''}><span></span></label></div>
        <div class="rr-s">${on ? `${ap!.mode === 'build' ? 'Builds' : 'Proposes'} · ${ap!.runsToday}/${ap!.maxRunsPerDay} today${ap!.autoApply ? ' · auto-apply' : ''}` : 'Off'}${last ? ` · last: ${esc(last.status)} ${time(last.finishedAt ?? last.createdAt)}` : ''}</div>
        <div class="loop-acts"><button class="sb-btn" data-loop-cycle="${esc(p.name)}">▶ Run one cycle</button><button class="sb-btn" data-go="${esc(p.name)}|backlog">💡 Proposals</button></div></div>`
    }).join('')
    return `<div class="sb-section"><div class="loop-master"><span>Master switch</span><label class="switch sm"><input type="checkbox" data-loop-master ${this.alwaysOn ? 'checked' : ''}><span></span></label></div>
      <div class="sb-help">Each cycle: the PO reads the project → proposes improvements → the team builds the approved ones → the reviewer checks → lessons are saved for the next cycle.</div></div>
      <div class="sb-section"><div class="sb-sec-head">PROJECTS</div>${rows || '<div class="sb-empty">No project yet.</div>'}</div>`
  }

  private libraryView(): string {
    const row = (tab: string, label: string, ic: string, sub: string) => `<button class="tree-row ${this.route.tab === tab ? 'sel' : ''}" style="--lvl:1" data-open-global="${tab}"><span class="tw"></span><span class="ti">${ic}</span><span class="tl">${label}</span><span class="tdim">${sub}</span></button>`
    return `<div class="sb-section"><div class="sb-sec-head">LIBRARY</div>${row('agents', 'Agent library', '📚', 'templates')}${row('skills', 'Skills', '🧩', 'instructions')}${row('loop', 'Improvement loop', '∞', 'always-on')}</div>
      <div class="sb-section"><div class="sb-sec-head">MANAGE</div>${row('settings', 'Settings', '⚙', 'AI, remote, runs')}${row('ext:core.prefs', 'Preferences', '🛠', 'editor, theme')}${row('ext:core.keys', 'Keyboard shortcuts', '⌨', `${reg.commands.size} commands`)}<button class="tree-row" style="--lvl:1" data-activity="extensions"><span class="tw"></span><span class="ti">🧩</span><span class="tl">Extensions</span><span class="tdim">plugins</span></button></div>`
  }

  // ----- editor tabs -----
  private tabLabel(t: Route): string {
    if (t.tab.startsWith('file:')) return t.tab.slice(5).split('/').pop() ?? t.tab
    if (t.tab.startsWith('ext:')) return reg.editors.get(t.tab.slice(4))?.title ?? t.tab.slice(4)
    return VIEW[t.tab]?.[1] ?? t.tab
  }
  private tabIcon(t: Route): string {
    if (t.tab.startsWith('file:')) return fileIcon(t.tab)
    if (t.tab.startsWith('ext:')) return esc(reg.editors.get(t.tab.slice(4))?.icon ?? '🧩')
    return VIEW[t.tab]?.[0] ?? '·'
  }
  private isTabDirty(t: Route): boolean { return t.tab.startsWith('file:') && !!t.project && this.deps.isDirty(t.project, t.tab.slice(5)) }

  renderTabs(): void {
    this.$('editor-tabs').innerHTML = this.tabs.map((t) => {
      const live = t.tab === 'watch' && this.count('running', t.project ?? undefined)
      const dirty = this.isTabDirty(t)
      const sub = t.tab.startsWith('file:') ? t.tab.slice(5).split('/').slice(0, -1).join('/') : t.project ?? ''
      return `<div class="etab ${same(t, this.route) ? 'active' : ''} ${dirty ? 'dirty' : ''}" role="tab" draggable="true" data-tab-open="${esc(tkey(t))}" data-ctx-tab="${esc(tkey(t))}" title="${esc(`${t.project ? `${t.project} › ` : ''}${t.tab.startsWith('file:') ? t.tab.slice(5) : this.tabLabel(t)}`)}"><span class="et-ic">${this.tabIcon(t)}</span><span class="et-lb">${esc(this.tabLabel(t))}</span>${sub ? `<span class="et-dim">${esc(sub)}</span>` : ''}${live ? '<i class="tree-dot run"></i>' : ''}<button class="et-x" data-tab-close="${esc(tkey(t))}" title="Close (Alt+W)">${dirty ? '●' : '×'}</button></div>`
    }).join('')
    this.$('editor-tabs').querySelector('.etab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  private renderBreadcrumbs(): void {
    const r = this.route
    const lead = `<button data-go="|home">AI-Worker</button><i>›</i>`
    if (r.tab.startsWith('file:') && r.project) {
      const parts = r.tab.slice(5).split('/')
      this.$('breadcrumbs').innerHTML = `${lead}<button data-expand-only="${esc(r.project)}">📁 ${esc(r.project)}</button>${parts.map((p, i) => `<i>›</i>${i === parts.length - 1 ? `<span>${fileIcon(p)} ${esc(p)}</span>` : `<button data-reveal="${esc(r.project!)}|${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</button>`}`).join('')}
        <span class="bc-acts"><button class="bc-quick ai" data-cmd="ai.edit" title="Edit with AI (Ctrl+I)">✨</button><button class="bc-quick" data-cmd="ai.explain" title="Explain the selection or file (Ctrl+Alt+E)">💡</button><button class="bc-quick" data-cmd="ai.toTeam" title="Give the selection to the AI team as a task">🤖</button>${/\.(md|markdown)$/i.test(r.tab) ? '<button class="bc-quick" data-cmd="md.preview" title="Toggle Markdown preview (Ctrl+K V)">👁</button>' : ''}<button class="bc-quick" data-cmd="file.save" title="Save (Ctrl+S)">💾</button><button class="bc-quick" data-cmd="file.revert" title="Revert file">↶</button><button class="bc-quick" data-cmd="file.reveal" title="Reveal in explorer">◎</button><button class="bc-quick" data-cmd="file.copyPath" title="Copy path">⧉</button></span>`
      return
    }
    const [ic, lb] = r.tab.startsWith('ext:') ? [this.tabIcon(r), this.tabLabel(r)] : VIEW[r.tab] ?? ['', r.tab]
    this.$('breadcrumbs').innerHTML = r.project
      ? `${lead}<button data-expand-only="${esc(r.project)}">📁 ${esc(r.project)}</button><i>›</i><span>${ic} ${esc(lb)}</span>
         <span class="bc-acts">${PROJECT_VIEWS.map((v) => `<button class="bc-quick ${v === r.tab ? 'on' : ''}" data-go="${esc(r.project!)}|${v}" title="${VIEW[v][1]}">${VIEW[v][0]}</button>`).join('')}</span>`
      : `${lead}<span>${ic} ${esc(lb)}</span>`
  }

  // ----- panel -----
  private mountPanelViews(): void {
    const body = document.querySelector('#panel .panel-body')
    if (!body) return
    for (const v of reg.panels.values()) {
      if (this.panelViews.has(v.id)) continue
      const el = document.createElement('div')
      el.className = 'ptab'; el.dataset.ptab = v.id
      body.append(el)
      this.panelViews.set(v.id, el)
      try { v.render(el) } catch (e) { el.textContent = (e as Error).message }
    }
    for (const [id, el] of this.panelViews) if (!reg.panels.has(id)) { el.remove(); this.panelViews.delete(id) }
  }
  private renderPanelTabs(): void {
    this.mountPanelViews()
    const problems = this.problemCount()
    const live = this.count('running') + this.count('waiting') + this.count('queued')
    const tabs = [...CORE_PANELS, ...[...reg.panels.values()].map((p) => [p.id, p.title] as [string, string])]
    if (!tabs.some(([id]) => id === this.layout.panelTab)) this.layout.panelTab = 'terminal'
    this.$('panel-tabs').innerHTML = tabs.map(([id, lb]) => {
      const n = id === 'problems' ? problems : id === 'queue' ? live : 0
      return `<button class="pt ${this.layout.panelTab === id ? 'active' : ''}" data-ptab-open="${esc(id)}">${esc(lb)}${n ? `<i class="pt-n">${n}</i>` : ''}</button>`
    }).join('')
    document.querySelectorAll<HTMLElement>('.ptab').forEach((el) => el.classList.toggle('active', el.dataset.ptab === this.layout.panelTab))
  }
  private problemCount(): number { return this.problemItems().length + allToolProblems().length }
  private problemItems(): QueueItem[] {
    return this.queue.filter((q) => q.status === 'failed' || (q.status === 'done' && q.verdict === 'rejected')).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0)).slice(0, 40)
  }
  private renderProblems(): void {
    const items = this.problemItems()
    const tools = allToolProblems()
    const toolHtml = tools.map((p) => `<button class="prob-row" data-goto-line="${esc(p.project)}|${esc(p.path)}|${p.line}|${p.col}"><span class="${p.severity === 'error' ? 'bad' : 'warn'}">${p.severity === 'error' ? '⊗' : '⚠'}</span><span>${esc(p.message)}</span><span class="tdim">${esc(p.path)}:${p.line}:${p.col} · ${esc(p.project)} · ${esc(p.source)}</span></button>`).join('')
    this.$('panel-problems').innerHTML = toolHtml + (items.length
      ? items.map((q) => `<button class="prob-row" data-queue="${esc(q.id)}"><span class="${q.status === 'failed' ? 'bad' : 'warn'}">${q.status === 'failed' ? '⊗' : '⚠'}</span><span>${esc((q.task ?? q.kind).split('\n')[0].slice(0, 140))}</span><span class="tdim">${esc(q.project)} · ${q.status === 'failed' ? 'failed' : 'reviewer rejected'}${q.note ? ` · ${esc(q.note.slice(0, 120))}` : ''} · ${time(q.finishedAt ?? q.createdAt)}</span></button>`).join('')
      : tools.length ? '' : '<div class="sb-empty">No problems have been detected.</div>')
  }
  private renderQueue(): void {
    const items = this.queue.filter((q) => ['running', 'waiting', 'queued'].includes(q.status))
    this.$('panel-queue').innerHTML = items.length ? items.map((q) => this.queueRow(q)).join('') : '<div class="sb-empty">The queue is empty.</div>'
  }

  // ----- status bar -----
  renderStatus(): void {
    const running = this.count('running'), waiting = this.count('waiting')
    const p = this.route.project
    const file = this.route.tab.startsWith('file:') && p ? this.route.tab.slice(5) : ''
    const items = [...reg.status.values()].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    const item = (s: typeof items[number]) => `<button class="sb-it" data-status="${esc(s.id)}" title="${esc(s.tooltip ?? '')}">${esc(s.text)}</button>`
    const unread = reg.toasts.filter((t) => t.at > this.seenToasts).length
    this.$('statusbar').innerHTML = `
      <button class="sb-it remote ${this.connected ? '' : 'off'}" data-cmd="palette" title="${this.connected ? 'Connected to the AI-Worker server' : 'Disconnected — reconnecting'}">⚡ ${this.connected ? 'AI-Worker' : 'Offline'}</button>
      ${p ? `<button class="sb-it" data-expand-only="${esc(p)}" title="Current project">📁 ${esc(p)}</button>` : ''}
      ${items.filter((s) => s.align !== 'right').map(item).join('')}
      <button class="sb-it" data-activity-open="runs" title="Running / maximum at once">${running ? '⟳' : '○'} ${running}/${this.maxParallel}</button>
      ${waiting ? `<button class="sb-it warn" data-cmd="goto-waiting" title="Tasks waiting for your approval">⏳ ${waiting} to approve</button>` : ''}
      <button class="sb-it" data-ptab-open="problems" title="Problems">⊗ ${this.problemCount()}</button>
      <span class="sb-fill"></span>
      ${file ? `<button class="sb-it" data-cmd="file.gotoLine" title="Go to line (Ctrl+G)">${esc(this.deps.cursorInfo(p!, file))}</button><span class="sb-it">${esc(langName(file))}</span>` : ''}
      ${items.filter((s) => s.align === 'right').map(item).join('')}
      <button class="sb-it" data-activity-open="loop" title="Always-on master switch">${this.alwaysOn ? '∞ Always-on' : '∞ Off'}</button>
      <button class="sb-it" data-toggle="auxbar" title="Toggle agent panel (Ctrl+Alt+B)">💬</button>
      <button class="sb-it" data-bell title="Notifications">${unread ? `🔔 ${unread}` : '🔕'}</button>`
  }
  private seenToasts = Date.now()

  // ---------- notifications ----------
  private toast(t: { id: number; message: string; level: string; source?: string; actions?: Array<{ title: string; run: () => void }> }): void {
    let box = document.getElementById('toasts')
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.append(box) }
    if (this.layout.zen && t.level === 'info') return
    const el = document.createElement('div')
    el.className = `toast ${t.level}`
    el.innerHTML = `<span class="toast-ic">${t.level === 'error' ? '⊗' : t.level === 'warn' ? '⚠' : 'ⓘ'}</span><div class="toast-main"><div>${esc(t.message)}</div>${t.source ? `<div class="tdim">Source: ${esc(t.source)}</div>` : ''}
      ${t.actions?.length ? `<div class="toast-acts">${t.actions.map((a, i) => `<button class="wb-btn sm ${i === 0 ? 'primary' : ''}" data-i="${i}">${esc(a.title)}</button>`).join('')}</div>` : ''}</div><button class="toast-x" title="Close">×</button>`
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')
      if (b) { t.actions?.[Number(b.dataset.i)]?.run(); el.remove(); return }
      if ((e.target as HTMLElement).closest('.toast-x')) el.remove()
    })
    box.prepend(el)
    while (box.children.length > 4) box.lastElementChild?.remove()
    if (!t.actions?.length) setTimeout(() => el.remove(), t.level === 'error' ? 12000 : 6000)
    this.renderStatus()
  }
  private showNotificationCenter(): void {
    this.seenToasts = Date.now()
    const items = reg.toasts
    this.menuAt(window.innerWidth - 20, window.innerHeight - 30, [
      { label: items.length ? `NOTIFICATIONS (${items.length})` : 'No new notifications', disabled: true },
      ...items.slice(0, 15).map((t) => ({ label: `${t.level === 'error' ? '⊗' : t.level === 'warn' ? '⚠' : 'ⓘ'} ${t.message.slice(0, 90)}`, hint: time(t.at), run: () => t.actions?.[0]?.run() })),
      ...(items.length ? ['-' as const, { label: 'Clear all notifications', run: () => { reg.toasts = []; this.renderStatus() } }] : []),
    ], 'up')
    this.renderStatus()
  }

  // ---------- context menu ----------
  private menuAt(x: number, y: number, items: Array<'-' | { label: string; hint?: string; key?: string; run?: () => void; disabled?: boolean }>, dir: 'down' | 'up' = 'down'): void {
    this.closeMenu()
    const m = document.createElement('div')
    m.id = 'ctx-menu'
    m.innerHTML = items.map((it, i) => it === '-' ? '<div class="cm-sep"></div>' : `<button class="cm-item" data-mi="${i}" ${it.disabled ? 'disabled' : ''}><span>${esc(it.label)}</span>${it.key ? `<kbd>${esc(it.key)}</kbd>` : it.hint ? `<span class="tdim">${esc(it.hint)}</span>` : ''}</button>`).join('')
    document.body.append(m)
    const r = m.getBoundingClientRect()
    m.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`
    m.style.top = `${dir === 'up' ? Math.max(4, y - r.height) : Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`
    m.addEventListener('click', (e) => {
      const i = (e.target as HTMLElement).closest<HTMLElement>('[data-mi]')?.dataset.mi
      if (i === undefined) return
      const it = items[Number(i)]
      this.closeMenu()
      if (it !== '-' && !it.disabled) it.run?.()
    })
    setTimeout(() => document.addEventListener('mousedown', this.outsideMenu), 0)
  }
  private outsideMenu = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('#ctx-menu')) this.closeMenu() }
  private closeMenu(): void { document.getElementById('ctx-menu')?.remove(); document.removeEventListener('mousedown', this.outsideMenu) }

  private fileMenu(x: number, y: number, project: string, path: string, dir: boolean): void {
    const enc = encodeURIComponent
    const parent = dir ? path : path.split('/').slice(0, -1).join('/')
    const op = async (o: string, body: Record<string, string>, msg: string) => {
      try { await api(`/api/projects/${enc(project)}/fs/${o}`, body); notify(msg, 'info', { source: 'Explorer' }); this.refreshFiles(project) } catch (e) { notify((e as Error).message, 'error', { source: 'Explorer' }) }
    }
    this.menuAt(x, y, [
      ...(dir ? [] : [{ label: 'Open', run: () => this.deps.openFile(project, path) }, '-' as const]),
      { label: 'New File…', run: () => { const n = prompt('File name (you can include folders, e.g. src/new.ts)'); if (n) void op('new-file', { path: join(parent, n) }, `Created ${n}`).then(() => this.deps.openFile(project, join(parent, n))) } },
      { label: 'New Folder…', run: () => { const n = prompt('Folder name'); if (n) void op('new-folder', { path: join(parent, n) }, `Created ${n}/`) } },
      '-',
      ...(path ? [
        { label: 'Rename…', key: 'F2', run: () => { const n = prompt('New name', path.split('/').pop()); if (n && n !== path.split('/').pop()) { const to = join(path.split('/').slice(0, -1).join('/'), n); void op('rename', { path, to }, `Renamed to ${n}`).then(() => this.deps.forgetFile(project, path)) } } },
        { label: 'Delete (to .ai-worker/trash)', run: () => { if (confirm(`Move ${path} to the project's trash (.ai-worker/trash)?`)) void op('delete', { path }, `${path} moved to .ai-worker/trash`).then(() => this.deps.forgetFile(project, path)) } },
        '-' as const,
      ] : []),
      { label: 'Copy Relative Path', run: () => void navigator.clipboard?.writeText(path) },
      { label: 'Copy Path', run: () => { const root = this.projects.find((p) => p.name === project)?.path ?? ''; void navigator.clipboard?.writeText(`${root}${root.includes('\\') ? '\\' : '/'}${path.replace(/\//g, root.includes('\\') ? '\\' : '/')}`) } },
      { label: 'Find in Folder…', run: () => { this.showActivity('search', false); reg.emit('search:focus') } },
      { label: 'Open in Terminal', run: () => { this.showPanel('shell'); reg.emit('terminal:run', dir && path ? `cd "${path}"` : '') } },
      { label: 'Ask the AI team about this', run: () => { this.layout.auxbar = true; this.applyLayout(); const t = document.querySelector<HTMLTextAreaElement>('#ac-text'); if (t) { t.value = `${t.value ? `${t.value}\n` : ''}About \`${path}\`: `; t.focus() } } },
    ])
  }
  private tabMenu(x: number, y: number, key: string): void {
    const t = unkey(key)
    this.menuAt(x, y, [
      { label: 'Close', key: 'Alt+W', run: () => this.closeTab(key) },
      { label: 'Close Others', run: () => { for (const o of this.tabs.filter((o) => tkey(o) !== key)) this.closeTab(tkey(o), true) } },
      { label: 'Close to the Right', run: () => { const i = this.tabs.findIndex((o) => tkey(o) === key); for (const o of this.tabs.slice(i + 1)) this.closeTab(tkey(o), true) } },
      { label: 'Close Saved', run: () => { for (const o of this.tabs.filter((o) => !this.isTabDirty(o))) this.closeTab(tkey(o), true) } },
      { label: 'Close All', run: () => { for (const o of [...this.tabs]) this.closeTab(tkey(o), true) } },
      ...(t.tab.startsWith('file:') && t.project ? ['-' as const, { label: 'Reveal in Explorer', run: () => this.reveal(t.project!, t.tab.slice(5)) }, { label: 'Copy Relative Path', run: () => void navigator.clipboard?.writeText(t.tab.slice(5)) }] : []),
    ])
  }

  // ---------- events ----------
  private bind(): void {
    document.addEventListener('click', (e) => {
      const t = e.target as HTMLElement
      if (!t.closest('#app')) return
      const d = (attr: string) => t.closest<HTMLElement>(`[${attr}]`)?.getAttribute(attr)
      const close = d('data-tab-close')
      if (close) { e.stopPropagation(); this.closeTab(close); return }
      if (t.closest('[data-bell]')) { this.showNotificationCenter(); return }
      if (t.closest('[data-gear]')) { const b = t.closest<HTMLElement>('[data-gear]')!.getBoundingClientRect(); this.gearMenu(b.right + 4, b.bottom); return }
      const toggle = d('data-toggle') as 'sidebar' | 'panel' | 'auxbar' | 'panel-max' | null
      if (toggle) { this.toggle(toggle); return }
      const act = d('data-activity')
      if (act) { this.showActivity(act); return }
      const actOpen = d('data-activity-open')
      if (actOpen) { this.showActivity(actOpen, false); return }
      const ptab = d('data-ptab-open')
      if (ptab) { this.showPanel(ptab); return }
      const st = d('data-status')
      if (st) { const s = reg.status.get(st); if (s?.onClick) s.onClick(); else if (s?.command) reg.run(s.command); return }
      const va = d('data-view-act')
      if (va) { reg.sidebars.get(this.layout.activity)?.actions?.[Number(va)]?.run(); return }
      const go = d('data-go')
      if (go) { const [p, tab] = go.split('|'); this.deps.go(p || null, tab); this.closeDrawersOnPhone(); return }
      const g = d('data-open-global')
      if (g) { this.deps.go(null, g); this.closeDrawersOnPhone(); return }
      const fdir = d('data-fdir')
      if (fdir) {
        if (this.fileOpen.has(fdir)) this.fileOpen.delete(fdir)
        else { this.fileOpen.add(fdir); const i = fdir.indexOf('|'); if (!this.fileKids.has(fdir)) void this.loadDir(fdir.slice(0, i), fdir.slice(i + 1)) }
        this.renderSidebar(); return
      }
      const file = d('data-file')
      if (file && file.includes('|')) { const i = file.indexOf('|'); this.deps.openFile(file.slice(0, i), file.slice(i + 1)); this.closeDrawersOnPhone(); return }
      if (t.closest('[data-tl-toggle]')) { this.timelineOpen = !this.timelineOpen; localStorage.setItem('aiw.timelineOpen', this.timelineOpen ? '1' : '0'); this.renderSidebar(); return }
      const tl = d('data-tl')
      if (tl && this.route.project && this.route.tab.startsWith('file:')) { void compareWithVersion(this.route.project, this.route.tab.slice(5), tl, t.closest<HTMLElement>('[data-tl]')!.dataset.tlLabel ?? tl); return }
      const gl = d('data-goto-line')
      if (gl) { const [p, path, line, col] = gl.split('|'); this.deps.openFile(p, path, Number(line), col ? Number(col) : undefined); return }
      const rv = d('data-reveal')
      if (rv) { const i = rv.indexOf('|'); this.reveal(rv.slice(0, i), rv.slice(i + 1) + '/x'); return }
      const tabOpen = d('data-tab-open')
      if (tabOpen) { const r = unkey(tabOpen); this.deps.go(r.project, r.tab); this.closeDrawersOnPhone(); return }
      const ex = d('data-expand')
      if (ex) { if (this.expanded.has(ex)) this.expanded.delete(ex); else this.expanded.add(ex); if (this.route.project !== ex && !this.expanded.has(ex) === false) this.deps.go(ex, 'team'); else this.renderSidebar(); return }
      const exo = d('data-expand-only')
      if (exo) { this.expanded.add(exo); this.showActivity('explorer', false); return }
      const qid = d('data-queue')
      if (qid) { this.openQueue(qid); this.closeDrawersOnPhone(); return }
      const cyc = d('data-loop-cycle')
      if (cyc) { void api(`/api/projects/${encodeURIComponent(cyc)}/discover`, {}).then(() => this.deps.go(cyc, 'watch')).catch((err: Error) => notify(err.message, 'error')); return }
      const cmd = d('data-cmd')
      if (cmd) { this.runCommand(cmd); return }
      if (t.closest('#command-center')) { this.openPalette('commands'); return }
      if (t.closest('#tl-toggle-side')) { this.toggle('sidebar'); return }
      if (t.id === 'palette') this.closePalette()
    })
    document.addEventListener('contextmenu', (e) => {
      const t = e.target as HTMLElement
      const f = t.closest<HTMLElement>('[data-ctx-file]')?.dataset.ctxFile
      const dd = t.closest<HTMLElement>('[data-ctx-dir]')?.dataset.ctxDir
      const tab = t.closest<HTMLElement>('[data-ctx-tab]')?.dataset.ctxTab
      if (!f && dd === undefined && !tab) return
      e.preventDefault()
      if (tab) { this.tabMenu(e.clientX, e.clientY, tab); return }
      const key = (f ?? dd)!
      const i = key.indexOf('|')
      this.fileMenu(e.clientX, e.clientY, key.slice(0, i), key.slice(i + 1), !f)
    })
    // middle-click closes a tab; drag to reorder
    document.addEventListener('auxclick', (e) => { const k = (e.target as HTMLElement).closest<HTMLElement>('[data-tab-open]')?.dataset.tabOpen; if (e.button === 1 && k && (e.target as HTMLElement).closest('#editor-tabs')) { e.preventDefault(); this.closeTab(k) } })
    let dragKey = ''
    document.addEventListener('dragstart', (e) => { dragKey = (e.target as HTMLElement).closest<HTMLElement>('.etab')?.dataset.tabOpen ?? '' })
    // a file tab dropped on the right group (or the right part of the editor) moves there
    const groups = document.getElementById('editor-groups')
    const sideZone = (e: DragEvent): boolean => {
      if (!dragKey.includes('|file:')) return false
      const el = e.target as HTMLElement
      if (el.closest('#side-group')) return true
      const cw = el.closest<HTMLElement>('#canvas-wrap')
      if (!cw) return false
      const r = cw.getBoundingClientRect()
      return e.clientX > r.right - r.width * 0.3
    }
    document.addEventListener('dragover', (e) => {
      if (!dragKey) return
      const side = sideZone(e)
      groups?.classList.toggle('drop-right', side)
      if (side || (e.target as HTMLElement).closest('.etab')) e.preventDefault()
    })
    document.addEventListener('dragend', () => { dragKey = ''; groups?.classList.remove('drop-right') })
    document.addEventListener('drop', (e) => {
      groups?.classList.remove('drop-right')
      if (dragKey && sideZone(e)) {
        e.preventDefault()
        const t = this.tabs.find((x) => tkey(x) === dragKey)
        dragKey = ''
        if (t?.project) reg.emit('tab:toSide', { project: t.project, path: t.tab.slice(5), key: tkey(t) })
        return
      }
      const over = (e.target as HTMLElement).closest<HTMLElement>('.etab')?.dataset.tabOpen
      if (!dragKey || !over || over === dragKey) return
      e.preventDefault()
      const from = this.tabs.findIndex((t) => tkey(t) === dragKey), to = this.tabs.findIndex((t) => tkey(t) === over)
      const [m] = this.tabs.splice(from, 1); this.tabs.splice(to, 0, m); dragKey = ''
      this.saveTabs(); this.renderTabs()
    })
    document.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement
      if (t.dataset.loopMaster !== undefined) { void this.deps.toggleAlwaysOn(t.checked); return }
      const name = t.dataset.loopToggle
      if (name) {
        if (t.checked && !confirm(`Turn on always-on for ${name}? The PO will keep proposing improvements; nothing goes to a live server unless you allow it in Project settings.`)) { t.checked = false; return }
        void api(`/api/projects/${encodeURIComponent(name)}/autopilot`, { enabled: t.checked }).then(() => this.deps.reloadProjects()).catch((err: Error) => { notify(err.message, 'error'); t.checked = !t.checked })
      }
    })
    document.addEventListener('keydown', (e) => this.onKey(e), true)
    document.addEventListener('keyup', () => { if (this.route.tab.startsWith('file:')) this.renderStatus() })
    document.addEventListener('mouseup', () => { if (this.route.tab.startsWith('file:')) setTimeout(() => this.renderStatus(), 0) })
    this.bindSashes()
    window.addEventListener('resize', () => {
      if (window.innerWidth < 760 && this.layout.sidebar && this.layout.auxbar) { this.layout.auxbar = false; this.applyLayout() }
    })
    window.addEventListener('beforeunload', (e) => { if (this.tabs.some((t) => this.isTabDirty(t))) { e.preventDefault(); e.returnValue = '' } })
  }

  private gearMenu(x: number, y: number): void {
    this.menuAt(x, y, [
      { label: 'Command Palette…', key: 'Ctrl+Shift+P', run: () => this.openPalette('commands') },
      '-',
      { label: 'Settings', key: 'Ctrl+,', run: () => this.deps.go(null, 'settings') },
      { label: 'Preferences (editor, theme)', run: () => this.deps.go(null, 'ext:core.prefs') },
      { label: 'Extensions', key: 'Ctrl+Shift+X', run: () => this.showActivity('extensions', false) },
      { label: 'Keyboard Shortcuts', key: 'Ctrl+K Ctrl+S', run: () => this.deps.go(null, 'ext:core.keys') },
      '-',
      { label: 'Color Theme', key: 'Ctrl+K Ctrl+T', run: () => this.openPalette('theme') },
      { label: 'Zen Mode', key: 'Ctrl+K Z', run: () => this.toggle('zen') },
    ], 'up')
  }

  private openQueue(id: string): void {
    const q = this.queue.find((x) => x.id === id)
    if (!q) return
    if (q.status === 'running') { this.deps.go(q.project, 'watch'); return }
    if (q.status === 'waiting' || q.status === 'queued') { this.deps.go(q.project, 'task'); return }
    if (q.runId) this.deps.openRun(q.project, q.runId)
    else this.deps.go(q.project, 'results')
  }

  closeTab(key: string, quiet = false): void {
    const i = this.tabs.findIndex((t) => tkey(t) === key)
    if (i < 0) return
    const t = this.tabs[i]
    if (t.tab.startsWith('file:') && t.project && !this.deps.closeFile(t.project, t.tab.slice(5))) return
    const wasActive = same(t, this.route)
    this.tabs.splice(i, 1)
    this.saveTabs()
    if (wasActive) {
      const next = this.tabs[Math.min(i, this.tabs.length - 1)]
      if (next) this.deps.go(next.project, next.tab)
      else this.deps.go(null, 'home')
    } else if (!quiet) this.render()
    else this.renderTabs()
  }

  private onKey(e: KeyboardEvent): void {
    const k = e.key.toLowerCase()
    const mod = e.ctrlKey || e.metaKey
    const pal = this.$('palette')
    if (!pal.classList.contains('hidden')) { this.paletteKey(e); return }
    if (document.getElementById('ctx-menu') && e.key === 'Escape') { this.closeMenu(); return }
    const stop = () => { e.preventDefault(); e.stopPropagation() }
    // Ctrl+K chords
    if (this.chord) {
      this.chord = false
      if (k === 'control' || k === 'meta') { this.chord = true; return }
      stop()
      if (k === 'z' && !mod) return this.toggle('zen')
      if (k === 't' && mod) return this.openPalette('theme')
      if (k === 's' && mod) return this.deps.go(null, 'ext:core.keys')
      if (k === 's' && !mod) return this.deps.saveAll()
      if (k === 'w' && !mod) { for (const t of [...this.tabs]) this.closeTab(tkey(t), true); return }
      if (k === 'u' && !mod) { for (const t of this.tabs.filter((o) => !this.isTabDirty(o))) this.closeTab(tkey(t), true); return }
      if (k === 'r' && !mod && this.route.tab.startsWith('file:')) return this.reveal(this.route.project!, this.route.tab.slice(5))
      if (k === 'o' && mod) return this.runCommand('new-project')
      if (k === 'v' && !mod) return void reg.run('md.preview')
      return
    }
    // keys typed in the right editor group belong to that editor (its own save / AI edit)
    if ((e.target as HTMLElement).closest('#side-group .cm-editor') && mod && !e.shiftKey && (k === 's' || k === 'i')) return
    const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable], .cm-editor')
    if (mod && !e.shiftKey && !e.altKey && k === 'k' && !(e.target as HTMLElement).closest('input, textarea, select')) { stop(); this.chord = true; return }
    if (mod && e.shiftKey && k === 'p') { stop(); this.openPalette('commands'); return }
    if (mod && !e.shiftKey && k === 'p') { stop(); this.openPalette('files'); return }
    if (e.key === 'F1') { stop(); this.openPalette('commands'); return }
    if (mod && e.altKey && k === 'b') { stop(); this.toggle('auxbar'); return }
    if (mod && !e.shiftKey && k === 'b') { stop(); this.toggle('sidebar'); return }
    if (mod && k === 'j') { stop(); this.toggle('panel'); return }
    if (mod && e.key === '`') { stop(); if (this.layout.panel && this.layout.panelTab === 'shell') this.toggle('panel'); else { this.showPanel('shell'); setTimeout(() => document.querySelector<HTMLInputElement>('.term-cmd')?.focus(), 50) } return }
    if (mod && k === ',') { stop(); this.deps.go(null, 'settings'); return }
    if (mod && e.shiftKey && k === 'e') { stop(); this.showActivity('explorer', false); return }
    if (mod && e.shiftKey && k === 'f') { stop(); this.showActivity('search', false); reg.emit('search:focus', window.getSelection()?.toString() || undefined); return }
    if (mod && e.shiftKey && k === 'x') { stop(); this.showActivity('extensions', false); return }
    if (mod && e.shiftKey && k === 'g' && reg.sidebars.has('git.scm')) { stop(); this.showActivity('git.scm', false); return }
    if (mod && e.shiftKey && k === 'r') { stop(); this.showActivity('runs', false); return }
    if (mod && e.shiftKey && k === 'n') { stop(); this.runCommand('new-task'); return }
    if (mod && !e.shiftKey && k === 's' && this.route.tab.startsWith('file:')) { stop(); this.deps.saveActive(); return }
    if (mod && e.altKey && k === 's') { stop(); this.deps.saveAll(); return }
    if (mod && !e.shiftKey && k === 'g' && this.route.tab.startsWith('file:') && !(e.target as HTMLElement).closest('.cm-editor')) { stop(); this.runCommand('file.gotoLine'); return }
    if (e.altKey && k === 'z') { stop(); setPrefs({ wordWrap: !prefs().wordWrap }); return }
    if (e.altKey && k === 'w') { stop(); this.closeTab(tkey(this.route)); return }
    if (mod && (e.key === 'PageDown' || e.key === 'PageUp')) {
      stop()
      const i = this.tabs.findIndex((t) => same(t, this.route))
      const n = this.tabs[(i + (e.key === 'PageDown' ? 1 : -1) + this.tabs.length) % this.tabs.length]
      if (n) this.deps.go(n.project, n.tab)
      return
    }
    // any other command (core or plugin) with a single-key-combo shortcut
    if (mod || e.altKey || /^F\d+$/.test(e.key)) {
      const combo = keyCombo(e)
      for (const c of reg.commands.values()) if (c.key && !c.key.includes(' ') && c.key.toLowerCase() === combo.toLowerCase()) { stop(); reg.run(c.id); return }
    }
    if (typing) return
    if (mod && /^[1-6]$/.test(e.key) && this.route.project) { stop(); this.deps.go(this.route.project, PROJECT_VIEWS[+e.key - 1]); return }
    if (e.key === 'Escape') { if (this.layout.zen && this.escAt && Date.now() - this.escAt < 600) this.toggle('zen'); this.escAt = Date.now(); this.closeDrawersOnPhone() }
  }
  private escAt = 0

  // ---------- sashes ----------
  private bindSashes(): void {
    document.querySelectorAll<HTMLElement>('.sash').forEach((s) => {
      s.addEventListener('pointerdown', (e) => {
        e.preventDefault()
        s.setPointerCapture(e.pointerId)
        s.classList.add('drag')
        const which = s.dataset.sash!
        const start = { x: e.clientX, y: e.clientY, side: this.layout.sideW, panel: this.layout.panelH, aux: this.layout.auxW }
        const move = (ev: PointerEvent) => {
          if (which === 'sidebar') this.layout.sideW = clamp(start.side + ev.clientX - start.x, 170, 560)
          if (which === 'auxbar') this.layout.auxW = clamp(start.aux - (ev.clientX - start.x), 260, 640)
          if (which === 'panel') this.layout.panelH = clamp(start.panel - (ev.clientY - start.y), 90, window.innerHeight - 200)
          this.applyLayout()
        }
        const up = () => { s.classList.remove('drag'); s.removeEventListener('pointermove', move); s.removeEventListener('pointerup', up); this.save() }
        s.addEventListener('pointermove', move)
        s.addEventListener('pointerup', up)
      })
      s.addEventListener('dblclick', () => {
        if (s.dataset.sash === 'sidebar') this.layout.sideW = 260
        if (s.dataset.sash === 'auxbar') this.layout.auxW = 340
        if (s.dataset.sash === 'panel') this.layout.panelH = 240
        this.save(); this.applyLayout()
      })
    })
  }

  // ---------- commands ----------
  private registerCommands(): void {
    const P = () => this.route.project ?? this.projects[0]?.name ?? null
    const file = () => this.route.tab.startsWith('file:') && this.route.project ? { project: this.route.project, path: this.route.tab.slice(5) } : null
    const newIn = (folder: boolean) => {
      const p = P(); if (!p) return
      const f = file()
      const base = f ? f.path.split('/').slice(0, -1).join('/') : ''
      const n = prompt(folder ? 'New folder (path inside the project)' : 'New file (path inside the project)', base ? `${base}/` : '')
      if (!n) return
      void api(`/api/projects/${encodeURIComponent(p)}/fs/${folder ? 'new-folder' : 'new-file'}`, { path: n }).then(() => { this.refreshFiles(p); if (!folder) this.deps.openFile(p, n) }).catch((e: Error) => notify(e.message, 'error', { source: 'Explorer' }))
    }
    const C: CommandDef[] = [
      { id: 'new-task', title: 'Task: New Task…', key: 'Ctrl+Shift+N', run: () => this.runCommand('new-task') },
      { id: 'new-project', title: 'Project: New Project…', key: 'Ctrl+K Ctrl+O', run: () => this.runCommand('new-project') },
      { id: 'home', title: 'View: Welcome (All Projects)', run: () => this.deps.go(null, 'home') },
      { id: 'quickOpen', title: 'Go to File…', key: 'Ctrl+P', run: () => this.openPalette('files') },
      { id: 'gotoView', title: 'Go to Project View or Run…', run: () => this.openPalette('goto') },
      { id: 'file.new', title: 'File: New File…', run: () => newIn(false) },
      { id: 'file.newFolder', title: 'File: New Folder…', run: () => newIn(true) },
      { id: 'file.save', title: 'File: Save', key: 'Ctrl+S', run: () => this.deps.saveActive() },
      { id: 'file.saveAll', title: 'File: Save All', key: 'Ctrl+K S', run: () => this.deps.saveAll() },
      { id: 'file.revert', title: 'File: Revert File', run: () => this.deps.revertActive() },
      { id: 'file.reveal', title: 'File: Reveal Active File in Explorer', key: 'Ctrl+K R', run: () => { const f = file(); if (f) this.reveal(f.project, f.path) } },
      { id: 'file.copyPath', title: 'File: Copy Relative Path of Active File', run: () => { const f = file(); if (f) void navigator.clipboard?.writeText(f.path) } },
      { id: 'editor.workspaceSymbol', title: 'Go to Symbol in Workspace… (or type # in Ctrl+P)', key: 'Ctrl+Alt+T', run: () => this.openSymbols() },
      { id: 'file.gotoLine', title: 'Go to Line…', key: 'Ctrl+G', run: () => { const f = file(); const n = Number(prompt('Go to line')); if (f && n) this.deps.openFile(f.project, f.path, n) } },
      { id: 'search.find', title: 'Search: Find in Files', key: 'Ctrl+Shift+F', run: () => { this.showActivity('search', false); reg.emit('search:focus') } },
      { id: 'view.sidebar', title: 'View: Toggle Primary Side Bar', key: 'Ctrl+B', run: () => this.toggle('sidebar') },
      { id: 'view.panel', title: 'View: Toggle Panel', key: 'Ctrl+J', run: () => this.toggle('panel') },
      { id: 'view.aux', title: 'View: Toggle Agent Panel', key: 'Ctrl+Alt+B', run: () => this.toggle('auxbar') },
      { id: 'view.maxPanel', title: 'View: Maximize Panel', run: () => this.toggle('panel-max') },
      { id: 'view.zen', title: 'View: Toggle Zen Mode', key: 'Ctrl+K Z', run: () => this.toggle('zen') },
      { id: 'view.explorer', title: 'View: Show Explorer', key: 'Ctrl+Shift+E', run: () => this.showActivity('explorer', false) },
      { id: 'view.runs', title: 'View: Show Runs', key: 'Ctrl+Shift+R', run: () => this.showActivity('runs', false) },
      { id: 'view.extensions', title: 'View: Show Extensions', key: 'Ctrl+Shift+X', run: () => this.showActivity('extensions', false) },
      { id: 'view.closeEditor', title: 'View: Close Editor', key: 'Alt+W', run: () => this.closeTab(tkey(this.route)) },
      { id: 'view.closeAll', title: 'View: Close All Editors', key: 'Ctrl+K W', run: () => { for (const t of [...this.tabs]) this.closeTab(tkey(t), true) } },
      { id: 'view.nextEditor', title: 'View: Next Editor', key: 'Ctrl+PageDown', run: () => this.onKey(new KeyboardEvent('keydown', { key: 'PageDown', ctrlKey: true })) },
      { id: 'view.resetLayout', title: 'View: Reset Layout', run: () => { localStorage.removeItem(LAYOUT_KEY); location.reload() } },
      { id: 'view.reload', title: 'Developer: Reload Window', run: () => location.reload() },
      { id: 'loop.open', title: 'Loop: Open Improvement Loop', run: () => this.deps.go(null, 'loop') },
      { id: 'loop.master', title: 'Loop: Toggle Always-on Master Switch', run: () => void this.deps.toggleAlwaysOn(!this.alwaysOn) },
      { id: 'panel.agents', title: 'Panel: Show Agents Output', run: () => this.showPanel('terminal') },
      { id: 'panel.output', title: 'Panel: Show Output (Detailed Log)', run: () => this.showPanel('output') },
      { id: 'panel.problems', title: 'Panel: Show Problems', run: () => this.showPanel('problems') },
      { id: 'panel.queue', title: 'Panel: Show Queue', run: () => this.showPanel('queue') },
      { id: 'terminal.toggle', title: 'Terminal: Toggle Terminal', key: 'Ctrl+`', run: () => { this.showPanel('shell'); setTimeout(() => document.querySelector<HTMLInputElement>('.term-cmd')?.focus(), 50) } },
      { id: 'lib.agents', title: 'Library: Agent Library', run: () => this.deps.go(null, 'agents') },
      { id: 'lib.skills', title: 'Library: Skills', run: () => this.deps.go(null, 'skills') },
      { id: 'pref.settings', title: 'Preferences: Open Settings', key: 'Ctrl+,', run: () => this.deps.go(null, 'settings') },
      { id: 'pref.prefs', title: 'Preferences: Editor & Workbench', run: () => this.deps.go(null, 'ext:core.prefs') },
      { id: 'pref.keys', title: 'Preferences: Keyboard Shortcuts', key: 'Ctrl+K Ctrl+S', run: () => this.deps.go(null, 'ext:core.keys') },
      { id: 'pref.theme', title: 'Preferences: Color Theme', key: 'Ctrl+K Ctrl+T', run: () => this.openPalette('theme') },
      { id: 'pref.wordWrap', title: 'View: Toggle Word Wrap', key: 'Alt+Z', run: () => setPrefs({ wordWrap: !prefs().wordWrap }) },
      { id: 'pref.zoomIn', title: 'View: Zoom In', run: () => setPrefs({ uiScale: Math.min(150, prefs().uiScale + 10) }) },
      { id: 'pref.zoomOut', title: 'View: Zoom Out', run: () => setPrefs({ uiScale: Math.max(70, prefs().uiScale - 10) }) },
      { id: 'pref.zoomReset', title: 'View: Reset Zoom', run: () => setPrefs({ uiScale: 100 }) },
      { id: 'notifications.show', title: 'Notifications: Show Notifications', run: () => this.showNotificationCenter() },
      { id: 'notifications.clear', title: 'Notifications: Clear All', run: () => { reg.toasts = []; document.getElementById('toasts')?.replaceChildren(); this.renderStatus() } },
    ]
    for (const c of C) reg.commands.set(c.id, c)
  }

  runCommand(id: string): void {
    const P = this.route.project ?? this.projects[0]?.name ?? null
    if (id === 'palette') return this.openPalette('commands')
    if (id === 'new-task') { if (P) this.deps.go(P, 'task'); else this.deps.go(null, 'wizard'); return }
    if (id === 'new-project') { this.deps.go(null, 'wizard'); return }
    if (id === 'collapse') { this.expanded.clear(); this.fileOpen.clear(); this.renderSidebar(); return }
    if (id === 'refresh') { this.deps.reloadProjects(); this.refreshFiles(); return }
    if (id === 'show-queue') { this.showPanel('queue'); return }
    if (id === 'goto-waiting') { const w = this.queue.find((q) => q.status === 'waiting'); this.deps.go(w?.project ?? P, 'task'); return }
    reg.run(id)
  }

  // ---------- palette ----------
  private items(): PaletteItem[] {
    const mode = this.paletteMode
    if (mode === 'pick') return this.pickItems
    if (mode === 'theme') {
      return [...reg.themes.values()].map((t) => ({ id: t.id, label: t.label, hint: t.plugin ? `from ${t.plugin}` : t.type ?? '', run: () => applyTheme(t.id), preview: () => applyTheme(t.id) }))
    }
    const views: PaletteItem[] = []
    for (const p of this.projects) for (const v of PROJECT_VIEWS) views.push({ id: `go:${p.name}:${v}`, label: `${VIEW[v][0]} ${p.name} › ${VIEW[v][1]}`, hint: 'view', run: () => this.deps.go(p.name, v) })
    const runs: PaletteItem[] = this.runs.slice(0, 40).map((r) => ({ id: `run:${r.project}:${r.id}`, label: `▶ ${r.task.split('\n')[0].slice(0, 80)}`, hint: `run · ${r.project} · ${time(r.startedAt)}`, run: () => this.deps.openRun(r.project, r.id) }))
    if (mode === 'goto') return [...views, ...runs]
    if (mode === 'symbols') {
      const p = this.route.project ?? this.projects[0]?.name
      const KIND: Record<string, string> = { class: '◆', interface: '◇', enum: '▤', type: 'T', fn: 'ƒ', method: 'ƒ', heading: '#', section: '§' }
      return (p ? this.quickSyms.get(p) ?? [] : []).map((x) => ({ id: `s:${x.path}:${x.line}`, label: `${KIND[x.kind] ?? '•'} ${x.name}`, hint: `${x.path}:${x.line}`, run: () => this.deps.openFile(p!, x.path, x.line) }))
    }
    if (mode === 'files') {
      const p = this.route.project ?? this.projects[0]?.name
      const files = p ? this.quickFiles.get(p) : undefined
      const recent = this.tabs.filter((t) => t.tab.startsWith('file:')).map((t) => ({ id: `f:${tkey(t)}`, label: `${fileIcon(t.tab)} ${t.tab.slice(5).split('/').pop()}`, hint: `recently opened · ${t.tab.slice(5)}`, run: () => this.deps.openFile(t.project!, t.tab.slice(5)) }))
      const all = (files ?? []).map((f) => ({ id: `f:${p}|${f}`, label: `${fileIcon(f)} ${f.split('/').pop()}`, hint: f, run: () => this.deps.openFile(p!, f) }))
      return [...recent, ...all, ...views]
    }
    const cmds: PaletteItem[] = [...reg.commands.values()].map((c) => ({ id: c.id, label: c.title, hint: c.plugin ? `${c.plugin}` : c.hint, key: c.key, run: () => reg.run(c.id) }))
    for (const p of this.projects) cmds.push({ id: `cycle:${p.name}`, label: `Loop: Run One Improvement Cycle for ${p.name}`, run: () => void api(`/api/projects/${encodeURIComponent(p.name)}/discover`, {}).then(() => this.deps.go(p.name, 'watch')).catch((e: Error) => notify(e.message, 'error')) })
    return cmds
  }

  /** Symbols of the current project for "#" in quick open / Ctrl+Alt+T (cached for a minute). */
  async loadSymbols(): Promise<void> {
    const p = this.route.project ?? this.projects[0]?.name
    if (!p || this.quickSyms.has(p)) return
    try {
      this.quickSyms.set(p, (await api<{ symbols: Array<{ name: string; kind: string; line: number; path: string }> }>(`/api/projects/${encodeURIComponent(p)}/symbols`)).symbols)
      if (!this.$('palette').classList.contains('hidden')) this.renderPalette()
    } catch { /* offline */ }
    setTimeout(() => this.quickSyms.delete(p), 60000)
  }

  /** Quick open in symbol mode, like VS Code's Ctrl+T. */
  openSymbols(): void {
    this.openPalette('files')
    const input = this.$('palette').querySelector<HTMLInputElement>('#pal-input')!
    input.value = '#'
    input.dispatchEvent(new Event('input'))
  }

  /** Let the user pick one item (like VS Code's quick pick). Resolves with the item id, or null when dismissed. */
  quickPick(items: Array<{ id: string; label: string; hint?: string }>, placeholder = 'Select an item'): Promise<string | null> {
    this.pickDone?.(null)
    return new Promise((resolve) => {
      this.pickDone = resolve
      this.pickPlaceholder = placeholder
      this.pickItems = items.map((i) => ({ ...i, run: () => { const d = this.pickDone; this.pickDone = null; d?.(i.id) } }))
      this.openPalette('pick')
    })
  }

  openPalette(mode: 'commands' | 'goto' | 'theme' | 'files' | 'pick' | 'symbols'): void {
    if (mode !== 'pick' && this.pickDone) { const d = this.pickDone; this.pickDone = null; d(null) }
    this.paletteMode = mode
    this.paletteSel = 0
    this.paletteThemeBefore = currentTheme()
    const pal = this.$('palette')
    pal.classList.remove('hidden')
    const ph: Record<string, string> = { pick: this.pickPlaceholder, commands: 'Type a command (remove ">" to search files and views)', goto: 'Go to a project view or a run', theme: 'Select Color Theme (Up/Down to preview)', files: 'Search files by name (type ">" for commands)' }
    pal.innerHTML = `<div class="pal-box"><input id="pal-input" autocomplete="off" spellcheck="false" placeholder="${esc(ph[mode] ?? '')}" value="${mode === 'commands' ? '&gt;' : ''}"><div id="pal-list"></div></div>`
    const input = pal.querySelector<HTMLInputElement>('#pal-input')!
    input.addEventListener('input', () => {
      if (this.paletteMode === 'files' && input.value.startsWith('>')) this.paletteMode = 'commands'
      else if (this.paletteMode === 'commands' && !input.value.startsWith('>')) this.paletteMode = 'files'
      else if (this.paletteMode === 'files' && input.value.startsWith('#')) { this.paletteMode = 'symbols'; void this.loadSymbols() }
      else if (this.paletteMode === 'symbols' && !input.value.startsWith('#')) this.paletteMode = 'files'
      this.paletteSel = 0; this.renderPalette()
    })
    pal.querySelector('#pal-list')!.addEventListener('click', (e) => {
      const i = (e.target as HTMLElement).closest<HTMLElement>('[data-pi]')?.dataset.pi
      if (i !== undefined) { this.paletteSel = +i; this.pickPalette() }
    })
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
    if (mode === 'theme') this.paletteSel = Math.max(0, [...reg.themes.keys()].indexOf(currentTheme()))
    this.renderPalette()
    if (mode === 'files') void this.loadQuickFiles()
  }
  private async loadQuickFiles(): Promise<void> {
    const p = this.route.project ?? this.projects[0]?.name
    if (!p || this.quickFiles.has(p)) return
    try { this.quickFiles.set(p, (await api<{ files: string[] }>(`/api/projects/${encodeURIComponent(p)}/files`)).files); if (!this.$('palette').classList.contains('hidden')) this.renderPalette() } catch { /* offline */ }
    setTimeout(() => this.quickFiles.delete(p), 60000)
  }
  closePalette(cancel = true): void {
    if (cancel && this.paletteMode === 'pick' && this.pickDone) { const d = this.pickDone; this.pickDone = null; d(null) }
    if (cancel && this.paletteMode === 'theme' && this.paletteThemeBefore) applyTheme(this.paletteThemeBefore)
    this.$('palette').classList.add('hidden')
  }
  private matches(): PaletteItem[] {
    const raw = this.$('palette').querySelector<HTMLInputElement>('#pal-input')?.value ?? ''
    const items = this.items()
    const q = raw.replace(/^[>#]/, '').trim().toLowerCase()
    if (!q) return items.slice(0, 80)
    const words = q.split(/\s+/)
    return items
      .map((c) => {
        const label = c.label.toLowerCase(), hay = `${label} ${(c.hint ?? '').toLowerCase()}`
        if (!words.every((w) => hay.includes(w))) return null
        const at = label.indexOf(words[0])
        return { c, score: (at < 0 ? 100 : at) + (label.length / 100) }
      })
      .filter((x): x is { c: PaletteItem; score: number } => !!x)
      .sort((a, b) => a.score - b.score).slice(0, 80).map((x) => x.c)
  }
  private renderPalette(): void {
    const items = this.matches()
    this.paletteSel = clamp(this.paletteSel, 0, Math.max(0, items.length - 1))
    const list = this.$('palette').querySelector('#pal-list')!
    list.innerHTML = items.length
      ? items.map((c, i) => `<button class="pal-item ${i === this.paletteSel ? 'sel' : ''}" data-pi="${i}"><span>${esc(c.label)}</span>${c.hint ? `<span class="tdim">${esc(c.hint)}</span>` : ''}${c.key ? `<kbd>${esc(c.key)}</kbd>` : ''}</button>`).join('')
      : `<div class="sb-empty">${this.paletteMode === 'files' && !this.quickFiles.size ? 'Loading files…' : this.paletteMode === 'symbols' && !this.quickSyms.size ? 'Indexing symbols…' : 'No matching results'}</div>`
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
    if (this.paletteMode === 'theme') items[this.paletteSel]?.preview?.()
  }
  private pickPalette(): void {
    const c = this.matches()[this.paletteSel]
    this.closePalette(false)
    c?.run()
  }
  private paletteKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { e.preventDefault(); this.closePalette(); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); this.paletteSel++; this.renderPalette(); return }
    if (e.key === 'ArrowUp') { e.preventDefault(); this.paletteSel--; this.renderPalette(); return }
    if (e.key === 'Enter') { e.preventDefault(); this.pickPalette() }
  }
}

/** "Ctrl+Shift+B" style name of a key event (layout-independent letters/digits). */
function keyCombo(e: KeyboardEvent): string {
  const c = e.code
  const key = /^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) : c === 'Backquote' ? '`' : c === 'Backslash' ? '\\' : c === 'Comma' ? ',' : c === 'Period' ? '.' : c === 'Slash' ? '/' : e.key.length === 1 ? e.key.toUpperCase() : e.key
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.shiftKey && 'Shift', e.altKey && 'Alt', key].filter(Boolean).join('+')
}

const same = (a: Route, b: Route) => a.tab === b.tab && (a.project ?? null) === (b.project ?? null)
export const tkey = (r: Route) => `${r.project ?? ''}|${r.tab}`
const unkey = (k: string): Route => { const i = k.indexOf('|'); return { project: k.slice(0, i) || null, tab: k.slice(i + 1) } }
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const join = (dir: string, name: string) => (dir ? `${dir.replace(/\/$/, '')}/${name.replace(/^\//, '')}` : name.replace(/^\//, ''))
const fmtSize = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`
function langName(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const m: Record<string, string> = { ts: 'TypeScript', tsx: 'TypeScript JSX', js: 'JavaScript', mjs: 'JavaScript', jsx: 'JavaScript JSX', json: 'JSON', md: 'Markdown', html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', php: 'PHP', py: 'Python', sql: 'SQL', sh: 'Shell', ps1: 'PowerShell', yml: 'YAML', yaml: 'YAML', txt: 'Plain Text' }
  return m[ext] ?? 'Plain Text'
}
function time(ms?: number): string {
  if (!ms) return ''
  const d = new Date(ms), now = new Date()
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}
