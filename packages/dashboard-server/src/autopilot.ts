// Always-on ("Always-on"): per project, a PO agent keeps a backlog of improvements and the team
// builds approved items one after another, within daily limits. See docs/product/2026-12-12-po-gap-analysis.md.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import type { ControlProject, RunControl } from './control.js'
import { applyFiles, deliveredFiles, findRun, recentRuns } from './control.js'
import type { QueueItem, RunQueue } from './queue.js'
import { deployConfig } from './queue.js'
import type { SettingsStore } from './settings.js'

export type BacklogStatus = 'proposed' | 'approved' | 'queued' | 'done' | 'failed' | 'rejected'
export type Risk = 'low' | 'medium' | 'high'

export interface BacklogItem {
  id: string
  title: string
  /** Task text given to the team */
  task: string
  why?: string
  /** 1–5 */
  impact: number
  /** 1–5 */
  effort: number
  risk: Risk
  area?: string
  status: BacklogStatus
  source: 'po' | 'owner'
  createdAt: number
  updatedAt?: number
  queueId?: string
  runId?: string
  note?: string
}

export interface AutopilotConfig {
  enabled: boolean
  /** propose: the PO only proposes · build: low/medium-risk proposals are approved and built automatically */
  mode: 'propose' | 'build'
  /** What the owner wants from the project, in a few lines; steers the PO */
  goal: string
  maxRunsPerDay: number
  minGapMinutes: number
  /** After a built item: never deploy, queue a deploy that waits for approval, or deploy automatically */
  deploy: 'never' | 'ask' | 'auto'
  /** Copy a run's files into the project folder when the reviewer approves (any task, not only always-on) */
  autoApply: boolean
}

const DEFAULTS: AutopilotConfig = { enabled: false, mode: 'propose', goal: '', maxRunsPerDay: 6, minGapMinutes: 15, deploy: 'never', autoApply: false }
const MIN_OPEN_IDEAS = 3
const DISCOVERY_TRADE = 'po'

interface State { day: string; runs: number; lastStart: number; lastDiscovery: number }

export class Autopilot {
  private timer: NodeJS.Timeout

  constructor(
    private control: RunControl,
    private queue: RunQueue,
    private settings: SettingsStore,
    private changed: (project: string) => void = () => {},
  ) {
    this.timer = setInterval(() => this.tick(), 30_000)
    this.timer.unref()
  }

  private closed = false
  close(): void { this.closed = true; clearInterval(this.timer) }

  // ---------- files in <project>/.ai-worker ----------

  private file(p: ControlProject, name: string) { return join(p.path, '.ai-worker', name) }

  private read<T>(p: ControlProject, name: string, fallback: T): T {
    try { return JSON.parse(readFileSync(this.file(p, name), 'utf8')) as T } catch { return fallback }
  }

  private write(p: ControlProject, name: string, data: unknown): void {
    mkdirSync(join(p.path, '.ai-worker'), { recursive: true })
    writeFileSync(this.file(p, name), JSON.stringify(data, null, 2))
  }

  config(p: ControlProject): AutopilotConfig { return { ...DEFAULTS, ...this.read<Partial<AutopilotConfig>>(p, 'autopilot.json', {}) } }

  setConfig(p: ControlProject, patch: Partial<AutopilotConfig>): AutopilotConfig {
    const c = this.config(p)
    if (patch.enabled !== undefined) c.enabled = patch.enabled === true
    if (patch.mode !== undefined) { if (!['propose', 'build'].includes(patch.mode)) throw new Error('mode'); c.mode = patch.mode }
    if (patch.autoApply !== undefined) c.autoApply = patch.autoApply === true
    if (patch.goal !== undefined) c.goal = String(patch.goal).slice(0, 4000)
    if (patch.maxRunsPerDay !== undefined) c.maxRunsPerDay = clamp(patch.maxRunsPerDay, 1, 50)
    if (patch.minGapMinutes !== undefined) c.minGapMinutes = clamp(patch.minGapMinutes, 0, 24 * 60)
    if (patch.deploy !== undefined) {
      if (!['never', 'ask', 'auto'].includes(patch.deploy)) throw new Error('deploy')
      if (patch.deploy !== 'never' && !deployConfig(p.path)) throw new Error('The project has no .ai-worker/deploy.json')
      c.deploy = patch.deploy
    }
    this.write(p, 'autopilot.json', c)
    this.changed(p.name)
    setTimeout(() => this.tick(), 100)
    return c
  }

  private state(p: ControlProject): State {
    const s = this.read<State>(p, 'autopilot-state.json', { day: '', runs: 0, lastStart: 0, lastDiscovery: 0 })
    const today = new Date().toISOString().slice(0, 10)
    return s.day === today ? s : { ...s, day: today, runs: 0 }
  }

  status(p: ControlProject) {
    const c = this.config(p), s = this.state(p)
    return { ...c, runsToday: s.runs, lastStart: s.lastStart || null, master: this.settings.get().autopilot }
  }

  backlog(p: ControlProject): BacklogItem[] { return this.read<BacklogItem[]>(p, 'backlog.json', []) }

  private saveBacklog(p: ControlProject, items: BacklogItem[]): void {
    this.write(p, 'backlog.json', items)
    this.changed(p.name)
  }

  // ---------- owner actions ----------

  addIdea(p: ControlProject, x: { title: string; task?: string; why?: string }): BacklogItem {
    if (!x.title?.trim()) throw new Error('A title is required')
    const it: BacklogItem = {
      id: randomUUID().slice(0, 8), title: x.title.trim().slice(0, 200), task: (x.task || x.title).trim().slice(0, 6000), why: x.why?.slice(0, 1000),
      impact: 3, effort: 3, risk: 'medium', status: 'approved', source: 'owner', createdAt: Date.now(),
    }
    this.saveBacklog(p, [...this.backlog(p), it])
    setTimeout(() => this.tick(), 100)
    return it
  }

  act(p: ControlProject, id: string, action: 'approve' | 'reject' | 'run' | 'reopen' | 'delete'): BacklogItem | null {
    const items = this.backlog(p)
    const it = items.find((x) => x.id === id)
    if (!it) throw new Error('Proposal not found')
    if (action === 'delete') { this.saveBacklog(p, items.filter((x) => x !== it)); return null }
    if (it.status === 'queued' && action !== 'reopen') throw new Error('This proposal is already being built')
    if (action === 'approve') it.status = 'approved'
    if (action === 'reject') it.status = 'rejected'
    if (action === 'reopen') {
      if (it.status === 'queued') { const q = this.queue.list().find((x) => x.id === it.queueId); if (q && ['queued', 'waiting', 'running'].includes(q.status)) throw new Error('This proposal is already being built') }
      it.status = 'proposed'
    }
    if (action === 'run') this.build(p, it, 'owner')
    it.updatedAt = Date.now()
    this.saveBacklog(p, items)
    return it
  }

  /** Ask the PO for new proposals now. */
  discover(p: ControlProject, source: 'owner' | 'autopilot' = 'owner'): QueueItem {
    if (this.queue.list().some((x) => x.project === p.name && x.trade === DISCOVERY_TRADE && ['queued', 'running'].includes(x.status))) {
      throw new Error('The PO is already working on proposals for this project')
    }
    const [it] = this.queue.addTask({ project: p.name, trade: DISCOVERY_TRADE, task: this.discoveryTask(p), source })
    const s = this.state(p)
    this.write(p, 'autopilot-state.json', { ...s, lastDiscovery: Date.now(), ...(source === 'autopilot' ? { runs: s.runs + 1, lastStart: Date.now() } : {}) })
    this.queue.tick()
    return it
  }

  private build(p: ControlProject, it: BacklogItem, source: 'owner' | 'autopilot'): void {
    const c = this.config(p)
    const deploy = source === 'autopilot' && c.deploy !== 'never' && !!deployConfig(p.path)
    const [q] = this.queue.addTask({
      project: p.name, trade: p.defaultTrade ?? 'software', source, backlogId: it.id,
      task: `${it.title}\n\n${it.task}${it.why ? `\n\nWhy: ${it.why}` : ''}\n\n(Proposal ${it.id} trong backlog.)`,
      deploy, autoApprove: deploy && c.deploy === 'auto',
    })
    it.status = 'queued'
    it.queueId = q.id
    it.note = undefined
    this.queue.tick()
  }

  // ---------- the loop ----------

  /** Backlog items whose queue item is gone or ended without telling us (server restart). */
  private reconcile(p: ControlProject): void {
    const items = this.backlog(p)
    let dirty = false
    for (const it of items) {
      if (it.status !== 'queued') continue
      const q = this.queue.list().find((x) => x.id === it.queueId)
      if (q && ['queued', 'waiting', 'running'].includes(q.status)) continue
      it.status = q?.status === 'done' && q.verdict !== 'rejected' ? 'done' : 'failed'
      it.note = it.status === 'failed' ? (q?.note ?? 'Interrupted') : undefined
      it.runId = q?.runId ?? it.runId
      dirty = true
    }
    if (dirty) this.saveBacklog(p, items)
  }

  tick(): void {
    if (this.closed) return
    for (const p of this.control.projects()) this.reconcile(p)
    if (!this.settings.get().autopilot) return
    for (const p of this.control.projects()) {
      const c = this.config(p)
      if (!c.enabled || this.queue.busyProject(p.name)) continue
      const s = this.state(p)
      if (s.runs >= c.maxRunsPerDay) continue
      if (Date.now() - s.lastStart < c.minGapMinutes * 60_000) continue
      const items = this.backlog(p)
      if (c.mode === 'build') {
        for (const it of items) if (it.status === 'proposed' && it.source === 'po' && it.risk !== 'high') { it.status = 'approved'; it.note = 'Auto-approved (low/medium risk)' }
      }
      const next = items.filter((x) => x.status === 'approved').sort((a, b) => b.impact / b.effort - a.impact / a.effort || a.createdAt - b.createdAt)[0]
      if (next) {
        this.build(p, next, 'autopilot')
        this.saveBacklog(p, items)
        this.write(p, 'autopilot-state.json', { ...s, runs: s.runs + 1, lastStart: Date.now() })
        continue
      }
      if (c.mode === 'build') this.saveBacklog(p, items)
      const open = items.filter((x) => x.status === 'proposed' || x.status === 'approved').length
      if (open < MIN_OPEN_IDEAS) {
        try { this.discover(p, 'autopilot') } catch { /* already discovering */ }
      }
    }
  }

  /** Queue hook: link results back to the backlog, and read the PO's proposals. */
  onFinished(q: QueueItem): void {
    const p = this.control.projects().find((x) => x.name === q.project)
    if (!p || q.kind !== 'task') return
    if (q.trade === DISCOVERY_TRADE && q.status === 'done' && q.runId) this.mergeProposals(p, q.runId)
    if (q.trade !== DISCOVERY_TRADE && q.status === 'done' && q.verdict === 'approved' && q.runId && this.config(p).autoApply) {
      try {
        const dir = findRun(p, q.runId)
        const fresh = deliveredFiles(p, dir).filter((f) => f.deployable && (f.state === 'new' || f.state === 'changed')).map((f) => f.path)
        if (fresh.length) { applyFiles(p, dir, fresh); q.note = `Auto-applied ${fresh.length} files to the project` }
      } catch (e) { q.note = `Auto-apply failed: ${(e as Error).message}` }
    }
    if (q.backlogId) {
      const items = this.backlog(p)
      const it = items.find((x) => x.id === q.backlogId)
      if (it) {
        it.runId = q.runId
        it.updatedAt = Date.now()
        if (q.status === 'done' && q.verdict !== 'rejected') { it.status = 'done'; it.note = undefined }
        else { it.status = 'failed'; it.note = q.status === 'done' ? 'reviewer rejected' : q.note ?? q.status }
        this.saveBacklog(p, items)
      }
    }
    setTimeout(() => this.tick(), 500)
  }

  mergeProposals(p: ControlProject, runId: string): number {
    const f = join(findRun(p, runId), 'deliverables', 'proposals.json')
    if (!existsSync(f)) return 0
    let raw: unknown
    try { raw = JSON.parse(readFileSync(f, 'utf8')) } catch { return 0 }
    const list = Array.isArray(raw) ? raw : (raw as { proposals?: unknown[] })?.proposals ?? []
    const items = this.backlog(p)
    const seen = new Set(items.map((x) => norm(x.title)))
    const auto = this.config(p).mode === 'build'
    let added = 0
    for (const r of list as Array<Record<string, unknown>>) {
      const title = String(r?.title ?? '').trim()
      const task = String(r?.task ?? '').trim()
      if (!title || !task || seen.has(norm(title))) continue
      seen.add(norm(title))
      const risk = (['low', 'medium', 'high'].includes(String(r.risk)) ? r.risk : 'medium') as Risk
      items.push({
        id: randomUUID().slice(0, 8), title: title.slice(0, 200), task: task.slice(0, 6000), why: String(r.why ?? '').slice(0, 1500),
        impact: clamp(r.impact, 1, 5), effort: clamp(r.effort, 1, 5), risk, area: String(r.area ?? '').slice(0, 60) || undefined,
        status: auto && risk !== 'high' ? 'approved' : 'proposed', source: 'po', createdAt: Date.now(), runId,
      })
      added++
    }
    if (added) this.saveBacklog(p, items)
    return added
  }

  private discoveryTask(p: ControlProject): string {
    const c = this.config(p)
    const team = p.trades.find((t) => t.id === p.defaultTrade)
    const items = this.backlog(p)
    const runs = recentRuns(p, 10)
    return [
      `Project: ${p.name}`,
      `Team: ${team ? `${team.name} (${team.agents.join(' → ')}): ${team.description}` : p.defaultTrade}`,
      `Owner's goal: ${c.goal.trim() || '(not set) Make the product more useful, trustworthy and easy to use; prioritise bugs that affect real users and data risks.'}`,
      '',
      'Current backlog (do NOT propose duplicates or near-duplicates):',
      ...(items.length ? items.slice(-40).map((x) => `- [${x.status}] ${x.title}${x.note ? ` (${x.note})` : ''}`) : ['- (empty)']),
      '',
      'Recent runs:',
      ...(runs.length ? runs.map((r) => `- ${r.status}${r.verdict ? '/' + r.verdict : ''}: ${r.task.split('\n')[0].slice(0, 160)}`) : ['- (none yet)']),
      '',
      'Find the 3–6 most valuable next improvements and deliver proposals.json as your instructions say.',
    ].join('\n')
  }
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const clamp = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || lo))
