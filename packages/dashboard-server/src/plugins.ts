// Plugins (extensions) for the dashboard, like VS Code extensions.
// A plugin is a folder with plugin.json, installed in ~/.ai-worker/plugins/<id>/:
//   main   — a browser ES module: export function activate(api) { … } (commands, views, status bar, themes…)
//   server — optional Node ES module: export function activate(ctx) { ctx.router.get('/x', …) } → /api/plugins/<id>/x/…
//   contributes.themes — color themes with no code at all
// Install from the bundled catalog (repo plugins/), a folder on this PC, a .zip URL or a git URL.
// Installing, enabling and removing work only from this computer: a plugin runs with your rights.
import express, { type Express, type Request, type Response, type Router } from 'express'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { execFileSync } from 'child_process'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import { DB_PATH } from '@ai-worker/shared'
import { isLocalRequest, isSafeRequest } from './control.js'
import { inside, type WorkspaceProject } from './workspace.js'

export interface PluginManifest {
  id: string; name: string; version: string; description?: string; author?: string; icon?: string
  main?: string; server?: string; readme?: string; categories?: string[]
  contributes?: { themes?: Array<{ id: string; label: string; type?: 'dark' | 'light'; vars: Record<string, string> }>; commands?: Array<{ id: string; title: string }> }
}
export interface PluginInfo extends PluginManifest { enabled: boolean; installed: boolean; source?: string; serverActive?: boolean; error?: string; latest?: string }

const ID = /^[a-z0-9][a-z0-9._-]{1,60}$/

/** The repo's plugins/ folder (bundled catalog), found by walking up from this file. */
export function findBundledPlugins(from = dirname(fileURLToPath(import.meta.url))): string | null {
  let d = from
  for (let i = 0; i < 6; i++) { if (existsSync(join(d, 'plugins', 'registry.json'))) return join(d, 'plugins'); d = dirname(d) }
  return null
}

function readManifest(dir: string): PluginManifest {
  const m = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')) as PluginManifest
  if (!m.id || !ID.test(m.id)) throw new Error('plugin.json: "id" must be lower-case letters, digits, . _ -')
  if (!m.name || !m.version) throw new Error('plugin.json needs "name" and "version"')
  for (const f of [m.main, m.server]) if (f && (f.includes('..') || f.startsWith('/'))) throw new Error('plugin.json: bad file path')
  return m
}

const newer = (a: string, b: string) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0)
  return false
}

export function mountPlugins(app: Express, projects: () => WorkspaceProject[], opts: { dir?: string; bundled?: string | null; broadcast?: (m: object) => void } = {}): { list(): PluginInfo[] } {
  const root = opts.dir ?? join(DB_PATH, 'plugins')
  const stateFile = join(dirname(root), 'plugins.json')
  const bundled = opts.bundled === undefined ? findBundledPlugins() : opts.bundled
  mkdirSync(root, { recursive: true })
  const routers = new Map<string, Router>()
  const errors = new Map<string, string>()

  const state = (): { enabled: Record<string, boolean>; source: Record<string, string> } => {
    try { return { enabled: {}, source: {}, ...JSON.parse(readFileSync(stateFile, 'utf8')) } } catch { return { enabled: {}, source: {} } }
  }
  const saveState = (s: ReturnType<typeof state>) => writeFileSync(stateFile, JSON.stringify(s, null, 2))
  const installedIds = () => existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(root, e.name, 'plugin.json'))).map((e) => e.name) : []

  const catalog = (): Array<PluginManifest & { source: string }> => {
    const out: Array<PluginManifest & { source: string }> = []
    if (bundled) {
      for (const e of readdirSync(bundled, { withFileTypes: true })) {
        if (!e.isDirectory()) continue
        try { out.push({ ...readManifest(join(bundled, e.name)), source: `bundled:${e.name}` }) } catch { /* skip broken */ }
      }
      try {
        const reg = JSON.parse(readFileSync(join(bundled, 'registry.json'), 'utf8')) as { plugins?: Array<PluginManifest & { source: string }> }
        for (const p of reg.plugins ?? []) if (p.id && p.source && !out.some((x) => x.id === p.id)) out.push(p)
      } catch { /* none */ }
    }
    return out
  }

  const list = (): PluginInfo[] => {
    const s = state()
    const cat = catalog()
    return installedIds().map((id) => {
      try {
        const m = readManifest(join(root, id))
        const c = cat.find((x) => x.id === id)
        return { ...m, installed: true, enabled: s.enabled[id] !== false, source: s.source[id], serverActive: routers.has(id), error: errors.get(id), latest: c && newer(c.version, m.version) ? c.version : undefined }
      } catch (e) { return { id, name: id, version: '?', installed: true, enabled: false, error: (e as Error).message } }
    })
  }

  // ---------- server side of plugins ----------
  const ctxFor = (id: string, router: Router) => ({
    id, router, dataDir: join(DB_PATH, 'plugin-data', id),
    projects: () => projects().map((p) => ({ name: p.name, path: p.path })),
    /** Absolute path of `rel` inside project `name`; throws if it leaves the project */
    resolve: (name: string, rel = '') => { const p = projects().find((x) => x.name === name); if (!p) throw new Error(`Unknown project "${name}"`); return inside(p.path, rel) },
    isLocal: (req: Request) => isLocalRequest(req),
    log: (msg: string) => console.log(`[plugin ${id}] ${msg}`),
    broadcast: (data: object) => opts.broadcast?.({ type: 'plugin', plugin: id, data }),
  })
  const activate = async (id: string) => {
    routers.delete(id); errors.delete(id)
    const dir = join(root, id)
    const m = readManifest(dir)
    if (!m.server) return
    const router = express.Router()
    try {
      const mod = await import(`${pathToFileURL(join(dir, m.server)).href}?v=${Date.now()}`)
      if (typeof mod.activate !== 'function') throw new Error(`${m.server} has no activate()`)
      mkdirSync(join(DB_PATH, 'plugin-data', id), { recursive: true })
      await mod.activate(ctxFor(id, router))
      routers.set(id, router)
    } catch (e) { errors.set(id, (e as Error).message); console.warn(`[plugin ${id}] failed to start: ${(e as Error).message}`) }
  }
  // Start every enabled plugin's server part
  void (async () => { const s = state(); for (const id of installedIds()) if (s.enabled[id] !== false) await activate(id).catch(() => {}) })()

  app.use('/api/plugins/:id/x', (req, res, next) => {
    if (!isSafeRequest(req)) { res.status(403).json({ error: 'only from this machine' }); return }
    const r = routers.get(req.params.id)
    if (!r) { res.status(404).json({ error: 'Plugin not running' }); return }
    r(req, res, next)
  })

  // ---------- browser files of plugins ----------
  app.use('/plugins/:id', (req, res, next) => {
    if (!isSafeRequest(req)) { res.status(403).end(); return }
    if (!ID.test(req.params.id) || !existsSync(join(root, req.params.id))) { res.status(404).end(); return }
    res.setHeader('Cache-Control', 'no-store')
    express.static(join(root, req.params.id), { dotfiles: 'deny', fallthrough: false })(req, res, next)
  })

  // ---------- management API ----------
  const guard = (res: Response, fn: () => unknown) => { try { res.json(fn()) } catch (e) { res.status(400).json({ error: (e as Error).message }) } }
  const guardAsync = (res: Response, fn: () => Promise<unknown>) => { fn().then((v) => res.json(v), (e) => res.status(400).json({ error: (e as Error).message })) }
  const local = (req: Request, res: Response) => { if (isLocalRequest(req)) return true; res.status(403).json({ error: 'Plugins can be changed only from the computer itself' }); return false }
  const changed = () => opts.broadcast?.({ type: 'plugins' })

  app.get('/api/plugins', (req, res) => { if (!isSafeRequest(req)) { res.status(403).end(); return } guard(res, list) })
  app.get('/api/plugins/catalog', (req, res) => {
    if (!isSafeRequest(req)) { res.status(403).end(); return }
    guard(res, () => { const inst = list(); return catalog().map((c) => { const i = inst.find((x) => x.id === c.id); return { ...c, installed: !!i, enabled: !!i?.enabled, installedVersion: i?.version } }) })
  })
  app.get('/api/plugins/:id/readme', (req, res) => {
    if (!isSafeRequest(req)) { res.status(403).end(); return }
    guard(res, () => {
      const id = req.params.id
      const dirs = [join(root, id), ...(bundled ? [join(bundled, id)] : [])].filter((d) => ID.test(id) && existsSync(join(d, 'plugin.json')))
      for (const d of dirs) { const m = readManifest(d); const f = join(d, m.readme ?? 'README.md'); if (existsSync(f)) return { text: readFileSync(f, 'utf8') } }
      return { text: '' }
    })
  })

  /** Install or update: { source: "bundled:<id>" | "C:\\path\\to\\folder" | "https://…/x.zip" | "https://github.com/u/repo(.git)" } */
  app.post('/api/plugins/install', (req, res) => {
    if (!local(req, res)) return
    guardAsync(res, async () => {
      const source = String((req.body ?? {}).source ?? '').trim()
      if (!source) throw new Error('Give a source: a catalog id, a folder, a .zip URL or a git URL')
      const tmp = mkdtempSync(join(tmpdir(), 'aiw-plugin-'))
      try {
        let dir: string
        if (source.startsWith('bundled:')) {
          if (!bundled) throw new Error('No bundled catalog')
          const id = source.slice(8)
          if (!ID.test(id) || !existsSync(join(bundled, id, 'plugin.json'))) throw new Error('Not in the catalog')
          dir = join(bundled, id)
        } else if (/^https?:\/\/.+\.zip(\?.*)?$/i.test(source)) {
          const r = await fetch(source)
          if (!r.ok) throw new Error(`Download failed: HTTP ${r.status}`)
          const zip = join(tmp, 'p.zip')
          writeFileSync(zip, Buffer.from(await r.arrayBuffer()))
          mkdirSync(join(tmp, 'x'))
          execFileSync('tar', ['-xf', zip, '-C', join(tmp, 'x')], { windowsHide: true })
          dir = findManifestDir(join(tmp, 'x'))
        } else if (/^(https?:\/\/|git@).+/i.test(source)) {
          execFileSync('git', ['clone', '--depth', '1', source, join(tmp, 'g')], { windowsHide: true, stdio: 'pipe' })
          dir = findManifestDir(join(tmp, 'g'))
        } else {
          const abs = resolve(source)
          if (!existsSync(join(abs, 'plugin.json'))) throw new Error('No plugin.json in that folder')
          dir = abs
        }
        const m = readManifest(dir)
        const dest = join(root, m.id)
        if (existsSync(dest)) { const old = join(tmp, 'old'); renameSync(dest, old) }
        cpSync(dir, dest, { recursive: true, filter: (s) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(s.slice(dir.length)) })
        const s = state(); s.enabled[m.id] = true; s.source[m.id] = source; saveState(s)
        await activate(m.id)
        changed()
        return list().find((p) => p.id === m.id)
      } finally { rmSync(tmp, { recursive: true, force: true }) }
    })
  })
  app.post('/api/plugins/:id/:action', (req, res) => {
    if (!local(req, res)) return
    guardAsync(res, async () => {
      const id = req.params.id
      if (!ID.test(id) || !existsSync(join(root, id))) throw new Error('Not installed')
      const s = state()
      if (req.params.action === 'enable') { s.enabled[id] = true; saveState(s); await activate(id) }
      else if (req.params.action === 'disable') { s.enabled[id] = false; saveState(s); routers.delete(id) }
      else if (req.params.action === 'uninstall') { routers.delete(id); rmSync(join(root, id), { recursive: true, force: true }); delete s.enabled[id]; delete s.source[id]; saveState(s) }
      else throw new Error('Unknown action')
      changed()
      return { ok: true, plugins: list() }
    })
  })

  return { list }
}

function findManifestDir(dir: string): string {
  if (existsSync(join(dir, 'plugin.json'))) return dir
  for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && existsSync(join(dir, e.name, 'plugin.json'))) return join(dir, e.name)
  throw new Error('No plugin.json found in the download')
}
