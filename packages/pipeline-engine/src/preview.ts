import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'fs'
import { dirname, join, relative, sep } from 'path'

/**
 * A copy of the project with this run's delivered files written over it.
 *
 * Delivered files stay in <output>/deliverables until the owner applies the run, so a reviewer or
 * tester that runs `npm test` in the project tests the old code and rejects a correct fix forever.
 * Checkers run their commands in this preview instead. The project itself is never written.
 */
export interface Preview { ok: true; dir: string; files: number }
export interface NoPreview { ok: false; reason: string }

const SKIP_DIRS = new Set(['.git', '.ai-worker', '.hg', '.svn', '.next', '.nuxt', '.cache', 'coverage', 'backup', 'backups', 'uploads'])
/** Never copied out of the project: the preview lives in the run's output folder. */
const SECRET = /^(\.env.*|.*\.(pem|key|p12|pfx)|id_(rsa|ed25519|dsa|ecdsa).*|.*secret.*|.*credential.*)$/i
const MAX_FILE = 2 * 1024 * 1024

export function buildPreview(projectRoot: string, deliverablesDir: string, previewDir: string, limits = { maxFiles: 6000, maxBytes: 150 * 1024 * 1024 }): Preview | NoPreview {
  try { rmSync(previewDir, { recursive: true, force: true }) } catch { /* rebuilt below */ }
  mkdirSync(previewDir, { recursive: true })
  let files = 0
  let bytes = 0
  const walk = (dir: string): string | undefined => {
    let list
    try { list = readdirSync(dir, { withFileTypes: true }) } catch { return undefined }
    for (const d of list) {
      const from = join(dir, d.name)
      const to = join(previewDir, relative(projectRoot, from))
      if (d.isDirectory()) {
        if (d.name === 'node_modules') {
          // Tests need the installed packages: link them instead of copying
          try { mkdirSync(dirname(to), { recursive: true }); symlinkSync(from, to, 'junction') } catch { /* tests that need them will say so */ }
          continue
        }
        if (SKIP_DIRS.has(d.name)) continue
        const stop = walk(from)
        if (stop) return stop
        continue
      }
      if (!d.isFile() || SECRET.test(d.name)) continue
      let size = 0
      try { size = statSync(from).size } catch { continue }
      if (size > MAX_FILE) continue
      files++
      bytes += size
      if (files > limits.maxFiles || bytes > limits.maxBytes) return `the project is larger than ${limits.maxFiles} files or ${Math.round(limits.maxBytes / 1048576)} MB`
      mkdirSync(dirname(to), { recursive: true })
      copyFileSync(from, to)
    }
    return undefined
  }
  const stop = walk(projectRoot)
  if (stop) {
    try { rmSync(previewDir, { recursive: true, force: true }) } catch { /* best effort */ }
    return { ok: false, reason: stop }
  }
  // The project's private-file list keeps peek.mjs refusing the same files in the preview
  const priv = join(projectRoot, '.ai-worker', 'private.json')
  if (existsSync(priv)) { mkdirSync(join(previewDir, '.ai-worker'), { recursive: true }); copyFileSync(priv, join(previewDir, '.ai-worker', 'private.json')) }
  for (const rel of listFiles(deliverablesDir)) {
    const to = join(previewDir, rel)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(join(deliverablesDir, rel), to)
  }
  return { ok: true, dir: previewDir, files }
}

function listFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    let list
    try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const d of list) {
      const p = join(dir, d.name)
      if (d.isDirectory()) walk(p)
      else if (d.isFile()) out.push(relative(root, p))
    }
  }
  walk(root)
  return out
}

/** A short line diff of each delivered file against the project, for checkers that cannot run git in the preview. */
export function deliveredDiff(projectRoot: string, deliverablesDir: string, maxLines = 400): string {
  const parts: string[] = []
  let used = 0
  for (const rel of listFiles(deliverablesDir).sort()) {
    const shown = rel.split(sep).join('/')
    const now = readText(join(projectRoot, rel))
    const next = readText(join(deliverablesDir, rel)) ?? ''
    const body = now == null ? next.split('\n').map((l) => `+${l}`) : lineDiff(now, next)
    if (now != null && !body.length) { parts.push(`--- ${shown}: unchanged`); continue }
    const head = now == null ? `--- ${shown} (new file)` : `--- ${shown}`
    const room = Math.max(0, maxLines - used)
    if (!room) { parts.push(`${head}: (diff left out, too long)`); continue }
    const clipped = body.slice(0, room)
    used += clipped.length
    parts.push([head, ...clipped, ...(body.length > clipped.length ? ['… (more lines)'] : [])].join('\n'))
  }
  return parts.join('\n')
}

function readText(file: string): string | undefined {
  try { return readFileSync(file, 'utf8').replace(/\r\n/g, '\n') } catch { return undefined }
}

/** Minimal LCS line diff: '-' removed, '+' added, ' ' context around changes. */
export function lineDiff(a: string, b: string): string[] {
  const x = a.split('\n'), y = b.split('\n')
  if (x.length * y.length > 4_000_000) return ['(file too large to diff)']
  const n = x.length, m = y.length
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const ops: string[] = []
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { ops.push(` ${x[i]}`); i++; j++ }
    // Removed lines come before added ones, as in a unified diff
    else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) { ops.push(`-${x[i]}`); i++ }
    else { ops.push(`+${y[j]}`); j++ }
  }
  if (!ops.some((o) => o[0] !== ' ')) return []
  // Keep two lines of context around each change
  const keep = ops.map((o, k) => o[0] !== ' ' || ops.slice(Math.max(0, k - 2), k + 3).some((p) => p[0] !== ' '))
  const out: string[] = []
  ops.forEach((o, k) => { if (keep[k]) out.push(o); else if (out[out.length - 1] !== '…') out.push('…') })
  return out
}
