import { mkdirSync, writeFileSync } from 'fs'
import { dirname, join, normalize, isAbsolute, sep } from 'path'

export interface Artifact {
  path: string
  content: string
}

/**
 * Pull deliverable files out of an agent's answer. Convention: a fenced block whose
 * info string is `file:<relative path>`:
 *
 *   ```file:prototype/index.html
 *   <!doctype html>…
 *   ```
 */
export function extractFiles(output: string): Artifact[] {
  const files: Artifact[] = []
  const re = /^(`{3,})\s*file:([^\s`]+)[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm
  for (const m of output.matchAll(re)) {
    const path = safeRelPath(m[2])
    if (path) files.push({ path, content: m[3] })
  }
  // Later blocks for the same path win (a revision replaces the draft)
  return [...new Map(files.map((f) => [f.path, f])).values()]
}

/** Relative, forward-slash path that stays inside the output folder; null if unsafe. */
export function safeRelPath(p: string): string | null {
  const clean = p.trim().replace(/\\/g, '/')
  if (!clean || isAbsolute(clean) || /^[a-zA-Z]:/.test(clean)) return null
  const norm = normalize(clean).split(sep).join('/')
  if (norm.startsWith('../') || norm === '..' || norm.startsWith('/')) return null
  return norm
}

export function writeArtifacts(dir: string, files: Artifact[]): string[] {
  const written: string[] = []
  for (const f of files) {
    const target = join(dir, f.path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, f.content, 'utf8')
    written.push(f.path)
  }
  return written
}
