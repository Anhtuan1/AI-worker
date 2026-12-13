// dashboard/src/filerefs.ts
// Find file references ("src/a.ts:12:3", "C:\proj\x.php(40)", "lib/util.py") in tool output so they can become links.
// Pure (no DOM): used by the terminal and tested by vitest.

export interface TextPart { text: string; path?: string; line?: number; col?: number }

// a path: optional drive, folders, then name.ext (the extension starts with a letter: "v1.2" is not a file)
const REF = /((?:[A-Za-z]:[\\/]|\/)?(?:[\w.@~-]+[\\/])*[\w@~-][\w.@~-]*\.[A-Za-z][A-Za-z0-9]{0,6})(?:(?::|\()(\d+)(?:[:,](\d+))?\)?)?/g

/** Split text into plain parts and project-relative file references. References outside the project root are left as text. */
export function splitFileRefs(text: string, root: string): TextPart[] {
  const r = root.replace(/\\/g, '/').replace(/\/$/, '')
  const out: TextPart[] = []
  let last = 0
  const plain = (s: string) => { if (!s) return; const p = out[out.length - 1]; if (p && !p.path) p.text += s; else out.push({ text: s }) }
  for (const m of text.matchAll(REF)) {
    const start = m.index!
    const raw = m[1]
    const before = text.slice(Math.max(0, start - 3), start)
    const hasDir = /[\\/]/.test(raw)
    // skip URLs (…//host/path, scheme:), e-mail-ish words and bare names without a line number ("e.g.", "README.md")
    if (/\/\/$|[\w@]$|:\/?$/.test(before) && !/^[A-Za-z]:/.test(raw) || (!hasDir && !m[2])) continue
    let path = raw.replace(/\\/g, '/')
    if (/^[A-Za-z]:\//.test(path) || path.startsWith('/')) {
      if (!r || !path.toLowerCase().startsWith(r.toLowerCase() + '/')) continue
      path = path.slice(r.length + 1)
    }
    path = path.replace(/^\.\//, '')
    if (path.startsWith('../')) continue
    plain(text.slice(last, start))
    out.push({ text: m[0], path, ...(m[2] ? { line: Number(m[2]) } : {}), ...(m[3] ? { col: Number(m[3]) } : {}) })
    last = start + m[0].length
  }
  plain(text.slice(last))
  return out
}
