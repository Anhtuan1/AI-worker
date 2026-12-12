import { esc } from './api.js'

/** Small Markdown renderer for agent reports. Everything is escaped first, and links stay plain text. */
export function markdown(src: string): string {
  const inline = (s: string) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  const out: string[] = []
  const lines = src.replace(/\r/g, '').replace(/<!--.*?-->/g, '').split('\n')
  let list = false
  const endList = () => { if (list) { out.push('</ul>'); list = false } }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const fence = /^\s*(`{3,})(.*)$/.exec(l)
    if (fence) {
      endList()
      const body: string[] = []
      while (++i < lines.length && !lines[i].trimStart().startsWith(fence[1])) body.push(lines[i])
      out.push(`<details class="md-code"${body.length > 14 ? '' : ' open'}><summary>${esc(fence[2].trim() || 'code')} · ${body.length} lines</summary><pre>${esc(body.join('\n'))}</pre></details>`)
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      endList()
      const rows: string[] = []
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i])
      i--
      out.push('<div class="md-table"><table>' + rows.map((r, n) => '<tr>' + r.trim().slice(1, -1).split('|')
        .map((c) => `<t${n ? 'd' : 'h'}>${inline(c.trim())}</t${n ? 'd' : 'h'}>`).join('') + '</tr>').join('') + '</table></div>')
      continue
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(l)
    const li = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(l)
    if (h) { endList(); const n = Math.min(h[1].length + 1, 5); out.push(`<h${n}>${inline(h[2])}</h${n}>`) }
    else if (li) { if (!list) { out.push('<ul>'); list = true } out.push(`<li>${inline(li[1])}</li>`) }
    else if (!l.trim()) endList()
    else { endList(); out.push(`<p>${inline(l.replace(/^>\s?/, ''))}</p>`) }
  }
  endList()
  return out.join('\n')
}

export interface DiffLine { t: ' ' | '+' | '-'; s: string }

/** Line diff (LCS). Returns null when the files are too big to diff in the page. */
export function diffLines(a: string, b: string): DiffLine[] | null {
  const A = a.replace(/\r/g, '').split('\n'), B = b.replace(/\r/g, '').split('\n')
  let s = 0
  while (s < A.length && s < B.length && A[s] === B[s]) s++
  let e = 0
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++
  const x = A.slice(s, A.length - e), y = B.slice(s, B.length - e)
  if (x.length * y.length > 4_000_000) return null
  const w = y.length + 1
  const t = new Uint32Array((x.length + 1) * w)
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
    t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
  }
  const out: DiffLine[] = A.slice(0, s).map((l) => ({ t: ' ', s: l }))
  let i = 0, j = 0
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { out.push({ t: ' ', s: x[i] }); i++; j++ }
    else if (i < x.length && (j >= y.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) out.push({ t: '-', s: x[i++] })
    else out.push({ t: '+', s: y[j++] })
  }
  return out.concat(A.slice(A.length - e).map((l) => ({ t: ' ' as const, s: l })))
}
