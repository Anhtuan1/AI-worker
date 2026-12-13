// dashboard/src/ext.ts
// Contribution registry + plugin host. Core features and plugins register the same things here:
// commands, side bar views (activity bar icons), editor views, panel tabs, status bar items and color themes.
// The shell renders whatever is registered and re-renders when something changes.
import { api, esc } from './api.js'

export interface CommandDef { id: string; title: string; key?: string; hint?: string; plugin?: string; run: (...args: any[]) => unknown }
export interface SidebarView { id: string; title: string; icon: string; plugin?: string; order?: number; render(el: HTMLElement): void | (() => void); actions?: Array<{ icon: string; title: string; run: () => void }> }
export interface EditorView { id: string; title: string; icon: string; plugin?: string; projectScoped?: boolean; render(el: HTMLElement, ctx: { project: string | null }): void | (() => void) }
export interface PanelView { id: string; title: string; plugin?: string; render(el: HTMLElement): void | (() => void) }
export interface StatusItem { id: string; text: string; tooltip?: string; command?: string; onClick?: () => void; align?: 'left' | 'right'; plugin?: string; priority?: number }
export interface Theme { id: string; label: string; type?: 'dark' | 'light'; vars: Record<string, string>; css?: string; plugin?: string }
export interface Toast { id: number; message: string; level: 'info' | 'warn' | 'error'; source?: string; at: number; actions?: Array<{ title: string; run: () => void }> }

type Listener = () => void

class Registry {
  commands = new Map<string, CommandDef>()
  sidebars = new Map<string, SidebarView>()
  editors = new Map<string, EditorView>()
  panels = new Map<string, PanelView>()
  status = new Map<string, StatusItem>()
  themes = new Map<string, Theme>()
  toasts: Toast[] = []
  private listeners = new Set<Listener>()
  private eventHandlers = new Map<string, Set<(d: any) => void>>()
  private timer: number | undefined

  onChange(l: Listener): () => void { this.listeners.add(l); return () => this.listeners.delete(l) }
  changed(): void { clearTimeout(this.timer); this.timer = window.setTimeout(() => this.listeners.forEach((l) => l()), 0) }

  command(c: CommandDef): () => void { this.commands.set(c.id, c); this.changed(); return () => { this.commands.delete(c.id); this.changed() } }
  sidebar(v: SidebarView): () => void { this.sidebars.set(v.id, v); this.changed(); return () => { this.sidebars.delete(v.id); this.changed() } }
  editor(v: EditorView): () => void { this.editors.set(v.id, v); this.changed(); return () => { this.editors.delete(v.id); this.changed() } }
  panel(v: PanelView): () => void { this.panels.set(v.id, v); this.changed(); return () => { this.panels.delete(v.id); this.changed() } }
  statusItem(s: StatusItem): { update(p: Partial<StatusItem>): void; remove(): void } {
    this.status.set(s.id, s); this.changed()
    return { update: (p) => { const cur = this.status.get(s.id); if (cur) { Object.assign(cur, p); this.changed() } }, remove: () => { this.status.delete(s.id); this.changed() } }
  }
  theme(t: Theme): () => void { this.themes.set(t.id, t); this.changed(); return () => { this.themes.delete(t.id); this.changed() } }

  run(id: string, ...args: any[]): unknown {
    const c = this.commands.get(id)
    if (!c) { notify(`Command not found: ${id}`, 'warn'); return }
    try { return c.run(...args) } catch (e) { notify(`${c.title}: ${(e as Error).message}`, 'error') }
  }

  on(ev: string, fn: (d: any) => void): () => void {
    if (!this.eventHandlers.has(ev)) this.eventHandlers.set(ev, new Set())
    this.eventHandlers.get(ev)!.add(fn)
    return () => this.eventHandlers.get(ev)?.delete(fn)
  }
  emit(ev: string, d?: unknown): void { this.eventHandlers.get(ev)?.forEach((f) => { try { f(d) } catch (e) { console.error(e) } }) }
}

export const reg = new Registry()

// ---------- notifications ----------
let toastId = 0
export function notify(message: string, level: Toast['level'] = 'info', opts: { source?: string; actions?: Toast['actions']; sticky?: boolean } = {}): void {
  const t: Toast = { id: ++toastId, message, level, source: opts.source, at: Date.now(), actions: opts.actions }
  reg.toasts.unshift(t)
  reg.toasts = reg.toasts.slice(0, 50)
  reg.emit('toast', t)
  reg.changed()
}

// ---------- themes ----------
export const BUILTIN_THEMES: Theme[] = [
  { id: 'dark-modern', label: 'Dark Modern', type: 'dark', vars: {} },
  { id: 'dark-hc', label: 'Dark High Contrast', type: 'dark', vars: { '--bg-deep': '#000000', '--bg-panel': '#000000', '--bg-card': '#0c0c0c', '--border': '#6fc3df', '--accent': '#f38518', '--text-primary': '#ffffff', '--text-bright': '#ffffff', '--text-dim': '#d0d0d0', '--sel': '#0f4a85', '--input-bg': '#000000', '--input-border': '#6fc3df', '--widget-bg': '#0c0c0c', '--widget-border': '#6fc3df', '--card-border': '#6fc3df' } },
  { id: 'dark-dimmed', label: 'Dark Dimmed', type: 'dark', vars: { '--bg-deep': '#22272e', '--bg-panel': '#1c2128', '--bg-card': '#2d333b', '--bg-hover': '#2d333b', '--border': '#444c56', '--accent': '#539bf5', '--text-primary': '#adbac7', '--text-bright': '#cdd9e5', '--text-dim': '#768390', '--sel': '#264166', '--input-bg': '#2d333b', '--input-border': '#444c56', '--widget-bg': '#2d333b', '--widget-border': '#444c56', '--card-border': '#444c56' } },
]
for (const t of BUILTIN_THEMES) reg.themes.set(t.id, t)
export function applyTheme(id: string): void {
  const t = reg.themes.get(id) ?? BUILTIN_THEMES[0]
  let el = document.getElementById('aiw-theme') as HTMLStyleElement | null
  if (!el) { el = document.createElement('style'); el.id = 'aiw-theme'; document.head.append(el) }
  const vars = Object.entries(t.vars).filter(([k]) => /^--[\w-]+$/.test(k)).map(([k, v]) => `${k}: ${String(v).replace(/[;{}<]/g, '')};`).join(' ')
  el.textContent = `:root { ${vars} } ${t.css ?? ''}`
  document.documentElement.dataset.theme = t.id
  document.documentElement.dataset.themeType = t.type ?? 'dark'
  localStorage.setItem('aiw.theme', t.id)
  reg.emit('theme', t.id)
}
export const currentTheme = () => localStorage.getItem('aiw.theme') ?? 'dark-modern'
export const isLightTheme = () => document.documentElement.dataset.themeType === 'light'

// ---------- preferences (editor / workbench), kept in this browser ----------
export interface Prefs { fontSize: number; tabSize: number; wordWrap: boolean; autoSave: 'off' | 'afterDelay'; lineNumbers: boolean; uiScale: number; confirmClose: boolean }
const PREF_DEFAULTS: Prefs = { fontSize: 13, tabSize: 2, wordWrap: false, autoSave: 'off', lineNumbers: true, uiScale: 100, confirmClose: true }
export function prefs(): Prefs { try { return { ...PREF_DEFAULTS, ...JSON.parse(localStorage.getItem('aiw.prefs') ?? '{}') } } catch { return { ...PREF_DEFAULTS } } }
export function setPrefs(p: Partial<Prefs>): void { localStorage.setItem('aiw.prefs', JSON.stringify({ ...prefs(), ...p })); applyPrefs(); reg.emit('prefs', prefs()) }
export function applyPrefs(): void { document.documentElement.style.zoom = String(prefs().uiScale / 100) }

// ---------- plugin host ----------
export interface PluginInfo { id: string; name: string; version: string; description?: string; author?: string; icon?: string; main?: string; server?: string; enabled: boolean; installed: boolean; source?: string; serverActive?: boolean; error?: string; latest?: string; contributes?: { themes?: Theme[] } }

/** What the shell gives plugins (workspace helpers, navigation). Filled in by main.ts. */
export const host = {
  go: (_project: string | null, _tab: string) => {},
  openFile: (_project: string, _path: string, _line?: number) => {},
  currentProject: (): string | null => null,
  projects: (): Array<{ name: string; path: string }> => [],
  queue: (): unknown[] => [],
  showSidebar: (_id: string) => {},
  showPanel: (_id: string) => {},
}

const loaded = new Map<string, { dispose: Array<() => void>; deactivate?: () => void }>()
export let plugins: PluginInfo[] = []

/** The object a plugin's activate(api) receives. Everything it registers is removed when it is disabled. */
function apiFor(p: PluginInfo, dispose: Array<() => void>) {
  const own = <T extends { plugin?: string; id: string }>(x: T): T => ({ ...x, plugin: p.id, id: x.id.includes('.') ? x.id : `${p.id}.${x.id}` })
  const track = <T extends () => void>(f: T) => { dispose.push(f); return f }
  return {
    id: p.id, version: '1',
    commands: {
      register: (c: CommandDef) => track(reg.command(own(c))),
      execute: (id: string, ...args: any[]) => reg.run(id, ...args),
    },
    views: {
      registerSidebar: (v: SidebarView) => track(reg.sidebar(own(v))),
      registerEditor: (v: EditorView) => track(reg.editor(own(v))),
      registerPanel: (v: PanelView) => track(reg.panel(own(v))),
      openEditor: (id: string, project: string | null = host.currentProject()) => host.go(project, `ext:${id.includes('.') ? id : `${p.id}.${id}`}`),
      showSidebar: (id: string) => host.showSidebar(id.includes('.') ? id : `${p.id}.${id}`),
      showPanel: (id: string) => host.showPanel(id.includes('.') ? id : `${p.id}.${id}`),
    },
    statusBar: { add: (s: StatusItem) => { const h = reg.statusItem(own(s)); dispose.push(h.remove); return h } },
    themes: { register: (t: Theme) => track(reg.theme({ ...t, plugin: p.id })), apply: applyTheme },
    notify: (m: string, level: Toast['level'] = 'info', actions?: Toast['actions']) => notify(m, level, { source: p.name, actions }),
    http: <T = any>(path: string, body?: unknown) => api<T>(path, body),
    /** This plugin's own server routes: /api/plugins/<id>/x<path> */
    server: <T = any>(path: string, body?: unknown) => api<T>(`/api/plugins/${encodeURIComponent(p.id)}/x${path.startsWith('/') ? path : `/${path}`}`, body),
    workspace: {
      currentProject: () => host.currentProject(),
      projects: () => host.projects(),
      openFile: (project: string, path: string, line?: number) => host.openFile(project, path, line),
      readFile: (project: string, path: string) => api<{ content: string }>(`/api/projects/${encodeURIComponent(project)}/file?path=${encodeURIComponent(path)}`).then((r) => r.content),
      writeFile: (project: string, path: string, content: string) => api(`/api/projects/${encodeURIComponent(project)}/file`, { path, content, force: true }),
      search: (project: string, q: string, o: { regex?: boolean; caseSensitive?: boolean; include?: string } = {}) =>
        api<{ files: Array<{ path: string; matches: Array<{ line: number; col: number; text: string }> }> }>(`/api/projects/${encodeURIComponent(project)}/search?q=${encodeURIComponent(q)}&regex=${o.regex ? 1 : 0}&case=${o.caseSensitive ? 1 : 0}&include=${encodeURIComponent(o.include ?? '')}`),
      queue: () => host.queue(),
    },
    events: { on: (ev: string, fn: (d: any) => void) => track(reg.on(ev, fn)), emit: (ev: string, d?: unknown) => reg.emit(`${p.id}:${ev}`, d) },
    navigate: (project: string | null, tab: string) => host.go(project, tab),
    storage: {
      get: <T = unknown>(k: string, d?: T): T => { try { const v = localStorage.getItem(`aiw.p.${p.id}.${k}`); return v === null ? d as T : JSON.parse(v) } catch { return d as T } },
      set: (k: string, v: unknown) => localStorage.setItem(`aiw.p.${p.id}.${k}`, JSON.stringify(v)),
    },
    ui: { esc },
  }
}
export type PluginApi = ReturnType<typeof apiFor>

async function activatePlugin(p: PluginInfo): Promise<void> {
  const dispose: Array<() => void> = []
  for (const t of p.contributes?.themes ?? []) dispose.push(reg.theme({ ...t, plugin: p.id }))
  const entry: { dispose: Array<() => void>; deactivate?: () => void } = { dispose }
  loaded.set(p.id, entry)
  if (!p.main) return
  try {
    const mod = await import(/* @vite-ignore */ `/plugins/${encodeURIComponent(p.id)}/${p.main}?v=${encodeURIComponent(p.version)}-${Date.now()}`)
    if (typeof mod.activate !== 'function') throw new Error(`${p.main} exports no activate()`)
    await mod.activate(apiFor(p, dispose))
    entry.deactivate = typeof mod.deactivate === 'function' ? mod.deactivate : undefined
  } catch (e) { notify(`Plugin "${p.name}" failed to start: ${(e as Error).message}`, 'error', { source: 'Extensions' }) }
}
function deactivatePlugin(id: string): void {
  const e = loaded.get(id)
  if (!e) return
  try { e.deactivate?.() } catch { /* ignore */ }
  e.dispose.forEach((f) => { try { f() } catch { /* ignore */ } })
  loaded.delete(id)
}

/** Load / unload plugins to match what the server says is installed and enabled. */
export async function syncPlugins(): Promise<void> {
  try { plugins = await api<PluginInfo[]>('/api/plugins') } catch { return }
  for (const id of [...loaded.keys()]) {
    const p = plugins.find((x) => x.id === id)
    if (!p || !p.enabled) deactivatePlugin(id)
  }
  for (const p of plugins) if (p.enabled && !loaded.has(p.id)) await activatePlugin(p)
  // a theme from a plugin that is now gone falls back to the default
  if (!reg.themes.has(currentTheme())) applyTheme('dark-modern')
  else applyTheme(currentTheme())
  reg.emit('plugins', plugins)
  reg.changed()
}
export function reloadPlugin(id: string): Promise<void> { deactivatePlugin(id); return syncPlugins() }
