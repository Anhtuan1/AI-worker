// After a run, each agent keeps a project skill and the team keeps one shared skill.
// Notes are taken from the run's own output (paths the tools confirmed, verdicts, files delivered).
// The last checked result stays at the top, in the same shape as a skill's "when to use" line.
// No model call: the task text can hold passwords and tokens, and it is not copied in.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { parseSkill } from './skills.js'

const MAX_LINES = 100
const MAX_FACTS = 30
const MAX_SESSIONS = 8
const PROJECT_ID = 'project-knowledge'

export const expSkillId = (agentId: string) => `exp-${agentId}`.slice(0, 49)

export function knowledgeSkillIds(configDir: string, agentId: string): string[] {
  const ids: string[] = []
  if (existsSync(skillFile(configDir, PROJECT_ID))) ids.push(PROJECT_ID)
  const exp = expSkillId(agentId)
  if (existsSync(skillFile(configDir, exp))) ids.push(exp)
  return ids
}

export interface SessionPerson { id: string; name: string; output: string }
export interface SessionTeammate { id: string; name: string }

/** Save this run, and on the first save also fold in earlier finished runs still on disk. */
export function recordSession(configDir: string, run: {
  task: string
  verdict: string
  outputDir: string
  outputs: Record<string, string>
  team: SessionTeammate[]
}): string | undefined {
  if (!existsSync(skillFile(configDir, PROJECT_ID))) rememberPastRuns(configDir, run.outputDir)
  const names = new Map(run.team.map((a) => [a.id, a.name]))
  if (!names.has('router')) names.set('router', 'Router')
  const people = groupOutputs(run.outputs).map(([id, output]) => ({ id, name: names.get(id) ?? id, output }))
  return applyRun(configDir, {
    when: dateFromId(basenameSafe(run.outputDir)),
    runId: basenameSafe(run.outputDir),
    task: run.task,
    verdict: run.verdict,
    outputDir: run.outputDir,
    log: true,
    people,
  })
}

/** Read up to eight earlier run folders. Skips `exceptDir` (the run being saved now). */
export function rememberPastRuns(configDir: string, exceptDir?: string): number {
  const root = join(configDir, 'output')
  if (!existsSync(root)) return 0
  const skip = exceptDir ? basenameSafe(exceptDir) : ''
  const dirs = readdirSync(root)
    .filter((name) => name !== skip && existsSync(join(root, name, 'run.json')))
    .sort()
    .slice(-MAX_SESSIONS)
  let n = 0
  for (const name of dirs) {
    const dir = join(root, name)
    const meta = readMeta(dir)
    // A killed run stays "running" on disk. Skip only a folder that is still being written.
    if (meta.status === 'running') {
      const age = Date.now() - statSync(join(dir, 'run.json')).mtimeMs
      if (age < 2 * 60 * 1000) continue
    }
    const people = peopleFromSteps(dir, meta.agents)
    if (!people.length) continue
    applyRun(configDir, {
      when: dateFromId(name),
      runId: name,
      task: meta.task,
      verdict: meta.verdict || 'finished',
      people,
    })
    n++
  }
  return n
}

function groupOutputs(outputs: Record<string, string>): Array<[string, string]> {
  const order: string[] = []
  const parts = new Map<string, string[]>()
  for (const [key, text] of Object.entries(outputs)) {
    const id = key.split('#')[0]
    if (!parts.has(id)) { order.push(id); parts.set(id, []) }
    parts.get(id)!.push(text)
  }
  return order.map((id) => [id, parts.get(id)!.join('\n\n')])
}

function peopleFromSteps(dir: string, agents: Array<{ id: string; name: string }>): SessionPerson[] {
  const steps = join(dir, 'steps')
  if (!existsSync(steps)) return []
  const names = new Map(agents.map((a) => [a.id, a.name]))
  const parts = new Map<string, string[]>()
  for (const file of readdirSync(steps).filter((f) => f.endsWith('.md')).sort()) {
    const id = /^(\d+)-(.+?)(?:-rev\d+)?\.md$/.exec(file)?.[2]
    if (!id) continue
    const text = readFileSync(join(steps, file), 'utf8')
    if (text.length > 1_500_000) continue
    const list = parts.get(id) ?? []
    list.push(text)
    parts.set(id, list)
  }
  return [...parts].map(([id, chunks]) => ({ id, name: names.get(id) ?? id, output: chunks.join('\n\n') }))
}

function applyRun(configDir: string, run: {
  when: string
  runId: string
  task: string
  verdict: string
  outputDir?: string
  log?: boolean
  people: SessionPerson[]
}): string | undefined {
  const root = dirname(configDir)
  const request = requestTitle(run.task)
  const verdict = safeVerdict(run.verdict)
  const learned: Array<{ id: string; name: string; facts: string[] }> = []
  for (const person of run.people) {
    if (isSkip(person.output)) continue
    if (person.id === 'router' || person.id.startsWith('router-')) continue
    const facts = machineFacts(person.output, root)
    if (!facts.length) continue
    learned.push({ id: person.id, name: oneLine(person.name).slice(0, 80) || person.id, facts })
  }
  if (!learned.length) return undefined

  const projectBullets = learned.flatMap((p) => p.facts.map((f) => `${p.name}: ${f}`))
  writeMemory(configDir, PROJECT_ID, 'Project knowledge', 'Facts this project confirmed across work sessions',
    'A path marked "does not exist" was checked and was not there. Do not open that path again. Use a "Use … instead" path when one is given.',
    projectBullets, run)
  const noted: string[] = []
  for (const person of learned) {
    const id = expSkillId(person.id)
    if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(id)) continue
    writeMemory(configDir, id, `Experience: ${person.name}`, `${person.name} records this from each session in this project`,
      `What ${person.name} has confirmed in this project. Use it on the next task.`,
      person.facts, run)
    attachSkills(configDir, person.id, [PROJECT_ID, id])
    noted.push(person.name)
  }
  if (run.log && run.outputDir) writeUpdate(run.outputDir, learned)
  if (!noted.length) return undefined
  const shown = noted.slice(0, 3).join(', ')
  const more = noted.length > 3 ? `, and ${noted.length - 3} more` : ''
  return `Saved project knowledge for ${shown}${more}`
}

interface Memory { facts: string[]; results: string[]; sessions: string[]; earlier?: string }

function writeMemory(configDir: string, id: string, name: string, _description: string, intro: string, newFacts: string[], run: { when: string; runId: string; task: string; verdict: string }): void {
  const file = skillFile(configDir, id)
  const prev = existsSync(file) ? parseMemory(readFileSync(file, 'utf8')) : { facts: [], results: [], sessions: [] }
  const facts = mergeFacts(newFacts.filter(isStructure), prev.facts.filter(isStructure))
  const results = mergeResults(newFacts, prev.results)
  const block = sessionBlock(run, newFacts)
  const sessions = mergeSessions(block, prev.sessions)
  const body = fitBody(intro, results, facts, sessions, prev.earlier)
  const description = describeMemory(id, name, results)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `---\nname: ${oneLine(name)}\ndescription: ${oneLine(description)}\ntags: knowledge, automatic\n---\n\n${body}\n`)
}

/** The standing line says when to use the skill and quotes only the latest tool result. */
function describeMemory(id: string, title: string, results: string[]): string {
  const who = title.replace(/^Experience:\s*/, '') || 'this agent'
  const head = id === PROJECT_ID
    ? 'Use when the task names a path, screen, or port in this project.'
    : `Use when ${who} continues earlier work on this project.`
  const tail = id === PROJECT_ID
    ? " Don't use when the task has no project path and does not continue earlier work."
    : " Don't use when the task is unrelated to that work."
  const bits = results.map((fact) => fact.match(/\b(?:RESULT|VERDICT): [^.]+\./)?.[0]).filter((line): line is string => !!line).slice(0, 3)
  const mid = bits.length ? ` Last checked result: ${bits.join(' ')}` : ''
  const full = `${head}${mid}${tail}`
  return full.length <= 240 ? full : `${head}${tail}`
}

function resultKey(fact: string): string | undefined {
  const kind = fact.match(/\b(RESULT|VERDICT|Report|Acceptance):/)
  if (kind && kind.index != null) return fact.slice(0, kind.index) + kind[1]
  if (/\bDelivered `/.test(fact)) return fact
  return undefined
}

function mergeResults(fresh: string[], old: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const fact of [...fresh, ...old]) {
    const key = resultKey(fact)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(fact)
    if (out.length >= 12) break
  }
  return out
}

function sessionBlock(run: { when: string; runId: string; task: string; verdict: string }, facts: string[]): string {
  return [
    `### ${run.when} · ${run.runId}`,
    `- Request: ${requestTitle(run.task)}`,
    `- Result: ${safeVerdict(run.verdict)}`,
    ...facts.slice(0, 24).map((f) => `- ${f}`),
  ].join('\n')
}

function mergeFacts(fresh: string[], old: string[]): string[] {
  const out: string[] = []
  for (const fact of [...fresh, ...old]) {
    if (!fact || out.includes(fact)) continue
    out.push(fact)
    if (out.length >= MAX_FACTS) break
  }
  return out
}

function mergeSessions(block: string, old: string[]): string[] {
  const key = sessionKey(block)
  const rest = old.filter((s) => sessionKey(s) !== key)
  return [block, ...rest].slice(0, MAX_SESSIONS)
}

function sessionKey(block: string): string {
  return block.split('\n')[0].split(' · ').slice(1).join(' · ').trim()
}

function fitBody(intro: string, results: string[], facts: string[], sessions: string[], earlier?: string): string {
  const build = (f: string[], s: string[], e?: string) => {
    const checked = results.length ? ['## Last checked result', ...results.map((x) => `- ${x}`), ''] : []
    const lines = [intro, '', ...checked, '## Confirmed structure', ...(f.length ? f.map((x) => `- ${x}`) : ['- (none yet)']), '', '## Sessions', ...s.flatMap((x) => ['', x])]
    if (e) lines.push('', '## Earlier notes', '', e)
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  }
  let body = build(facts, sessions, earlier)
  let keepEarlier = earlier
  let keepSessions = sessions
  let keepFacts = facts
  while (body.split('\n').length > MAX_LINES && (keepEarlier || keepSessions.length > 1 || keepFacts.length > 8)) {
    if (keepEarlier) keepEarlier = undefined
    else if (keepSessions.length > 1) keepSessions = keepSessions.slice(0, -1)
    else keepFacts = keepFacts.slice(0, -1)
    body = build(keepFacts, keepSessions, keepEarlier)
  }
  return body
}

function parseMemory(raw: string): Memory {
  const body = parseSkill('memory', raw, 'project').body
  if (!/^## Sessions\b/m.test(body)) {
    const earlier = body.split(/\r?\n/).map((line) => redactMemory(line)).filter((line) => publishable(line)).join('\n').trim()
    return { facts: [], results: [], sessions: [], ...(earlier ? { earlier: earlier.split(/\r?\n/).slice(0, 30).join('\n') } : {}) }
  }
  const facts = section(body, 'Confirmed structure').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)).filter((l) => l !== '(none yet)' && isStructure(l))
  const results = section(body, 'Last checked result').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)).filter((l) => resultKey(l))
  const sessions = section(body, 'Sessions').join('\n').split(/\n(?=### )/).map((s) => s.trim()).filter((s) => s.startsWith('### '))
  const earlier = section(body, 'Earlier notes').join('\n').trim()
  return { facts, results, sessions, ...(earlier ? { earlier } : {}) }
}

function section(body: string, title: string): string[] {
  const re = new RegExp(`^## ${title}\\s*$`, 'm')
  const m = re.exec(body)
  if (!m) return []
  const rest = body.slice(m.index + m[0].length).replace(/^\r?\n/, '')
  const next = rest.search(/^## /m)
  return (next === -1 ? rest : rest.slice(0, next)).split(/\r?\n/).filter((l) => l.trim())
}

/** Paths and verdicts a tool actually printed. Free-written paragraphs are left out. */
export function machineFacts(output: string, root: string): string[] {
  const lines = output.split(/\r?\n/)
  const facts: string[] = []
  let privateNoted = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/error:\s*private file/i.test(line)) {
      if (!privateNoted) { facts.push('A private file was refused. Do not try to read it.'); privateNoted = true }
      continue
    }
    const missingFile = /no such file or directory,\s*stat\s+'([^']+)'/i.exec(line)
    if (missingFile) {
      const rel = toRel(missingFile[1], root)
      if (rel) facts.push(`\`${rel}\` does not exist.`)
      continue
    }
    const missingDir = /error:\s*no such folder:\s*(\S+)/i.exec(line)
    if (!missingDir) continue
    const folder = toRel(missingDir[1], root)
    if (!folder) continue
    let nearest: string | undefined
    const same: string[] = []
    let isFile = false
    let mode: 'none' | 'same' | 'inside' = 'none'
    for (let j = i + 1; j < lines.length && j < i + 80; j++) {
      const next = lines[j].trim()
      if (!next || next.startsWith('$ ') || next.startsWith('```') || next.startsWith('<!--') || /^error:/i.test(next)) break
      if (/^nearest folder:/i.test(next)) { nearest = toRel(next.replace(/^nearest folder:\s*/i, ''), root); mode = 'none'; continue }
      if (/^same name:\s*$/i.test(next)) { mode = 'same'; continue }
      if (/^inside it:\s*$/i.test(next)) { mode = 'inside'; continue }
      if (/^That path is a file/i.test(next)) { isFile = true; continue }
      if (mode === 'same') { const hit = toRel(next, root); if (hit) same.push(hit) }
    }
    if (isFile) facts.push(`\`${folder}\` is a file, not a folder.`)
    else if (same.length) facts.push(`\`${folder}\` does not exist. Nearest folder: \`${nearest ? nearest + '/' : '.'}\`. Use ${same.slice(0, 4).map((s) => `\`${s}/\``).join(', ')} instead.`)
    else if (nearest) facts.push(`\`${folder}\` does not exist. Nearest folder: \`${nearest}/\`.`)
    else facts.push(`\`${folder}\` does not exist.`)
  }
  for (const found of output.matchAll(/`{3,}\s*file:([^\s`]+)/g)) {
    const rel = toRel(found[1], root)
    if (rel) facts.push(`Delivered \`${rel}\`.`)
  }
  const result = lastWord(output, /\bRESULT:\s*(PASS|FAIL)\b/gi)
  const verdict = lastWord(output, /\bVERDICT:\s*(APPROVE|REJECT)\b/gi)
  if (result) facts.push(`RESULT: ${result}.`)
  if (verdict) facts.push(`VERDICT: ${verdict}.`)
  for (const found of output.matchAll(/^report:\s*(\S+)/gim)) {
    const rel = toRel(found[1], root)
    if (rel?.startsWith('reports/')) facts.push(`Report: \`${rel}\`.`)
  }
  for (const found of output.matchAll(/^acceptance:\s*(\S+)/gim)) {
    if (found[1] === '(missing)') continue
    const rel = toRel(found[1], root)
    if (rel) facts.push(`Acceptance: \`${rel}\`.`)
  }
  return [...new Set(facts.map(redactMemory).filter(safeFact))].slice(0, 12)
}

function toRel(raw: string, root: string): string | undefined {
  // Windows tools print C:\proj\src\a.ts: compare with forward slashes, drive letter in any case
  let text = raw.trim().replace(/^['"]|['"]$/g, '').replace(/\\/g, '/').replace(/\/+$/, '')
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const winDrive = /^[A-Za-z]:\//.test(base)
  const same = (a: string, b: string) => (winDrive ? a.toLowerCase() === b.toLowerCase() : a === b)
  if (base && (same(text, base) || same(text.slice(0, base.length + 1), base + '/'))) text = text.slice(base.length + 1)
  if (!text || text.length > 180 || text.startsWith('/') || /^[A-Za-z]:/.test(text) || text.split('/').includes('..')) return undefined
  if (!/^[A-Za-z0-9_@./-]+$/.test(text)) return undefined
  if (/(^|\/)\.env($|\.)|(^|\/)\.git($|\/)|private\.json|(^|\/)id_(rsa|ed25519|dsa|ecdsa)(\.|$)|(^|\/)[^/]+\.(pem|key|p12)$/i.test(text)) return undefined
  return text
}

function isStructure(fact: string): boolean {
  return /does not exist|is a file, not a folder|private file was refused/.test(fact)
}

export function requestTitle(task: string): string {
  const lines = task.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  const rest = lines.slice(1).join('\n')
  if (/\b(password|passwd|pwd|bearer|mật khẩu)\b/i.test(rest) || /\beyJ[A-Za-z0-9_-]{8,}\./.test(rest)) return '(request kept private)'
  const line = redactMemory(lines[0] ?? '').replace(/\s+/g, ' ').trim()
  if (!line || !publishable(line) || /[A-Za-z0-9]*\d[A-Za-z0-9]*[!@#$%^&*]/.test(line)) return '(request kept private)'
  return line.length > 140 ? line.slice(0, 137) + '…' : line
}

function safeFact(line: string): boolean {
  // Drop an absolute home directory. A project folder named "home" stays.
  const absoluteHome = /(?:^|[\s`'"])\/(?:Users|home)\//.test(line)
  return !!line && !line.includes('[hidden]') && !absoluteHome && !/\b(password|passwd|pwd|bearer)\b/i.test(line)
}

function publishable(line: string): boolean {
  return safeFact(line) && !/\b(secret|api[_-]?key|token)\b/i.test(line)
}

export function redactMemory(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [hidden]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[hidden]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[hidden]')
    .replace(/\b(?:\+84|0)\d{8,11}\b/g, '[hidden]')
    .replace(/\b(?:sk|pk|AIza)[-_A-Za-z0-9]{16,}\b/g, '[hidden]')
    .replace(/(\b(?:password|passwd|pwd|mật khẩu)\b\s*[:=：]?\s*)(\S+)/gi, '$1[hidden]')
}

function lastWord(text: string, re: RegExp): string | undefined {
  const all = [...text.matchAll(re)]
  return all.length ? all[all.length - 1][1].toUpperCase() : undefined
}

function safeVerdict(verdict: string): string {
  const text = verdict.trim().toLowerCase()
  return text === 'approved' || text === 'rejected' || text === 'no-review' ? text : 'finished'
}

function isSkip(output: string): boolean {
  const text = output.trim()
  return !text || text === 'Skipped by the user. The other agents continue.'
}

function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim()
}

function skillFile(configDir: string, id: string): string {
  return join(configDir, 'skills', `${id}.md`)
}

function attachSkills(configDir: string, agentId: string, ids: string[]): void {
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(agentId)) return
  const dir = join(configDir, 'agents')
  const file = join(dir, `${agentId}.json`)
  const cur = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> : { id: agentId }
  const prev = Array.isArray(cur.skills) ? cur.skills.map(String) : []
  const next = [...new Set([...prev, ...ids])]
  if (existsSync(file) && prev.length === next.length && next.every((id, i) => id === prev[i])) return
  cur.id = cur.id ?? agentId
  cur.skills = next
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify(cur, null, 2) + '\n')
}

function writeUpdate(outputDir: string, learned: Array<{ name: string; facts: string[] }>): void {
  const lines = ['# Session memory', '', 'Saved from this run without another model call. The next run reads these skills.', '']
  for (const person of learned) {
    lines.push(`## ${person.name}`, ...person.facts.map((f) => `- ${f}`), '')
  }
  try { writeFileSync(join(outputDir, 'skill-update.md'), lines.join('\n')) } catch { /* the run folder is optional */ }
}

function readMeta(dir: string): { status?: string; verdict: string; task: string; agents: Array<{ id: string; name: string }> } {
  try {
    const meta = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')) as { status?: string; verdict?: string; task?: string; agents?: Array<{ id: string; name: string }> }
    return { status: meta.status, verdict: meta.verdict ?? '', task: meta.task ?? '', agents: meta.agents ?? [] }
  } catch {
    return { verdict: '', task: '', agents: [] }
  }
}

function dateFromId(id: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(id)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  return new Date().toISOString().slice(0, 10)
}

function basenameSafe(dir: string): string {
  const base = dir.replace(/[/\\]+$/, '').split(/[/\\]/).pop()
  return base || dir
}
