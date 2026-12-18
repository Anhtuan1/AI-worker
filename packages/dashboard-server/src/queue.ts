// Work queue. Runs several items at once (one per project, up to the parallel limit): each task gets
// its own engine. A "deploy" step can follow a task; it runs only when the task was approved by the
// reviewer AND the owner approved the deploy (when queuing it, or later). Deploys use the project's
// own .ai-worker/deploy.json.
import { spawn } from 'child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { basename, dirname, join } from 'path'
import { randomUUID } from 'crypto'
import { followUpTask, isUsageLimit, PipelineEngine } from '@ai-worker/pipeline-engine'
import type { PipelineState } from '@ai-worker/shared'
import type { ControlProject, RunControl } from './control.js'
import { applyFiles, deliveredFiles, findRun } from './control.js'
import { rememberLive, slimLive, type LiveSnap } from './live-view.js'

export type QueueStatus = 'queued' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped' | 'cancelled'

export interface QueueItem {
  id: string
  kind: 'task' | 'deploy'
  project: string
  trade?: string
  task?: string
  /** Waits for this item; skipped when that item did not succeed */
  after?: string
  /** Deploy: runs whose files go live (default: the run of `after`) */
  runs?: string[]
  /** Deploy: the owner said yes */
  approved?: boolean
  /** Who asked: the owner, or always-on (autopilot) */
  source?: 'owner' | 'autopilot'
  /** Backlog item this task builds */
  backlogId?: string
  /** A task for one agent of the workflow (it works, the reviewers check, it learns) */
  agent?: string
  /** Durable work item this run continues. Absent means a new item. */
  workItemId?: string
  /** How many revision rounds this task may use. Absent keeps the workflow's own number. */
  rounds?: number
  /** Which pass this queue item is. The first request is 1. */
  redoRound?: number
  /** Keep passing the work on after every result, until the owner stops it. */
  continuous?: boolean
  /** When false, every agent in the workflow runs in order. Absent keeps the usual rule. */
  route?: boolean
  status: QueueStatus
  createdAt: number
  startedAt?: number
  finishedAt?: number
  /** Output folder name of the run this item produced */
  runId?: string
  verdict?: string
  tokens?: number
  note?: string
  /** Times this task was put back because the AI hit its usage limit */
  limitRetries?: number
  /** Do not start this task before this time. Other tasks still run. */
  retryAt?: number
}

export interface DeployConfig { label?: string; command: string; args: string[]; timeoutSec?: number }

export function deployConfig(projectPath: string): DeployConfig | undefined {
  const f = join(projectPath, '.ai-worker', 'deploy.json')
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as DeployConfig) : undefined
}

export const OPEN: QueueStatus[] = ['queued', 'waiting', 'running']
const KEEP_CLOSED = 60

export interface QueueHooks {
  /** Called for every new engine, so the dashboard can stream it (key = queue item id) */
  attach?(engine: PipelineEngine, key: string): void
  /** Max items running at once */
  maxParallel?(): number
  /** After an item ends */
  finished?(item: QueueItem): void
  changed?(items: QueueItem[]): void
  /** Engine factory (tests) */
  newEngine?(): PipelineEngine
}

export class RunQueue {
  items: QueueItem[] = []
  private engines = new Map<string, PipelineEngine>()
  /** Finished runs still shown on Live after the engine is gone. Capped. */
  private snaps: LiveSnap[] = []
  private timer: NodeJS.Timeout

  constructor(private control: RunControl, private file: string, private hooks: QueueHooks = {}) {
    try { this.items = JSON.parse(readFileSync(file, 'utf8')) as QueueItem[] } catch { this.items = [] }
    for (const it of this.items) if (it.status === 'running') this.finish(it, 'failed', 'Interrupted: the server stopped mid-run')
    this.timer = setInterval(() => this.tick(), 3000)
    this.timer.unref()
  }

  private closed = false
  close(): void { this.closed = true; clearInterval(this.timer) }

  list(): QueueItem[] { return this.items }

  /** Engines of running tasks, by queue item id */
  active(): Map<string, PipelineEngine> { return this.engines }

  /** Recent runs to draw again when a browser refreshes. Newest last. */
  snapshots(): LiveSnap[] { return this.snaps }

  /** Output folders of runs in progress */
  activeDirs(): string[] {
    return [...this.engines.values()].map((e) => e.getState()?.outputDir).filter((d): d is string => !!d)
  }

  busyProject(name: string): boolean { return this.items.some((x) => x.project === name && OPEN.includes(x.status)) }

  addTask(req: { project: string; trade: string; task: string; deploy?: boolean; autoApprove?: boolean; source?: 'owner' | 'autopilot'; backlogId?: string; agent?: string; workItemId?: string; rounds?: number; continuous?: boolean }): QueueItem[] {
    const project = this.project(req.project)
    if (req.deploy && !deployConfig(project.path)) throw new Error(`Project "${project.name}" has no .ai-worker/deploy.json`)
    const task = this.item({ kind: 'task', project: req.project, trade: req.trade, task: req.task, source: req.source ?? 'owner', backlogId: req.backlogId, ...(req.agent ? { agent: req.agent } : {}), ...(req.workItemId ? { workItemId: req.workItemId } : {}), ...(req.continuous ? { continuous: true, redoRound: 1 } : {}), ...(req.rounds ? { rounds: req.rounds, redoRound: 1 } : {}) })
    const added = [task]
    if (req.deploy) added.push(this.item({ kind: 'deploy', project: req.project, after: task.id, approved: !!req.autoApprove, source: req.source ?? 'owner' }))
    this.items.push(...added)
    this.changed()
    return added
  }

  addDeploy(req: { project: string; runs: string[]; approved: boolean }): QueueItem {
    const project = this.project(req.project)
    if (!deployConfig(project.path)) throw new Error(`Project "${project.name}" has no .ai-worker/deploy.json`)
    for (const id of req.runs) findRun(project, id)
    const it = this.item({ kind: 'deploy', project: req.project, runs: req.runs, approved: req.approved, source: 'owner' })
    this.items.push(it)
    this.changed()
    return it
  }

  approve(id: string): QueueItem {
    const it = this.get(id)
    if (it.kind !== 'deploy' || !['queued', 'waiting'].includes(it.status)) throw new Error('Nothing to approve')
    it.approved = true
    it.status = 'queued'
    this.changed()
    return it
  }

  cancel(id: string): QueueItem {
    const it = this.get(id)
    if (it.status === 'running') {
      if (it.kind === 'deploy') throw new Error('Deploying; it cannot be stopped midway')
      this.engines.get(id)?.stop()
      return it
    }
    if (!['queued', 'waiting'].includes(it.status)) throw new Error('This task has already finished')
    this.finish(it, 'cancelled', 'Cancelled by you')
    return it
  }

  /** Retry a failed, skipped or cancelled item: a fresh copy goes to the end of the queue. */
  retry(id: string): QueueItem {
    const it = this.get(id)
    if (OPEN.includes(it.status)) throw new Error('This task has not finished')
    const copy = this.item({ kind: it.kind, project: it.project, trade: it.trade, task: it.task, runs: it.runs, approved: it.approved, source: 'owner', backlogId: it.backlogId, ...(it.agent ? { agent: it.agent } : {}), ...(it.workItemId ? { workItemId: it.workItemId } : {}), ...(it.continuous ? { continuous: true } : {}), ...(it.rounds ? { rounds: it.rounds } : {}), ...(it.redoRound ? { redoRound: it.redoRound } : {}), ...(it.route === false ? { route: false } : {}) })
    if (it.kind === 'deploy' && !it.runs) {
      const dep = this.items.find((x) => x.id === it.after)
      if (!dep?.runId) throw new Error('The run to deploy is no longer known')
      copy.runs = [dep.runId]
    }
    this.items.push(copy)
    this.changed()
    return copy
  }

  /**
   * Change the order of waiting items: 'top' puts it before every other waiting item. A follow-up step
   * (e.g. a deploy after its task) moves with its task and never goes before it.
   */
  move(id: string, to: 'up' | 'down' | 'top'): QueueItem[] {
    const it = this.get(id)
    if (!['queued', 'waiting'].includes(it.status)) throw new Error('Only waiting tasks can be reordered')
    // The item and the steps that wait for it travel together
    const group = [it, ...this.items.filter((x) => x.after === it.id && OPEN.includes(x.status))]
    const rest = this.items.filter((x) => !group.includes(x))
    // Follow-up steps are not anchors: they stay right behind their own item
    const waiting = rest.filter((x) => ['queued', 'waiting'].includes(x.status) && !x.after)
    const at = this.items.indexOf(it)
    const before = waiting.filter((x) => this.items.indexOf(x) < at)
    const after = waiting.filter((x) => this.items.indexOf(x) > at && !group.includes(x))
    let anchor: QueueItem | undefined
    let place: 'before' | 'after' = 'before'
    if (to === 'top') anchor = waiting[0]
    else if (to === 'up') anchor = before[before.length - 1]
    else { anchor = after[0]; place = 'after' }
    if (!anchor) return this.items
    // Never before the item it waits for
    const dep = it.after ? rest.find((x) => x.id === it.after) : undefined
    let i = rest.indexOf(anchor) + (place === 'after' ? 1 : 0)
    if (place === 'after') {
      // Keep the anchor's own follow-ups right behind it
      while (i < rest.length && rest[i].after === anchor.id) i++
    }
    if (dep) i = Math.max(i, rest.indexOf(dep) + 1)
    rest.splice(i, 0, ...group)
    this.items = rest
    this.changed()
    return this.items
  }

  stopAll(): void { for (const e of this.engines.values()) e.stop() }

  /** Start every item that is ready, within the limits. */
  tick(): void {
    if (this.closed) return
    const limit = Math.max(1, this.hooks.maxParallel?.() ?? 2)
    let running = this.items.filter((x) => x.status === 'running').length
    for (const it of this.items) {
      if (running >= limit) break
      if (it.status !== 'queued' && it.status !== 'waiting') continue
      const dep = it.after ? this.items.find((x) => x.id === it.after) : undefined
      if (dep && OPEN.includes(dep.status)) continue
      if (dep && dep.status !== 'done') { this.finish(it, 'skipped', 'The previous task did not finish'); continue }
      if (dep && it.kind === 'deploy' && dep.verdict !== 'approved') { this.finish(it, 'skipped', 'Not deployed: the reviewer did not approve'); continue }
      if (it.kind === 'deploy' && !it.approved) {
        if (it.status !== 'waiting') { it.status = 'waiting'; it.note = 'Waiting for your approval to deploy'; this.changed() }
        continue
      }
      // One item per project at a time: the team works on one copy of the files.
      // Items are checked in queue order, so a project's earlier items start first.
      if (this.items.some((x) => x.status === 'running' && x.project === it.project)) continue
      // This task is waiting out a usage limit. Leave it and start whatever is behind it.
      if (it.kind === 'task' && it.retryAt && Date.now() < it.retryAt) continue
      it.status = 'running'
      it.startedAt = Date.now()
      it.retryAt = undefined
      it.note = it.continuous
        ? 'Keeps going until you stop'
        : it.rounds
          ? `Round ${it.redoRound ?? 1} of ${it.rounds}`
          : undefined
      running++
      this.changed()
      const job = it.kind === 'task' ? this.runTask(it) : this.runDeploy(it, dep)
      job.catch((e) => { if (it.status === 'running') this.finish(it, 'failed', (e as Error).message) })
        .finally(() => { this.engines.delete(it.id); this.changed(); setTimeout(() => this.tick(), 200) })
    }
  }

  private async runTask(it: QueueItem): Promise<void> {
    const engine = this.hooks.newEngine?.() ?? new PipelineEngine()
    engine.on('error', () => { /* reported through the queue item */ })
    this.engines.set(it.id, engine)
    this.hooks.attach?.(engine, it.id)
    const done = this.control.start({
      project: it.project, trade: it.trade!, task: it.task!,
      ...(it.agent ? { agent: it.agent } : {}),
      ...(it.workItemId ? { workItemId: it.workItemId } : {}),
      ...(it.route === false ? { route: false } : {}),
      // One fix inside this pass when a checker rejects. The next counted round is another queue item.
      // The engine's continuous flag stays off, so Stop ends the pass and 4 rounds stay 4 passes.
      ...((it.rounds || it.continuous) ? { maxRevisions: 1 } : {}),
    }, engine)
    it.runId = basename(engine.getState()?.outputDir ?? '') || undefined
    this.changed()
    try {
      const r = await done
      it.runId = basename(r.outputDir)
      it.verdict = r.verdict
      it.tokens = tokensOf(engine)
      this.finish(it, 'done', [r.verdict === 'rejected' ? 'reviewer rejected' : '', r.note ?? ''].filter(Boolean).join(' · ') || undefined)
      if (it.task?.trim()) this.queueRedo(it, r.verdict, r.rejectionNotes ?? [])
    } catch (e) {
      it.tokens = tokensOf(engine)
      const msg = (e as Error).message
      // The AI ran out of quota. Park this task until the reset. Do not hold the rest of the queue.
      const until = isUsageLimit(msg) ? limitResetAt(msg) : undefined
      if (until && (it.limitRetries ?? 0) < 3) {
        it.limitRetries = (it.limitRetries ?? 0) + 1
        it.retryAt = until
        it.status = 'queued'
        it.startedAt = undefined
        it.note = `AI usage limit reached; this task retries at ${new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
        this.changed()
        return
      }
      this.finish(it, /stopped by the user/i.test(msg) ? 'cancelled' : 'failed', /stopped by the user/i.test(msg) ? 'Stopped' : msg)
    } finally {
      this.remember(it.project, it.id, engine.getState())
    }
  }

  /**
   * Another pass of the whole team. A counted run stops when its rounds are used.
   * A continuous run queues the next pass after a rejection or an acceptance.
   */
  private queueRedo(it: QueueItem, verdict: string, notes: string[]): void {
    const round = it.redoRound ?? 1
    const again = it.continuous
      ? verdict === 'rejected' || verdict === 'approved' || verdict === 'no-review'
      : verdict === 'rejected' && !!it.rounds && round < it.rounds
    if (!again) return
    const next = round + 1
    const follow = this.item({
      kind: 'task',
      project: it.project,
      trade: it.trade,
      task: followUpTask(it.task ?? '', notes, { round: next, rounds: it.rounds, continuous: it.continuous, approved: verdict !== 'rejected' }),
      source: 'owner',
      route: false,
      redoRound: next,
      note: it.continuous ? 'Keeps going until you stop' : `Round ${next} of ${it.rounds}`,
      ...(it.continuous ? { continuous: true } : { rounds: it.rounds }),
      ...(it.workItemId ? { workItemId: it.workItemId } : {}),
    })
    this.items.push(follow)
    this.changed()
  }

  /** Keep the Live view after this engine is dropped. The task is not written twice: live.json leaves it blank. */
  private remember(project: string, key: string, state: PipelineState | null): void {
    if (!state?.id || !Object.keys(state.agents ?? {}).length) return
    const slim = slimLive(state)
    this.snaps = rememberLive(this.snaps, { key, project, state: slim })
    if (!state.outputDir) return
    try { writeFileSync(join(state.outputDir, 'live.json'), JSON.stringify({ ...slim, task: '' })) } catch { /* the run folder is enough */ }
  }

  private async runDeploy(it: QueueItem, dep?: QueueItem): Promise<void> {
    const p = this.project(it.project)
    const cfg = deployConfig(p.path)
    if (!cfg) throw new Error('The project has no .ai-worker/deploy.json')
    const runs = it.runs ?? (dep?.runId ? [dep.runId] : [])
    if (!runs.length) throw new Error('Unknown run to deploy')

    // Put the runs' files into the project folder first, then deploy exactly those files
    // Never put an older version back: when the project's file changed after the run ended (a later
    // run or the owner edited it), the project's newer version is kept and deployed, and flagged.
    const files = new Set<string>()
    const keptNewer: string[] = []
    for (const id of runs) {
      const dir = findRun(p, id)
      let ended = Infinity
      try { ended = Number(JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')).finishedAt) || Infinity } catch { /* old run: trust it */ }
      const all = deliveredFiles(p, dir).filter((f) => f.deployable)
      const newer = (f: string) => { try { return statSync(join(p.path, f)).mtimeMs > ended } catch { return false } }
      const fresh = all.filter((f) => f.state === 'new' || (f.state === 'changed' && !newer(f.path))).map((f) => f.path)
      keptNewer.push(...all.filter((f) => f.state === 'changed' && newer(f.path)).map((f) => f.path))
      if (fresh.length) applyFiles(p, dir, fresh)
      all.forEach((f) => files.add(f.path))
    }
    if (!files.size) { it.verdict = 'approved'; this.finish(it, 'done', 'No files to deploy'); return }

    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
    const out = join(p.path, '.ai-worker', 'output', `${stamp}-deploy-${it.id.slice(0, 8)}`)
    mkdirSync(out, { recursive: true })
    it.runId = basename(out)
    const list = [...files].sort()
    const meta = (status: string, verdict?: string) => writeFileSync(join(out, 'run.json'), JSON.stringify({
      trade: 'deploy', task: `Deploy: ${list.join(', ')}`, status, verdict,
      startedAt: it.startedAt, finishedAt: status === 'running' ? undefined : Date.now(), runs,
    }, null, 2))
    meta('running')
    writeFileSync(join(out, 'files.json'), JSON.stringify(list))
    this.changed()

    const args = cfg.args.map((a) => a.replace('{files}', join(out, 'files.json')).replace('{output}', out))
    const { code, log } = await run(cfg.command, args, p.path, (cfg.timeoutSec ?? 900) * 1000)
    const ok = code === 0
    writeFileSync(join(out, 'SUMMARY.md'), [
      `# Deploy${cfg.label ? `: ${cfg.label}` : ''}`, '',
      `**Result:** ${ok ? 'succeeded' : `failed (code ${code})`}`, '',
      '## File', ...list.map((f) => `- ${f}${keptNewer.includes(f) ? ' (a newer version is in the project)' : ''}`), '',
      ...(keptNewer.length ? ['> Files marked "newer version" were changed after this run, so the project\'s current version was deployed instead of the run\'s older one.', ''] : []),
      '## From run', ...runs.map((r) => `- ${r}`), '',
      '## Log', '```text', log.trim(), '```', '',
    ].join('\n'))
    meta('done', ok ? 'approved' : 'rejected')
    it.verdict = ok ? 'approved' : 'rejected'
    this.finish(it, ok ? 'done' : 'failed', log.trim().split('\n').pop()?.slice(0, 200))
  }

  private item(x: Omit<QueueItem, 'id' | 'status' | 'createdAt'>): QueueItem {
    return { id: randomUUID(), status: 'queued', createdAt: Date.now(), ...x }
  }

  private get(id: string): QueueItem {
    const it = this.items.find((x) => x.id === id)
    if (!it) throw new Error('Task not found in the queue')
    return it
  }

  private project(name: string): ControlProject {
    const p = this.control.projects().find((x) => x.name === name)
    if (!p) throw new Error(`Unknown project "${name}"`)
    return p
  }

  private finish(it: QueueItem, status: QueueStatus, note?: string): void {
    it.status = status
    it.finishedAt = Date.now()
    it.note = note
    this.changed()
    try { this.hooks.finished?.(it) } catch { /* a hook must not break the queue */ }
  }

  private changed(): void {
    // Keep every open item and the most recent closed ones
    const closed = this.items.filter((x) => !OPEN.includes(x.status))
    const drop = new Set(closed.slice(0, Math.max(0, closed.length - KEEP_CLOSED)).map((x) => x.id))
    this.items = this.items.filter((x) => !drop.has(x.id))
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.items, null, 2))
    this.hooks.changed?.(this.items)
  }
}

/**
 * When an error says the AI's usage limit was hit, the time it resets (or 30 minutes from now when the
 * message gives no time). E.g. "You've hit your 5-hour limit · resets 6:10am (Etc/GMT-7)". Undefined otherwise.
 */
export function limitResetAt(msg: string, now = Date.now()): number | undefined {
  if (!isUsageLimit(msg)) return undefined
  const m = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(msg)
  if (!m) return now + 30 * 60_000
  let h = Number(m[1]) % 12
  if (!m[3]) h = Number(m[1]) % 24
  else if (m[3].toLowerCase() === 'pm') h += 12
  const min = Number(m[2] ?? 0)
  const offsetMin = zoneOffsetMin(msg, now)
  const local = new Date(now + offsetMin * 60_000)
  let at = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, min) - offsetMin * 60_000
  if (at <= now) at += 24 * 3600_000
  // A minute of margin
  return at + 60_000
}

/** Etc/GMT-7 means UTC+7. Asia/Saigon is the zone Claude prints for Vietnam. Otherwise the machine's zone. */
function zoneOffsetMin(msg: string, now: number): number {
  const etc = /Etc\/GMT([+-]\d{1,2})/i.exec(msg)
  if (etc) return -Number(etc[1]) * 60
  if (/Asia\/(?:Saigon|Ho_Chi_Minh)/i.test(msg)) return 7 * 60
  return -new Date(now).getTimezoneOffset()
}

function tokensOf(engine: PipelineEngine): number {
  const s = engine.getState()
  return s ? Object.values(s.agents).reduce((n, a) => n + (a.tokensUsed ?? 0), 0) : 0
}

function run(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<{ code: number | null; log: string }> {
  return new Promise((done) => {
    let log = ''
    const child = spawn(cmd, args, { cwd, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } })
    const add = (b: Buffer) => { log += b.toString('utf8'); if (log.length > 200_000) log = log.slice(-100_000) }
    child.stdout.on('data', add)
    child.stderr.on('data', add)
    const timer = setTimeout(() => { log += `\n(stopped after ${timeoutMs / 1000}s)`; child.kill() }, timeoutMs)
    child.on('error', (e) => { clearTimeout(timer); done({ code: null, log: log + '\n' + e.message }) })
    child.on('close', (code) => { clearTimeout(timer); done({ code, log }) })
  })
}
