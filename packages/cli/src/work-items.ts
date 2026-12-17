// A task that outlives one pipeline run: one assignee, comments, files, and run history.
// The raw request is not stored. A later wake reads this thread.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import { randomUUID } from 'crypto'
import { chatText } from '@ai-worker/pipeline-engine'
import { redactMemory, requestTitle } from './agent-learning.js'

export interface WorkComment { id: string; at: number; authorId: string; authorName: string; text: string }
export interface WorkFile { path: string }
export interface WorkRun { at: number; runId: string; verdict: string; agentId?: string }
export interface WorkItem {
  id: string
  title: string
  status: 'open' | 'assigned' | 'done'
  assignee?: string
  comments: WorkComment[]
  files: WorkFile[]
  runs: WorkRun[]
  createdAt: number
  updatedAt: number
}

const AGENT = /^[a-z0-9][a-z0-9-]{0,60}$/
const RUN_ID = /^[A-Za-z0-9_@.-]{1,80}$/
const MAX_ITEMS = 40

function fileOf(configDir: string): string { return join(configDir, 'work-items.json') }

function load(configDir: string): WorkItem[] {
  try {
    const raw = JSON.parse(readFileSync(fileOf(configDir), 'utf8')) as unknown
    return Array.isArray(raw) ? raw.filter(isItem) : []
  } catch { return [] }
}

function isItem(v: unknown): v is WorkItem {
  const it = v as WorkItem
  return !!it && typeof it.id === 'string' && typeof it.title === 'string' && (it.status === 'open' || it.status === 'assigned' || it.status === 'done')
}

function save(configDir: string, items: WorkItem[]): void {
  mkdirSync(configDir, { recursive: true })
  writeFileSync(fileOf(configDir), JSON.stringify(items, null, 2) + '\n')
}

function safeNote(text: string): string {
  const clean = redactMemory(text).replace(/\s+/g, ' ').trim().slice(0, 500)
  if (!clean || clean.includes('[hidden]') || clean.includes('/Users/') || clean.includes('/home/') || /\b(password|passwd|pwd|bearer)\b/i.test(clean) || /\beyJ[A-Za-z0-9_-]{8,}\./.test(clean)) {
    return '(note kept private)'
  }
  return clean
}

function safeRel(raw: string): string | undefined {
  const text = raw.trim().replace(/^['"]|['"]$/g, '')
  if (!text || text.length > 180 || text.startsWith('/') || text.includes('\\') || text.split('/').includes('..')) return undefined
  if (!/^[A-Za-z0-9_@./-]+$/.test(text)) return undefined
  if (/(^|\/)\.env($|\.)|(^|\/)\.git($|\/)|private\.json|(^|\/)id_(rsa|ed25519|dsa|ecdsa)(\.|$)|(^|\/)[^/]+\.(pem|key|p12)$/i.test(text)) return undefined
  return text
}

export function listWorkItems(configDir: string): WorkItem[] {
  return load(configDir).sort((a, b) => b.updatedAt - a.updatedAt)
}

export function getWorkItem(configDir: string, id: string): WorkItem | undefined {
  return load(configDir).find((it) => it.id === id)
}

export function openWorkItem(configDir: string, task: string): WorkItem {
  const items = load(configDir)
  const now = Date.now()
  const item: WorkItem = {
    id: randomUUID(),
    title: requestTitle(task),
    status: 'open',
    comments: [],
    files: [],
    runs: [],
    createdAt: now,
    updatedAt: now,
  }
  items.push(item)
  const capped = items.length <= MAX_ITEMS ? items : items.slice(items.length - MAX_ITEMS)
  save(configDir, capped)
  return item
}

export function assignWorkItem(configDir: string, id: string, agentId: string): WorkItem {
  if (!AGENT.test(agentId)) throw new Error('Assign one agent from this team')
  const items = load(configDir)
  const item = items.find((it) => it.id === id)
  if (!item) throw new Error('No such work item')
  item.assignee = agentId
  item.status = 'assigned'
  item.updatedAt = Date.now()
  save(configDir, items)
  return item
}

export function commentWorkItem(configDir: string, id: string, note: { authorId: string; authorName: string; text: string }): WorkItem {
  const items = load(configDir)
  const item = items.find((it) => it.id === id)
  if (!item) throw new Error('No such work item')
  item.comments.push({
    id: randomUUID(),
    at: Date.now(),
    authorId: note.authorId.slice(0, 80) || 'work',
    authorName: note.authorName.replace(/\s+/g, ' ').trim().slice(0, 80) || note.authorId,
    text: safeNote(note.text),
  })
  item.comments = item.comments.slice(-30)
  item.updatedAt = Date.now()
  save(configDir, items)
  return item
}

export function attachWorkFiles(configDir: string, id: string, paths: string[]): void {
  const items = load(configDir)
  const item = items.find((it) => it.id === id)
  if (!item) return
  for (const path of paths) {
    const rel = safeRel(path)
    if (!rel || item.files.some((f) => f.path === rel)) continue
    item.files.push({ path: rel })
  }
  item.files = item.files.slice(-20)
  item.updatedAt = Date.now()
  save(configDir, items)
}

export function recordWorkRun(configDir: string, id: string, run: { runId: string; verdict: string; agentId?: string }): void {
  if (!RUN_ID.test(run.runId)) return
  const verdict = ['approved', 'rejected', 'no-review', 'finished', 'failed'].includes(run.verdict) ? run.verdict : 'finished'
  const items = load(configDir)
  const item = items.find((it) => it.id === id)
  if (!item) return
  item.runs.push({ at: Date.now(), runId: run.runId, verdict, ...(run.agentId && AGENT.test(run.agentId) ? { agentId: run.agentId } : {}) })
  item.runs = item.runs.slice(-12)
  item.updatedAt = Date.now()
  save(configDir, items)
}

/** Clear the assignee. An approved run is done. Anything else stays open for the next wake. */
export function releaseWorkItem(configDir: string, id: string, status: 'open' | 'done'): WorkItem | undefined {
  const items = load(configDir)
  const item = items.find((it) => it.id === id)
  if (!item) return undefined
  item.assignee = undefined
  item.status = status
  item.updatedAt = Date.now()
  item.comments.push({
    id: randomUUID(),
    at: item.updatedAt,
    authorId: 'work',
    authorName: 'Work',
    text: status === 'done' ? 'Released. Verdict: approved.' : 'Released. The assignee is free.',
  })
  item.comments = item.comments.slice(-30)
  save(configDir, items)
  return item
}

/** Comments, files, and run ids. Not the owner's original request. */
export function threadText(item: WorkItem): string {
  const lines = [
    `Title: ${safeNote(item.title) === '(note kept private)' ? '(request kept private)' : item.title}`,
    item.assignee ? `Assignee: ${item.assignee}` : '',
    ...item.comments.slice(-12).map((c) => `- ${c.authorName}: ${c.text}`),
    item.files.length ? `Files: ${item.files.slice(-8).map((f) => `\`${f.path}\``).join(', ')}` : '',
    item.runs.length ? `Runs: ${item.runs.slice(-6).map((r) => `${r.runId} ${r.verdict}`).join('; ')}` : '',
  ].filter(Boolean)
  return lines.join('\n')
}

export function wakeBrief(item: WorkItem): string {
  return [
    'Continue this work item. The thread is the record. Do not ask for an earlier request that is not written here.',
    threadText(item),
    'Do your part. When you finish, say what changed and what is still open.',
  ].join('\n\n')
}

export function beginWork(configDir: string, task: string, agentId?: string, workItemId?: string): { id: string; text: string } | undefined {
  try {
    let item = workItemId ? getWorkItem(configDir, workItemId) : undefined
    if (!item) item = openWorkItem(configDir, task)
    if (agentId) item = assignWorkItem(configDir, item.id, agentId)
    return { id: item.id, text: threadText(item) }
  } catch { return undefined }
}

export function finishWork(configDir: string, id: string | undefined, run: { outputDir: string; verdict: string; agentId?: string }): void {
  if (!id) return
  try {
    recordWorkRun(configDir, id, { runId: basename(run.outputDir), verdict: run.verdict, agentId: run.agentId })
    releaseWorkItem(configDir, id, run.verdict === 'approved' ? 'done' : 'open')
  } catch { /* the run result still stands */ }
}

/** One short comment and any delivered paths. The raw request is not copied. */
export function noteWorkStep(configDir: string, id: string, step: { agentId: string; name: string; output: string; files: string[]; skipped?: boolean }): void {
  const text = step.skipped ? 'Skipped. The other agents continue.' : chatText(step.output, 500)
  commentWorkItem(configDir, id, { authorId: step.agentId, authorName: step.name || step.agentId, text })
  if (step.files.length) attachWorkFiles(configDir, id, step.files)
}

export function workFileExists(configDir: string): boolean {
  return existsSync(fileOf(configDir))
}
