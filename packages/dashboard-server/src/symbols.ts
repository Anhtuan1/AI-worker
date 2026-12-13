// packages/dashboard-server/src/symbols.ts
// "Go to Symbol in Workspace" (Ctrl+T): functions, classes, types… across a project's source files.
// Definitions are found with per-language patterns (no language server); results are cached per file by mtime.
import type { Express, Request, Response } from 'express'
import { readdirSync, readFileSync, statSync } from 'fs'
import { basename, extname, join, relative } from 'path'
import { isSafeRequest } from './control.js'
import { SKIP_SEARCH, type WorkspaceProject } from './workspace.js'

export interface Sym { name: string; kind: string; line: number }

const MAX_FILE = 512 * 1024
const MAX_FILES = 6000

const TS = /\.(ts|tsx|js|jsx|mjs|cjs|vue)$/i
/** Definitions in one file. Kinds: class, interface, type, enum, fn, method, const, heading, section. */
export function symbolsOf(path: string, text: string): Sym[] {
  const out: Sym[] = []
  const lines = text.split(/\r?\n/)
  const ext = extname(path).toLowerCase()
  const add = (name: string, kind: string, i: number) => { if (name && name.length < 120) out.push({ name, kind, line: i + 1 }) }
  lines.forEach((l, i) => {
    let m: RegExpExecArray | null
    if (TS.test(path)) {
      if ((m = /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(l))) add(m[1], 'class', i)
      else if ((m = /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/.exec(l))) add(m[1], 'interface', i)
      else if ((m = /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/.exec(l))) add(m[1], 'type', i)
      else if ((m = /^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/.exec(l))) add(m[1], 'enum', i)
      else if ((m = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(l))) add(m[1], 'fn', i)
      else if ((m = /^(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/.exec(l))) add(m[1], 'fn', i)
      else if ((m = /^\s{2,4}(?:(?:public|private|protected|static|async|readonly|get|set|override)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^)]*\)?\s*(?::\s*[^{]+)?\{\s*$/.exec(l)) && !/^(if|for|while|switch|catch|function|return)$/.test(m[1])) add(m[1], 'method', i)
    } else if (ext === '.php') {
      if ((m = /^\s*(?:abstract\s+|final\s+)?(class|interface|trait|enum)\s+(\w+)/.exec(l))) add(m[2], m[1] === 'trait' ? 'interface' : m[1], i)
      else if ((m = /^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?(\w+)/.exec(l))) add(m[1], /^\s+/.test(l) ? 'method' : 'fn', i)
    } else if (ext === '.py') {
      if ((m = /^\s*class\s+(\w+)/.exec(l))) add(m[1], 'class', i)
      else if ((m = /^(\s*)(?:async\s+)?def\s+(\w+)/.exec(l))) add(m[2], m[1] ? 'method' : 'fn', i)
    } else if (ext === '.go') {
      if ((m = /^func\s+(?:\([^)]*\)\s*)?(\w+)/.exec(l))) add(m[1], 'fn', i)
      else if ((m = /^type\s+(\w+)\s+(struct|interface)/.exec(l))) add(m[1], m[2] === 'struct' ? 'class' : 'interface', i)
    } else if (ext === '.md') {
      if ((m = /^(#{1,3})\s+(.+?)\s*#*$/.exec(l))) add(m[2], 'heading', i)
    } else if (ext === '.css' || ext === '.scss') {
      if ((m = /^\/\*\s*=+\s*(.+?)\s*=+\s*\*\/$/.exec(l))) add(m[1], 'section', i)
    }
  })
  return out
}

const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs|vue|php|py|go|md|css|scss)$/i
const cache = new Map<string, { mtime: number; syms: Sym[] }>() // key: absolute file path

/** All symbols of a project whose name contains every character of q in order (fuzzy), best matches first. */
export function searchSymbols(root: string, q: string, limit = 200): Array<Sym & { path: string; score: number }> {
  const files: string[] = []
  const walk = (dir: string) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (files.length >= MAX_FILES) return
      if (e.isDirectory()) { if (!SKIP_SEARCH.has(e.name) && !(e.name === 'trash' && basename(dir) === '.ai-worker') && !e.name.startsWith('.git')) walk(join(dir, e.name)); continue }
      if (SOURCE.test(e.name) && !/\.min\.(js|css)$|\.d\.ts$/.test(e.name)) files.push(join(dir, e.name))
    }
  }
  walk(root)
  const needle = q.toLowerCase()
  const score = (name: string): number => {
    const n = name.toLowerCase()
    if (!needle) return 1
    if (n === needle) return 100
    if (n.startsWith(needle)) return 80
    const at = n.indexOf(needle)
    if (at >= 0) return 60 - Math.min(at, 20)
    let j = 0
    for (const ch of n) if (ch === needle[j]) j++
    return j === needle.length ? 20 : 0
  }
  const out: Array<Sym & { path: string; score: number }> = []
  for (const f of files) {
    let st
    try { st = statSync(f) } catch { continue }
    if (st.size > MAX_FILE) continue
    let c = cache.get(f)
    if (!c || c.mtime !== st.mtimeMs) {
      let syms: Sym[] = []
      try { syms = symbolsOf(f, readFileSync(f, 'utf8')) } catch { /* unreadable */ }
      c = { mtime: st.mtimeMs, syms }
      cache.set(f, c)
    }
    const rel = relative(root, f).replace(/\\/g, '/')
    for (const s of c.syms) {
      const sc = score(s.name)
      if (sc) out.push({ ...s, path: rel, score: sc + (s.kind === 'method' || s.kind === 'heading' ? 0 : 5) })
    }
  }
  return out.sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.path.localeCompare(b.path)).slice(0, limit)
}

export function mountSymbols(app: Express, projects: () => WorkspaceProject[]): void {
  app.get('/api/projects/:name/symbols', (req: Request, res: Response) => {
    if (!isSafeRequest(req)) { res.status(403).json({ error: 'only from this machine' }); return }
    const p = projects().find((x) => x.name === req.params.name)
    if (!p) { res.status(404).json({ error: `Unknown project "${req.params.name}"` }); return }
    try { const q = String(req.query.q ?? '').trim().slice(0, 100); res.json({ symbols: searchSymbols(p.path, q, q ? 200 : 5000) }) } catch (e) { res.status(400).json({ error: (e as Error).message }) }
  })
}
