// Workspace API for the dashboard's editor: browse a project's files, read/write them, search across them,
// and run shell commands in the project folder (an integrated terminal).
// Reading works for the owner's signed-in devices too; writing files and running commands only from this computer.
import type { Express, Request, Response } from 'express'
import { spawn, execFile, type ChildProcess } from 'child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, copyFileSync } from 'fs'
import { basename, dirname, join, relative, resolve, sep } from 'path'
import { DB_PATH } from '@ai-worker/shared'
import { isLocalRequest, isSafeRequest } from './control.js'

export interface WorkspaceProject { name: string; path: string }

export const SKIP_SEARCH = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'vendor', 'output', 'backup', '__pycache__', '.venv', 'coverage', '.cache'])
const MAX_READ = 2 * 1024 * 1024
const MAX_SEARCH_FILE = 1024 * 1024

/** Resolve `rel` inside `root`; refuse anything that climbs out. */
export function inside(root: string, rel: string): string {
  const base = resolve(root)
  const full = resolve(base, rel || '.')
  if (full !== base && !full.startsWith(base + sep)) throw new Error('Path is outside the project')
  return full
}

const looksBinary = (buf: Buffer) => buf.subarray(0, 8000).includes(0)

export function mountWorkspace(app: Express, projects: () => WorkspaceProject[], historyDir = join(DB_PATH, 'file-history')): void {
  const guard = (res: Response, fn: () => unknown) => { try { res.json(fn()) } catch (e) { res.status(400).json({ error: (e as Error).message }) } }
  const project = (name: string) => {
    const p = projects().find((x) => x.name === name)
    if (!p) throw new Error(`Unknown project "${name}"`)
    return p
  }
  const safe = (req: Request, res: Response) => { if (isSafeRequest(req)) return true; res.status(403).json({ error: 'only from this machine' }); return false }
  const local = (req: Request, res: Response) => { if (isLocalRequest(req)) return true; res.status(403).json({ error: 'Only from the computer itself' }); return false }
  const q = (req: Request, k: string) => String(req.query[k] ?? '')
  const b = (req: Request) => (req.body ?? {}) as Record<string, any>

  // ---------- files ----------
  app.get('/api/projects/:name/tree', (req, res) => {
    if (!safe(req, res)) return
    guard(res, () => {
      const root = project(req.params.name).path
      const dir = inside(root, q(req, 'dir'))
      const entries = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.name !== '.git')
        .map((e) => {
          const full = join(dir, e.name)
          let size = 0
          try { if (e.isFile()) size = statSync(full).size } catch { /* gone */ }
          return { name: e.name, path: relative(root, full).split(sep).join('/'), dir: e.isDirectory(), size }
        })
        .sort((a, c) => (a.dir === c.dir ? a.name.localeCompare(c.name, undefined, { sensitivity: 'base' }) : a.dir ? -1 : 1))
      return { dir: relative(root, dir).split(sep).join('/'), entries }
    })
  })

  app.get('/api/projects/:name/file', (req, res) => {
    if (!safe(req, res)) return
    guard(res, () => {
      const root = project(req.params.name).path
      const full = inside(root, q(req, 'path'))
      const st = statSync(full)
      if (st.isDirectory()) throw new Error('That is a folder')
      if (st.size > MAX_READ) return { path: q(req, 'path'), size: st.size, tooLarge: true, content: '', mtime: st.mtimeMs }
      const buf = readFileSync(full)
      if (looksBinary(buf)) return { path: q(req, 'path'), size: st.size, binary: true, content: '', mtime: st.mtimeMs }
      return { path: q(req, 'path'), size: st.size, content: buf.toString('utf8'), mtime: st.mtimeMs }
    })
  })

  // Raw bytes (images in the editor's preview)
  app.get('/api/projects/:name/raw', (req, res) => {
    if (!safe(req, res)) return
    try {
      const full = inside(project(req.params.name).path, q(req, 'path'))
      res.sendFile(full, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-store' } })
    } catch (e) { res.status(400).json({ error: (e as Error).message }) }
  })

  /** Save a file. The previous version is kept in ~/.ai-worker/file-history/<project>/<time>/<path>. */
  app.post('/api/projects/:name/file', (req, res) => {
    if (!local(req, res)) return
    guard(res, () => {
      const p = project(req.params.name)
      const rel = String(b(req).path ?? '')
      const full = inside(p.path, rel)
      const content = String(b(req).content ?? '')
      const expect = b(req).mtime as number | undefined
      if (existsSync(full)) {
        const st = statSync(full)
        // Someone (an agent, another editor) changed it since it was opened
        if (expect && Math.abs(st.mtimeMs - expect) > 1 && !b(req).force) throw Object.assign(new Error('The file changed on disk since you opened it'), { code: 'CONFLICT' })
        const keep = join(historyDir, p.name, new Date().toISOString().replace(/[:.]/g, '-'), ...rel.split('/'))
        mkdirSync(dirname(keep), { recursive: true })
        copyFileSync(full, keep)
      } else mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, content, 'utf8')
      return { ok: true, mtime: statSync(full).mtimeMs }
    })
  })

  app.post('/api/projects/:name/fs/:op', (req, res) => {
    if (!local(req, res)) return
    guard(res, () => {
      const p = project(req.params.name)
      const rel = String(b(req).path ?? '')
      const full = inside(p.path, rel)
      switch (req.params.op) {
        case 'new-file':
          if (existsSync(full)) throw new Error('Already exists')
          mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, ''); return { ok: true }
        case 'new-folder':
          if (existsSync(full)) throw new Error('Already exists')
          mkdirSync(full, { recursive: true }); return { ok: true }
        case 'rename': {
          const to = inside(p.path, String(b(req).to ?? ''))
          if (existsSync(to)) throw new Error('Target exists')
          mkdirSync(dirname(to), { recursive: true }); renameSync(full, to); return { ok: true }
        }
        case 'delete': {
          // Never really deleted: moved to <project>/.ai-worker/trash/<time>/
          if (full === resolve(p.path)) throw new Error('Cannot delete the project folder')
          const trash = join(p.path, '.ai-worker', 'trash', new Date().toISOString().replace(/[:.]/g, '-'), ...rel.split('/'))
          mkdirSync(dirname(trash), { recursive: true }); renameSync(full, trash)
          return { ok: true, trash: relative(p.path, trash).split(sep).join('/') }
        }
        default: throw new Error('Unknown operation')
      }
    })
  })

  /** Every file path (for quick open), skipping dependency/build folders. */
  app.get('/api/projects/:name/files', (req, res) => {
    if (!safe(req, res)) return
    guard(res, () => {
      const root = resolve(project(req.params.name).path)
      const out: string[] = []
      const walk = (dir: string) => {
        if (out.length >= 20000) return
        let list
        try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
        for (const e of list) {
          if (e.isDirectory()) { if (!SKIP_SEARCH.has(e.name) && !(e.name === 'trash' && basename(dir) === '.ai-worker')) walk(join(dir, e.name)) }
          else out.push(relative(root, join(dir, e.name)).split(sep).join('/'))
          if (out.length >= 20000) return
        }
      }
      walk(root)
      return { files: out, truncated: out.length >= 20000 }
    })
  })

  // ---------- search ----------
  app.get('/api/projects/:name/search', (req, res) => {
    if (!safe(req, res)) return
    guard(res, () => {
      const root = project(req.params.name).path
      const text = q(req, 'q')
      if (!text) return { files: [], total: 0, truncated: false }
      const flags = q(req, 'case') === '1' ? 'g' : 'gi'
      const src = q(req, 'regex') === '1' ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(q(req, 'word') === '1' ? `\\b${src}\\b` : src, flags)
      const include = q(req, 'include').split(',').map((s) => s.trim()).filter(Boolean)
      const globRe = include.map((g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(.*/)?').replace(/\*/g, '[^/]*').replace(/\?/g, '.') + '$', 'i'))
      const files: Array<{ path: string; matches: Array<{ line: number; col: number; text: string }> }> = []
      let total = 0
      const deadline = Date.now() + 8000
      const walk = (dir: string) => {
        if (total >= 2000 || Date.now() > deadline) return
        let list
        try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
        for (const e of list) {
          if (total >= 2000 || Date.now() > deadline) return
          const full = join(dir, e.name)
          if (e.isDirectory()) { if (!SKIP_SEARCH.has(e.name) && !(e.name === 'trash' && basename(dir) === '.ai-worker')) walk(full); continue }
          const rel = relative(root, full).split(sep).join('/')
          if (globRe.length && !globRe.some((g) => g.test(rel) || g.test(e.name))) continue
          let buf: Buffer
          try { if (statSync(full).size > MAX_SEARCH_FILE) continue; buf = readFileSync(full) } catch { continue }
          if (looksBinary(buf)) continue
          const lines = buf.toString('utf8').split(/\r?\n/)
          const matches: Array<{ line: number; col: number; text: string }> = []
          lines.forEach((l, i) => {
            re.lastIndex = 0
            const m = re.exec(l)
            if (m && matches.length < 100) { matches.push({ line: i + 1, col: m.index + 1, text: l.length > 300 ? l.slice(Math.max(0, m.index - 100), m.index + 200) : l }); total++ }
          })
          if (matches.length) files.push({ path: rel, matches })
        }
      }
      walk(resolve(root))
      return { files, total, truncated: total >= 2000 || Date.now() > deadline }
    })
  })

  /**
   * Replace across the project, line by line (same matching as search). { dry: true } only counts and previews.
   * Every changed file is backed up in the file history first. Only files listed in `paths` when given.
   */
  app.post('/api/projects/:name/replace', (req, res) => {
    if (!local(req, res)) return
    guard(res, () => {
      const p = project(req.params.name)
      const root = resolve(p.path)
      const o = b(req)
      const text = String(o.q ?? '')
      if (!text) throw new Error('Nothing to search for')
      const flags = o.case ? 'g' : 'gi'
      const src = o.regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(o.word ? `\\b${src}\\b` : src, flags)
      // in plain-text mode "$" in the replacement is literal
      const by = o.regex ? String(o.replace ?? '') : String(o.replace ?? '').replace(/\$/g, '$$$$')
      const only = Array.isArray(o.paths) ? new Set((o.paths as unknown[]).map(String)) : null
      const include = String(o.include ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      const globRe = include.map((g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(.*/)?').replace(/\*/g, '[^/]*').replace(/\?/g, '.') + '$', 'i'))
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const changed: Array<{ path: string; count: number; preview: Array<{ line: number; before: string; after: string }> }> = []
      let total = 0
      const walk = (dir: string) => {
        let list
        try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
        for (const e of list) {
          const full = join(dir, e.name)
          if (e.isDirectory()) { if (!SKIP_SEARCH.has(e.name) && !(e.name === 'trash' && basename(dir) === '.ai-worker')) walk(full); continue }
          const rel = relative(root, full).split(sep).join('/')
          if (only && !only.has(rel)) continue
          if (globRe.length && !globRe.some((g) => g.test(rel) || g.test(e.name))) continue
          let buf: Buffer
          try { if (statSync(full).size > MAX_SEARCH_FILE) continue; buf = readFileSync(full) } catch { continue }
          if (looksBinary(buf)) continue
          const parts = buf.toString('utf8').split(/(\r?\n)/) // keep the original line endings
          let count = 0
          const preview: Array<{ line: number; before: string; after: string }> = []
          for (let i = 0; i < parts.length; i += 2) {
            const line = parts[i]
            re.lastIndex = 0
            if (!re.test(line)) continue
            re.lastIndex = 0
            const n = (line.match(re) ?? []).length
            re.lastIndex = 0
            const after = line.replace(re, by)
            count += n
            if (preview.length < 5) preview.push({ line: i / 2 + 1, before: line.slice(0, 200), after: after.slice(0, 200) })
            parts[i] = after
          }
          if (!count) continue
          total += count
          changed.push({ path: rel, count, preview })
          if (!o.dry) {
            const keep = join(historyDir, p.name, stamp, ...rel.split('/'))
            mkdirSync(dirname(keep), { recursive: true })
            copyFileSync(full, keep)
            writeFileSync(full, parts.join(''), 'utf8')
          }
        }
      }
      walk(root)
      return { files: changed, total, dry: !!o.dry, backup: o.dry || !changed.length ? undefined : join(historyDir, p.name, stamp) }
    })
  })

  /** The committed (HEAD) version of a file, for change markers in the editor gutter. */
  app.get('/api/projects/:name/git-base', (req, res) => {
    if (!safe(req, res)) return
    let p: WorkspaceProject
    try { p = project(req.params.name); inside(p.path, q(req, 'path')) } catch (e) { res.status(400).json({ error: (e as Error).message }); return }
    const rel = q(req, 'path').replace(/\\/g, '/')
    execFile('git', ['show', `HEAD:./${rel}`], { cwd: p.path, windowsHide: true, maxBuffer: MAX_READ * 2, encoding: 'utf8' }, (err, stdout) => {
      res.json(err ? { tracked: false } : { tracked: true, content: stdout })
    })
  })

  /** A file's timeline: its git commits and the versions kept by the editor (file history), newest first. */
  app.get('/api/projects/:name/timeline', (req, res) => {
    if (!safe(req, res)) return
    let p: WorkspaceProject
    try { p = project(req.params.name); inside(p.path, q(req, 'path')) } catch (e) { res.status(400).json({ error: (e as Error).message }); return }
    const rel = q(req, 'path').replace(/\\/g, '/')
    const entries: Array<{ kind: 'git' | 'local'; ref: string; label: string; author?: string; time: number }> = []
    // versions saved by the editor / replace: <history>/<project>/<stamp>/<path>
    const hist = join(historyDir, p.name)
    if (existsSync(hist)) {
      for (const stamp of readdirSync(hist)) {
        if (!existsSync(join(hist, stamp, ...rel.split('/')))) continue
        const iso = stamp.replace(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, '$1:$2:$3.$4Z')
        const time = Date.parse(iso)
        entries.push({ kind: 'local', ref: `local:${stamp}`, label: 'Saved version (before an edit)', time: Number.isNaN(time) ? 0 : time })
      }
    }
    execFile('git', ['log', '-n', '40', '--pretty=format:%h%x1f%an%x1f%at%x1f%s', '--', rel], { cwd: p.path, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
      if (!err) for (const l of stdout.split('\n').filter(Boolean)) {
        const [hash, author, at, subject] = l.split('\x1f')
        entries.push({ kind: 'git', ref: hash, label: subject, author, time: Number(at) * 1000 })
      }
      entries.sort((a, c) => c.time - a.time)
      res.json({ entries: entries.slice(0, 80) })
    })
  })

  /** One version of a file: a git commit (ref = hash or HEAD) or a kept version (ref = local:<stamp>). */
  app.get('/api/projects/:name/version', (req, res) => {
    if (!safe(req, res)) return
    let p: WorkspaceProject
    try { p = project(req.params.name); inside(p.path, q(req, 'path')) } catch (e) { res.status(400).json({ error: (e as Error).message }); return }
    const rel = q(req, 'path').replace(/\\/g, '/')
    const ref = q(req, 'ref')
    if (ref.startsWith('local:')) {
      const stamp = ref.slice(6)
      if (!/^[\w.-]+$/.test(stamp)) { res.status(400).json({ error: 'Bad version' }); return }
      try { res.json({ content: readFileSync(join(historyDir, p.name, stamp, ...rel.split('/')), 'utf8') }) } catch { res.status(404).json({ error: 'That version is gone' }) }
      return
    }
    if (!/^(?:[0-9a-f]{4,40}|HEAD)(?:\^|~\d{1,4})?$/i.test(ref)) { res.status(400).json({ error: 'Bad version' }); return }
    execFile('git', ['show', `${ref}:./${rel}`], { cwd: p.path, windowsHide: true, maxBuffer: MAX_READ * 2, encoding: 'utf8' }, (err, stdout) => {
      if (err) res.status(404).json({ error: 'The file is not in that commit' }); else res.json({ content: stdout })
    })
  })

  // ---------- terminal: run a command in the project folder, output streamed back ----------
  const jobs = new Map<string, ChildProcess>()
  app.post('/api/projects/:name/exec', (req, res) => {
    if (!local(req, res)) return
    let p: WorkspaceProject
    try { p = project(req.params.name) } catch (e) { res.status(400).json({ error: (e as Error).message }); return }
    const cmd = String(b(req).cmd ?? '').trim()
    if (!cmd) { res.status(400).json({ error: 'Empty command' }); return }
    const cwd = b(req).cwd ? inside(p.path, String(b(req).cwd)) : p.path
    const id = Math.random().toString(36).slice(2, 10)
    const shell = process.platform === 'win32'
      ? spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${cmd}`], { cwd, windowsHide: true })
      : spawn('/bin/sh', ['-c', cmd], { cwd })
    jobs.set(id, shell)
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('X-Job-Id', id)
    res.setHeader('Cache-Control', 'no-store')
    const timer = setTimeout(() => { res.write('\n[stopped after 10 minutes]\n'); shell.kill() }, 10 * 60 * 1000)
    shell.stdout?.on('data', (d) => res.write(d))
    shell.stderr?.on('data', (d) => res.write(d))
    shell.on('error', (e) => { res.write(`\n[error] ${e.message}\n`) })
    shell.on('close', (code) => { clearTimeout(timer); jobs.delete(id); res.end(`\n\u0000exit:${code ?? -1}`) })
    res.on('close', () => { if (!res.writableEnded) shell.kill() })
  })
  app.post('/api/exec/:id/kill', (req, res) => {
    if (!local(req, res)) return
    const j = jobs.get(req.params.id)
    if (j) { if (process.platform === 'win32' && j.pid) spawn('taskkill', ['/pid', String(j.pid), '/t', '/f'], { windowsHide: true }); else j.kill() }
    res.json({ ok: !!j })
  })
}
