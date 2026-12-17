#!/usr/bin/env node
// Read-only view of a project for the PO agent. Run from the project root.
//   tree [dir] [depth]    files under dir (depth 1–6, default 2). A bare number is the depth of the project root.
//   read <file> [line]    a text file, 200 lines from [line]
//   grep <text> [dir]     lines containing the text (case-insensitive), max 80
//   log                   last 30 git commits
//   runs                  the last AI-Worker runs and their result
//   run <id>              SUMMARY.md of one run
// Private files are never shown: .env*, keys, .git, node_modules, backups, uploads, and every
// pattern in .ai-worker/private.json (["data/users.json", "data/*.log", ...]).
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { dirname, join, relative, resolve, sep } from 'path'
import { execFileSync } from 'child_process'

const ROOT = process.cwd()
const [cmd, a1, a2] = process.argv.slice(2)
const BASE = ['.git', 'node_modules', '.env*', '*.pem', '*.key', '*.p12', 'id_rsa*', '*secret*', '*credential*', 'backup*', 'uploads', 'vendor', 'dist', 'build', '.ai-worker/output', '.ai-worker/*.json']
let extra = []
try { extra = JSON.parse(readFileSync(join(ROOT, '.ai-worker', 'private.json'), 'utf8')) } catch { /* none */ }
const rx = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '.') + '$', 'i')
const patterns = [...BASE, ...extra].map(rx)
const rel = (p) => relative(ROOT, p).split(sep).join('/')
const hidden = (r) => { const parts = r.split('/'); return parts.some((_, i) => patterns.some((x) => x.test(parts.slice(0, i + 1).join('/')) || x.test(parts[i]))) }
const safe = (p) => {
  const abs = resolve(ROOT, p || '.')
  const r = rel(abs)
  if (r.startsWith('..') || /^[a-z]:/i.test(r)) throw new Error('outside the project')
  if (r && hidden(r)) throw new Error('private file')
  return abs
}
const TEXT = /\.(php|js|mjs|cjs|ts|tsx|jsx|vue|svelte|py|rb|go|rs|java|kt|cs|css|scss|html?|md|txt|json|ya?ml|toml|xml|sql|sh|ini|conf|htaccess)$|^[^.]+$|^\.htaccess$/i

function walk(dir, depth, out) {
  let list = []
  try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const d of list.sort((x, y) => x.name.localeCompare(y.name))) {
    const p = join(dir, d.name), r = rel(p)
    if (hidden(r)) continue
    if (d.isDirectory()) { out.push(r + '/'); if (depth > 0) walk(p, depth - 1, out) } else out.push(r)
    if (out.length > 600) return
  }
}

const depthOf = (v, fallback) => {
  const n = parseInt(v, 10)
  return Number.isFinite(n) ? Math.min(6, Math.max(1, n)) : fallback
}

/** Folders under dir whose name matches the missing leaf, so a wrong guess can be corrected. */
function findNamed(dir, name, depth, out) {
  if (depth < 0 || out.length >= 8) return
  let list = []
  try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const d of list.sort((x, y) => x.name.localeCompare(y.name))) {
    if (!d.isDirectory()) continue
    const p = join(dir, d.name)
    const r = rel(p)
    if (hidden(r)) continue
    if (d.name.toLowerCase() === name.toLowerCase()) out.push(r + '/')
    if (out.length >= 8) return
    findNamed(p, name, depth - 1, out)
  }
}

/** A missing tree target: name the closest real folder and any folder with the same name. */
function explainMissing(dirArg, abs) {
  const lines = [`error: no such folder: ${dirArg}`]
  if (existsSync(abs) && statSync(abs).isFile()) {
    lines.push('That path is a file. Use read.')
    return lines.join('\n')
  }
  let cur = abs
  while (cur !== ROOT && !existsSync(cur)) cur = dirname(cur)
  if (!existsSync(cur) || !statSync(cur).isDirectory()) return lines.join('\n')
  const near = rel(cur)
  lines.push(`nearest folder: ${near ? near + '/' : '.'}`)
  const kids = []
  try {
    for (const d of readdirSync(cur, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      const r = rel(join(cur, d.name))
      if (hidden(r)) continue
      kids.push(d.isDirectory() ? `${r}/` : r)
      if (kids.length >= 40) break
    }
  } catch { /* the nearest folder is enough */ }
  if (kids.length) lines.push('inside it:', ...kids)
  const want = String(dirArg).split('/').filter(Boolean).pop()
  const hits = []
  if (want && !/^\d+$/.test(want)) findNamed(cur, want, 5, hits)
  if (hits.length) lines.push('same name:', ...hits)
  return lines.join('\n')
}

try {
  if (cmd === 'tree') {
    // `tree 2` used to look for a folder named "2" and print (empty). A number is a depth.
    let dirArg = a1 || '.'
    let depth = 2
    if (a1 && /^\d+$/.test(a1) && !a2) { dirArg = '.'; depth = depthOf(a1, 2) }
    else if (a2 && /^\d+$/.test(a2)) depth = depthOf(a2, 2)
    const abs = safe(dirArg)
    if (!existsSync(abs) || !statSync(abs).isDirectory()) {
      console.log(explainMissing(dirArg, abs))
      process.exitCode = 1
    } else {
      const out = []; walk(abs, depth, out); console.log(out.join('\n') || '(empty)')
    }
  } else if (cmd === 'read') {
    const f = safe(a1)
    if (!statSync(f).isFile()) throw new Error('not a file')
    const lines = readFileSync(f, 'utf8').split('\n')
    const from = Math.max(1, parseInt(a2 || '1', 10) || 1)
    console.log(lines.slice(from - 1, from + 199).map((l, i) => `${from + i}: ${l.slice(0, 400)}`).join('\n'))
    if (lines.length > from + 199) console.log(`… ${lines.length} lines; read ${a1} ${from + 200} for more`)
  } else if (cmd === 'grep') {
    if (!a1) throw new Error('grep <text> [dir]')
    const files = []; walk(safe(a2), 8, files)
    const needle = a1.toLowerCase(); let n = 0
    for (const r of files) {
      if (r.endsWith('/') || !TEXT.test(r.split('/').pop())) continue
      let s; try { if (statSync(join(ROOT, r)).size > 500_000) continue; s = readFileSync(join(ROOT, r), 'utf8') } catch { continue }
      s.split('\n').forEach((l, i) => { if (n < 80 && l.toLowerCase().includes(needle)) { console.log(`${r}:${i + 1}: ${l.trim().slice(0, 240)}`); n++ } })
      if (n >= 80) break
    }
    if (!n) console.log('(no match)')
  } else if (cmd === 'log') {
    try { console.log(execFileSync('git', ['log', '--oneline', '-n', '30'], { cwd: ROOT, encoding: 'utf8' })) } catch { console.log('(not a git repository)') }
  } else if (cmd === 'runs' || cmd === 'run') {
    const dir = join(ROOT, '.ai-worker', 'output')
    const ids = existsSync(dir) ? readdirSync(dir).filter((x) => existsSync(join(dir, x, 'run.json'))).sort().reverse() : []
    if (cmd === 'runs') {
      for (const id of ids.slice(0, 20)) {
        const m = JSON.parse(readFileSync(join(dir, id, 'run.json'), 'utf8'))
        console.log(`${id}  ${m.status}${m.verdict ? '/' + m.verdict : ''}  ${String(m.task ?? '').split('\n')[0].slice(0, 140)}`)
      }
      if (!ids.length) console.log('(no runs yet)')
    } else {
      if (!a1 || !ids.includes(a1)) throw new Error('unknown run id')
      const f = join(dir, a1, 'SUMMARY.md')
      console.log(existsSync(f) ? readFileSync(f, 'utf8').slice(0, 12000) : '(no summary)')
    }
  } else {
    console.log('commands: tree [dir] [depth] | read <file> [line] | grep <text> [dir] | log | runs | run <id>')
  }
} catch (e) {
  console.log('error: ' + e.message)
  process.exitCode = 1
}
