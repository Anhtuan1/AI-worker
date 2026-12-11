import type { CheckResult, TradeCheckSpec } from '@ai-worker/shared'
import type { Artifact } from './artifacts.js'

/**
 * Deterministic checks on extracted files. They rerun to the same result, so a reviewer
 * agent can rely on them (docs/research/05-new-trade-checklist.md, "Machine checks").
 */
type Check = (files: Artifact[]) => CheckResult[]

const CHECKS: Record<string, Check> = {
  'files-present': (files) => [
    files.length
      ? { id: 'files-present', status: 'pass', detail: `${files.length} file(s): ${files.map((f) => f.path).join(', ')}` }
      : { id: 'files-present', status: 'fail', detail: 'No file:<path> blocks were delivered' },
  ],

  'json-valid': (files) => files.map((f) => {
    try { JSON.parse(f.content); return { id: 'json-valid', file: f.path, status: 'pass', detail: 'parses' } }
    catch (e) { return { id: 'json-valid', file: f.path, status: 'fail', detail: (e as Error).message } }
  }),

  'csv-valid': (files) => files.map((f) => {
    const rows = parseCsv(f.content)
    if (rows.length < 2) return { id: 'csv-valid', file: f.path, status: 'fail', detail: 'needs a header and at least one row' }
    const bad = rows.findIndex((r) => r.length !== rows[0].length)
    return bad < 0
      ? { id: 'csv-valid', file: f.path, status: 'pass', detail: `${rows.length - 1} rows × ${rows[0].length} columns` }
      : { id: 'csv-valid', file: f.path, status: 'fail', detail: `row ${bad + 1} has ${rows[bad].length} cells, header has ${rows[0].length}` }
  }),

  'balanced-journal': (files) => files.map((f) => {
    const rows = parseCsv(f.content)
    const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase())
    const [ie, id, ic, is] = ['entry_id', 'debit', 'credit', 'source_id'].map((c) => head.indexOf(c))
    if (ie < 0 || id < 0 || ic < 0) return { id: 'balanced-journal', file: f.path, status: 'fail', detail: 'needs columns entry_id, debit, credit' }
    const sums = new Map<string, { d: bigint; c: bigint }>()
    const problems: string[] = []
    rows.slice(1).forEach((r, i) => {
      if (r.every((c) => !c.trim())) return
      const d = toCents(r[id]), c = toCents(r[ic])
      if (d === null || c === null) { problems.push(`row ${i + 2}: amount is not a number`); return }
      if (is >= 0 && !r[is]?.trim()) problems.push(`row ${i + 2}: missing source_id`)
      const s = sums.get(r[ie]) ?? { d: 0n, c: 0n }
      s.d += d; s.c += c
      sums.set(r[ie], s)
    })
    for (const [entry, s] of sums) if (s.d !== s.c) problems.push(`entry ${entry}: debit ${fmt(s.d)} ≠ credit ${fmt(s.c)}`)
    return problems.length
      ? { id: 'balanced-journal', file: f.path, status: 'fail', detail: problems.slice(0, 10).join('; ') }
      : { id: 'balanced-journal', file: f.path, status: 'pass', detail: `${sums.size} entries balance` }
  }),

  'timeline-schema': (files) => files.map((f) => {
    let t: any
    try { t = JSON.parse(f.content) } catch (e) { return { id: 'timeline-schema', file: f.path, status: 'fail', detail: 'not JSON' } }
    const problems: string[] = []
    if (!(t?.fps > 0)) problems.push('fps must be > 0')
    if (!(t?.size?.w > 0 && t?.size?.h > 0)) problems.push('size.w and size.h must be > 0')
    if (!Array.isArray(t?.tracks) || !t.tracks.length) problems.push('tracks must be a non-empty array')
    let end = 0
    for (const tr of t?.tracks ?? []) {
      const clips = [...(tr.clips ?? [])].sort((a: any, b: any) => a.at - b.at)
      let last = -Infinity
      for (const c of clips) {
        if (!(c.out > c.in)) problems.push(`${tr.id}: clip ${c.src} has out <= in`)
        if (c.at < last - 1e-6) problems.push(`${tr.id}: clip ${c.src} overlaps the previous clip`)
        last = c.at + (c.out - c.in)
        end = Math.max(end, last)
      }
      for (const q of tr.cues ?? []) end = Math.max(end, (q.at ?? 0) + (q.dur ?? 0))
    }
    return problems.length
      ? { id: 'timeline-schema', file: f.path, status: 'fail', detail: problems.slice(0, 10).join('; ') }
      : { id: 'timeline-schema', file: f.path, status: 'pass', detail: `duration ${end.toFixed(2)} s` }
  }),

  'html-present': (files) => {
    const html = files.filter((f) => /<(html|body)[\s>]/i.test(f.content))
    return [html.length
      ? { id: 'html-present', status: 'pass', detail: html.map((f) => f.path).join(', ') }
      : { id: 'html-present', status: 'fail', detail: 'No HTML page was delivered' }]
  },
}

export const CHECK_IDS = Object.keys(CHECKS)

/** Run a trade's checks over all files delivered so far. Unknown check ids report `unchecked`. */
export function runChecks(specs: TradeCheckSpec[], files: Artifact[]): CheckResult[] {
  return specs.flatMap((spec) => {
    const check = CHECKS[spec.id]
    if (!check) return [{ id: spec.id, status: 'unchecked' as const, detail: 'no such check' }]
    const subset = spec.files ? files.filter((f) => matchGlob(spec.files!, f.path)) : files
    if (spec.files && !subset.length && spec.id !== 'html-present' && spec.id !== 'files-present') {
      return [{ id: spec.id, status: 'unchecked' as const, detail: `no file matches ${spec.files}` }]
    }
    return check(subset)
  })
}

export function formatChecks(results: CheckResult[]): string {
  if (!results.length) return 'Machine checks: none configured.'
  const icon = { pass: 'PASS', fail: 'FAIL', unchecked: 'UNCHECKED' }
  return ['Machine checks (deterministic, rerun to the same result):',
    ...results.map((r) => `- ${icon[r.status]} ${r.id}${r.file ? ` [${r.file}]` : ''}: ${r.detail}`)].join('\n')
}

/** "*.json" matches by extension anywhere; "timeline.json" matches the base name; "a/*.md" matches by folder. */
function matchGlob(glob: string, path: string): boolean {
  const re = new RegExp('^' + glob.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*') + '$')
  return re.test(path) || re.test(path.split('/').pop()!)
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((c) => c !== '') || row.length > 1) rows.push(row)
      row = []
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}

/** Exact money parsing: "1250000", "1250.5", "" → cents as bigint; anything else → null. */
function toCents(v: string | undefined): bigint | null {
  const s = (v ?? '').trim()
  if (!s) return 0n
  const m = s.match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/)
  if (!m) return null
  const cents = BigInt(m[2]) * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0')
  return m[1] ? -cents : cents
}

const fmt = (c: bigint) => `${c / 100n}.${(c < 0n ? -c : c) % 100n}`.replace(/\.(\d)$/, '.0$1')
