// Start/stop runs, manage projects, agents, settings and always-on, browse or apply results.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'fs'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'path'
import { homedir } from 'os'
import type { IncomingMessage } from 'http'
import type { Express, Request, Response } from 'express'
import type { PipelineEngine } from '@ai-worker/pipeline-engine'
import { DB_PATH } from '@ai-worker/shared'
import { RunQueue, deployConfig } from './queue.js'
import { liveFromDir } from './live-view.js'
import { SettingsStore } from './settings.js'
import { Autopilot } from './autopilot.js'
import { AuditLog, describeChange } from './audit.js'
import { clampRounds, readLessons, removeLesson } from '@ai-worker/pipeline-engine'

export interface ControlProject {
  name: string
  path: string
  defaultTrade?: string
  models?: Record<string, string>
  /** What the AI understood about the project, and the owner's description */
  profile?: { summary?: string; description?: string; work?: string; stack?: string[] }
  trades: Array<{ id: string; name: string; description: string; status: string; agents: string[]; starterTasks: string[] }>
}

export interface TeamAgent {
  id: string; name: string; emoji: string; role: string; tier: string
  model: string
  /** The model comes from .ai-worker/agents/<id>.json rather than the tier */
  modelOverride: boolean
  instructions: string
  /** Instructions are the project's own copy (not the built-in pack) */
  customInstructions: boolean
  skills: string[]
}

export interface ProviderInfo {
  id: string; label: string; cost: string; available: boolean; needs: string[]; vision: boolean; models: string[]
  /** cli = Sign in opens the provider's login; key = paste a secret; local = runs on this computer */
  connect?: 'cli' | 'key' | 'local'
  /** Env var name for a key provider. Never the value. */
  secret?: string | null
}

/** What the CLI gives the server; the server itself knows nothing about trade packs. */
export interface RunControl {
  projects(): ControlProject[]
  /** Starts a run on the given engine; resolves when the run ends */
  /** Starts a run; with `agent`, only that agent works and the reviewers after it check its work */
  start(req: { project: string; trade: string; task: string; agent?: string; workItemId?: string; route?: boolean; maxRevisions?: number; continuous?: boolean }, engine: PipelineEngine): Promise<{ outputDir: string; verdict: string; note?: string; rejectionNotes?: string[] }>
  addProject?(req: {
    path: string; name?: string; trade: string; models?: Record<string, string>
    profile?: Record<string, unknown>; private?: string[]
    team?: { name?: string; agents: Array<{ key: string; name: string; emoji?: string; role: string; tier?: 'reasoning' | 'fast'; reviewer?: boolean; instructions?: string; skills?: string[]; model?: string | null; from?: string[]; sendBackTo?: string | null }> }
  }): ControlProject
  /** New-project wizard: what is in this folder (AI) */
  scanProject?(path: string, model?: string): Promise<unknown>
  /** A team of agents for the project and the owner's work (AI); with `existing`, only what is missing */
  proposeTeam?(input: { project?: string; profile?: Record<string, unknown>; existing?: Array<{ key: string; name: string; role: string; reviewer?: boolean }>; ask?: string; model?: string }): Promise<unknown>
  profile?(project: string): unknown
  saveProfile?(project: string, patch: Record<string, unknown>): unknown
  removeProject?(name: string): void
  updateProject?(name: string, patch: { defaultTrade?: string; models?: Record<string, string> }): void
  providers?(): ProviderInfo[] | Promise<ProviderInfo[]>
  /** Built-in teams, for a new project */
  packs?(): Array<{ id: string; name: string; description: string; status: string; agents: string[] }>
  checkAi?(model: string): Promise<{ ok: boolean; ms: number; message: string }>
  /** Write one provider's key into .env. Local machine only. */
  saveProviderSecret?(provider: string, value: string): { message: string }
  /** Open Claude or Grok sign-in on this computer. Local machine only. */
  startProviderLogin?(provider: string): Promise<{ message: string }>
  /** Check GitHub, Jira, Figma or Slack, then save the credentials. Local machine only. */
  connectIntegration?(input: { id: string; useCli?: boolean; values?: Record<string, string> }): Promise<{ message: string }>
  team?(project: string, trade: string): TeamAgent[]
  saveAgent?(project: string, trade: string, agentId: string, patch: { model?: string | null; instructions?: string; skills?: string[] }): void
  workflows?(project: string): unknown[]
  saveWorkflow?(project: string, trade: string, patch: Record<string, unknown>): unknown
  createWorkflow?(project: string, from: string, name: string, id?: string): unknown
  removeWorkflow?(project: string, trade: string): void
  workItems?(project: string): unknown
  openWork?(project: string, title: string): unknown
  getWork?(project: string, id: string): { id: string; assignee?: string; status: string } | undefined
  assignWork?(project: string, id: string, agentId: string): { id: string; assignee?: string; status: string }
  commentWork?(project: string, id: string, text: string): unknown
  releaseWork?(project: string, id: string): unknown
  wakeBrief?(project: string, id: string): string
  sessions?(project: string): unknown
  resetSessions?(project: string, agentId?: string): unknown
  skills?(project?: string): Array<{ id: string; name: string; description: string; tags: string[]; body: string; scope: string }>
  saveSkill?(s: { id: string; name: string; description?: string; tags?: string[]; body: string }): unknown
  removeSkill?(id: string): void
  chat?(project: string, trade: string, agent: string, text?: string): Promise<unknown[]> | unknown[]
  /** One-off question to the project's AI (editor: inline edit, explain). tier 'fast' = the cheap model. */
  ask?(project: string, prompt: string, tier?: 'reasoning' | 'fast'): Promise<string>
  /** One question to a named model. The answer is text only: no team, no tools, no files. */
  askDirect?(project: string, prompt: string, model: string, history?: Array<{ role: 'user' | 'assistant'; content: string }>): Promise<string>
  clearChat?(project: string, trade: string, agent: string): void
  agentTemplates?(): unknown[]
  saveAgentTemplate?(t: Record<string, unknown>): unknown
  removeAgentTemplate?(id: string): void
  /** AI turns a description into an agent (connected to the workflow's agents when project+trade are given) */
  draftAgent?(description: string, project?: string, trade?: string, workflow?: { name: string; agents: Array<{ id: string; name: string; role: string; receivesChecks?: boolean }>; pipeline: string[] }): Promise<unknown>
  /** Add an agent from a template id and/or fields, placed and connected in the workflow */
  addAgent?(project: string, trade: string, a: Record<string, any>): unknown
  /** Start the dashboard when the owner logs in to Windows */
  autostart?(): { supported: boolean; enabled: boolean; port: number; file?: string }
  setAutostart?(on: boolean, port: number): { supported: boolean; enabled: boolean; port: number; file?: string }
}

export interface ControlIO {
  broadcast(msg: object): void
  attach(engine: PipelineEngine, key: string): void
}

const MAX_VIEW = 400_000

/** Same machine, and not a page of another site (also blocks DNS rebinding through the Host header). */
export function isLocalRequest(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  const host = req.headers.host ?? ''
  return isLoopback(req.socket.remoteAddress) && isLocalOrigin(`http://${host}`) && (!origin || isLocalOrigin(origin))
}

let remoteCheck: (req: IncomingMessage) => boolean = () => false
/** Let signed-in remote devices (see remote.ts) do what the owner can do on this machine. */
export function setRemoteCheck(fn: (req: IncomingMessage) => boolean): void { remoteCheck = fn }

/** This machine, or the owner's signed-in phone. */
export function isSafeRequest(req: IncomingMessage): boolean {
  return isLocalRequest(req) || remoteCheck(req)
}

export function mountControl(
  app: Express, engine: PipelineEngine, control: RunControl, io: ControlIO,
  files: { queueFile?: string; settingsFile?: string; auditFile?: string; port?: number } = {},
): { queue: RunQueue; autopilot: Autopilot; settings: SettingsStore; audit: AuditLog } {
  const settings = new SettingsStore(files.settingsFile ?? join(DB_PATH, 'settings.json'))
  const audit = new AuditLog(files.auditFile ?? join(dirname(files.queueFile ?? join(DB_PATH, 'queue.json')), 'audit.jsonl'))
  let autopilot: Autopilot | undefined
  const queue = new RunQueue(control, files.queueFile ?? join(DB_PATH, 'queue.json'), {
    attach: (e, key) => io.attach(e, key),
    maxParallel: () => settings.get().maxParallel,
    changed: (items) => io.broadcast({ type: 'queue', items }),
    finished: (it) => {
      if (it.kind === 'deploy' && it.status !== 'cancelled') {
        audit.add({ by: 'queue', action: it.status === 'done' ? 'Deploy: done' : it.status === 'skipped' ? 'Deploy: skipped' : 'Deploy: failed', project: it.project, detail: [it.runId, it.note].filter(Boolean).join(' · '), ok: it.status === 'done' })
      } else if (it.source === 'autopilot') {
        audit.add({ by: 'autopilot', action: `Always-on: ${it.trade === 'po' ? 'PO looks for improvements' : 'does the work'} (${it.status})`, project: it.project, detail: it.task?.split('\n')[0], ok: it.status === 'done' })
      }
      autopilot?.onFinished(it)
      io.broadcast({ type: 'queueFinished', item: it })
    },
  })
  autopilot = new Autopilot(control, queue, settings, (project) => io.broadcast({ type: 'project', project }))

  app.use(['/api/control', '/api/runs', '/api/ask', '/api/queue', '/api/projects', '/api/settings', '/api/integrations', '/api/fs', '/api/skills', '/api/audit', '/api/agent-templates', '/api/scan', '/api/team'], (req, res, next) => {
    if (!isSafeRequest(req)) { res.status(403).json({ error: 'only from this machine' }); return }
    // Every change goes to the audit log, with whether it worked
    if (req.method === 'POST') {
      const path = req.originalUrl.split('?')[0]
      res.on('finish', () => {
        const d = describeChange(path, (req.body ?? {}) as Record<string, unknown>)
        if (d) audit.add({ by: 'owner', ...d, ok: res.statusCode < 400 })
      })
    }
    next()
  })
  const guard = (res: Response, fn: () => unknown) => {
    try { res.json(fn()) } catch (e) { res.status(400).json({ error: (e as Error).message }) }
  }
  const guardAsync = (res: Response, fn: () => Promise<unknown>) => {
    fn().then((v) => res.json(v), (e) => res.status(400).json({ error: (e as Error).message }))
  }
  const project = (name: string) => {
    const p = control.projects().find((x) => x.name === name)
    if (!p) throw new Error(`Unknown project "${name}"`)
    return p
  }
  const need = <K extends keyof RunControl>(k: K): NonNullable<RunControl[K]> => {
    const f = control[k]
    if (!f) throw new Error('Not supported in this mode')
    return (f as Function).bind(control) as NonNullable<RunControl[K]>
  }
  const liveDirs = () => [...queue.activeDirs(), ...(engine.isBusy() ? [engine.getState()?.outputDir ?? ''] : [])].map((d) => resolve(d))
  const live = (dir: string) => liveDirs().includes(resolve(dir))
  const body = (req: Request) => (req.body ?? {}) as Record<string, any>

  // ---------- projects & settings ----------
  const projectView = (p: ControlProject) => ({
    ...p,
    deploy: deployConfig(p.path)?.label ?? (deployConfig(p.path) ? 'server' : null),
    autopilot: autopilot!.status(p),
    busy: queue.busyProject(p.name),
  })
  app.get('/api/control', (_, res) => guard(res, () => ({
    projects: control.projects().map(projectView),
    busy: queue.items.some((x) => x.status === 'running'),
    settings: settings.get(),
  })))
  app.get('/api/settings', (_, res) => guardAsync(res, async () => ({
    ...settings.get(),
    providers: (await control.providers?.()) ?? [],
    packs: control.packs?.() ?? [],
  })))
  app.post('/api/settings', (req, res) => guard(res, () => {
    const s = settings.set(body(req))
    io.broadcast({ type: 'settings', settings: s })
    queue.tick(); autopilot!.tick()
    return s
  }))
  app.get('/api/settings/autostart', (_, res) => guard(res, () => control.autostart?.() ?? { supported: false, enabled: false, port: files.port ?? 4000 }))
  app.post('/api/settings/autostart', (req, res) => {
    // Starting programs on this computer is decided on this computer
    if (!isLocalRequest(req)) { res.status(403).json({ error: 'Only from the computer itself' }); return }
    guard(res, () => need('setAutostart')(body(req).enabled === true, files.port ?? 4000))
  })
  app.get('/api/audit', (req, res) => guard(res, () => audit.list({ limit: Number(req.query.limit) || 200, project: req.query.project ? String(req.query.project) : undefined })))
  app.post('/api/settings/check-ai', (req, res) => guardAsync(res, async () => need('checkAi')(String(body(req).model ?? ''))))
  app.post('/api/settings/secret', (req, res) => {
    if (!isLocalRequest(req)) { res.status(403).json({ error: 'Only from the computer itself' }); return }
    const b = body(req)
    guard(res, () => need('saveProviderSecret')(String(b.provider ?? ''), String(b.value ?? '')))
  })
  app.post('/api/settings/login', (req, res) => {
    if (!isLocalRequest(req)) { res.status(403).json({ error: 'Only from the computer itself' }); return }
    guardAsync(res, async () => need('startProviderLogin')(String(body(req).provider ?? '')))
  })
  app.post('/api/integrations/connect', (req, res) => {
    if (!isLocalRequest(req)) { res.status(403).json({ error: 'Only from the computer itself' }); return }
    const b = body(req)
    const raw = b.values
    const values = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' ? v : '']))
      : undefined
    guardAsync(res, () => need('connectIntegration')({ id: String(b.id ?? ''), useCli: b.useCli === true, values }))
  })

  // New-project wizard
  app.post('/api/scan', (req, res) => guardAsync(res, async () => need('scanProject')(String(body(req).path ?? ''), body(req).model ? String(body(req).model) : undefined)))
  app.post('/api/team/propose', (req, res) => guardAsync(res, async () => {
    const b = body(req)
    return need('proposeTeam')({ project: b.project ? project(String(b.project)).name : undefined, profile: b.profile, existing: b.existing, ask: b.ask ? String(b.ask) : undefined, model: b.model ? String(b.model) : undefined })
  }))
  app.get('/api/projects/:name/profile', (req, res) => guard(res, () => need('profile')(project(req.params.name).name)))
  app.post('/api/projects/:name/profile', (req, res) => guard(res, () => {
    const b = body(req)
    const text = ['description', 'work', 'summary', 'purpose', 'name'].filter((k) => typeof b[k] === 'string').map((k) => [k, String(b[k]).slice(0, 4000)])
    const lists = ['stack', 'features', 'risks', 'suggestedWork'].filter((k) => Array.isArray(b[k])).map((k) => [k, (b[k] as unknown[]).slice(0, 20).map((x) => String(x).slice(0, 400))])
    const other = [...(Array.isArray(b.structure) ? [['structure', (b.structure as any[]).slice(0, 20).map((x) => ({ path: String(x?.path ?? ''), what: String(x?.what ?? '') }))]] : []),
      ...(typeof b.scannedAt === 'number' ? [['scannedAt', b.scannedAt]] : []), ...(typeof b.fileCount === 'number' ? [['fileCount', b.fileCount]] : [])]
    const patch = Object.fromEntries([...text, ...lists, ...other])
    const r = need('saveProfile')(project(req.params.name).name, patch)
    io.broadcast({ type: 'project', project: req.params.name })
    return r
  }))
  app.post('/api/projects', (req, res) => guard(res, () => {
    const b = body(req)
    const p = need('addProject')({
      path: String(b.path ?? ''), name: b.name ? String(b.name) : undefined, trade: String(b.trade ?? 'software'), models: b.models,
      profile: b.profile && typeof b.profile === 'object' ? b.profile : undefined,
      private: Array.isArray(b.private) ? b.private.map(String) : undefined,
      team: b.team && Array.isArray(b.team.agents) ? b.team : undefined,
    })
    io.broadcast({ type: 'project', project: p.name })
    return { ...projectView(project(p.name)), agentIds: (p as { agentIds?: Record<string, string> }).agentIds }
  }))
  app.post('/api/projects/:name/remove', (req, res) => guard(res, () => {
    if (queue.busyProject(req.params.name)) throw new Error('The project has work running or waiting')
    need('removeProject')(req.params.name)
    io.broadcast({ type: 'project', project: req.params.name })
    return { ok: true }
  }))
  app.post('/api/projects/:name', (req, res) => guard(res, () => {
    project(req.params.name)
    const b = body(req)
    need('updateProject')(req.params.name, { defaultTrade: b.defaultTrade, models: b.models })
    io.broadcast({ type: 'project', project: req.params.name })
    return projectView(project(req.params.name))
  }))
  app.get('/api/projects/:name/team', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    return need('team')(p.name, String(req.query.trade ?? p.defaultTrade ?? 'software'))
  }))
  app.post('/api/projects/:name/team/:agent', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    const b = body(req)
    need('saveAgent')(p.name, String(b.trade ?? p.defaultTrade), req.params.agent, { model: b.model, instructions: b.instructions, skills: Array.isArray(b.skills) ? b.skills.map(String) : undefined })
    return need('team')(p.name, String(b.trade ?? p.defaultTrade))
  }))

  // ---------- workflows (trade packs), rules, skills ----------
  app.get('/api/projects/:name/workflows', (req, res) => guard(res, () => need('workflows')(project(req.params.name).name)))
  app.post('/api/projects/:name/workflows', (req, res) => guard(res, () => {
    const b = body(req)
    const w = need('createWorkflow')(project(req.params.name).name, String(b.from ?? ''), String(b.name ?? ''), b.id ? String(b.id) : undefined)
    io.broadcast({ type: 'project', project: req.params.name })
    return w
  }))
  app.post('/api/projects/:name/workflows/:trade', (req, res) => guard(res, () => {
    const w = need('saveWorkflow')(project(req.params.name).name, req.params.trade, body(req))
    io.broadcast({ type: 'project', project: req.params.name })
    return w
  }))
  app.post('/api/projects/:name/workflows/:trade/remove', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    if (queue.busyProject(p.name)) throw new Error('The project has work running or waiting')
    need('removeWorkflow')(p.name, req.params.trade)
    io.broadcast({ type: 'project', project: p.name })
    return { ok: true }
  }))
  // Direct chat with one agent
  app.get('/api/projects/:name/chat/:trade/:agent', (req, res) => guardAsync(res, async () => need('chat')(project(req.params.name).name, req.params.trade, req.params.agent)))
  app.post('/api/projects/:name/chat/:trade/:agent', (req, res) => guardAsync(res, async () => need('chat')(project(req.params.name).name, req.params.trade, req.params.agent, String(body(req).text ?? ''))))
  app.post('/api/projects/:name/chat/:trade/:agent/clear', (req, res) => guard(res, () => { need('clearChat')(project(req.params.name).name, req.params.trade, req.params.agent); return [] }))
  app.get('/api/projects/:name/rules', (req, res) => guard(res, () => readRules(project(req.params.name))))
  app.post('/api/projects/:name/rules', (req, res) => guard(res, () => writeRules(project(req.params.name), body(req))))
  // Lessons learned from reviewer rejections
  app.get('/api/projects/:name/lessons', (req, res) => guard(res, () => readLessons(join(project(req.params.name).path, '.ai-worker')).reverse()))
  app.post('/api/projects/:name/lessons/:id/remove', (req, res) => guard(res, () => {
    const dir = join(project(req.params.name).path, '.ai-worker')
    removeLesson(dir, req.params.id)
    return readLessons(dir).reverse()
  }))
  app.post('/api/projects/:name/lessons/:id/promote', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    const dir = join(p.path, '.ai-worker')
    const l = readLessons(dir).find((x) => x.id === req.params.id)
    if (!l) throw new Error('Lesson not found')
    const now = readRules(p)
    writeRules(p, { business: [...now.business, { id: `lesson-${l.id}`, description: String(body(req).text ?? l.text), trade: l.trade, enabled: true }] })
    removeLesson(dir, l.id)
    return { lessons: readLessons(dir).reverse(), rules: readRules(p) }
  }))
  // Agent templates & adding agents
  app.get('/api/agent-templates', (_, res) => guard(res, () => need('agentTemplates')()))
  app.post('/api/agent-templates/draft', (req, res) => guardAsync(res, async () => {
    const b = body(req)
    return need('draftAgent')(String(b.description ?? ''), b.project ? project(String(b.project)).name : undefined, b.trade ? String(b.trade) : undefined, b.workflow && Array.isArray(b.workflow.pipeline) ? b.workflow : undefined)
  }))
  app.post('/api/agent-templates', (req, res) => guard(res, () => need('saveAgentTemplate')(body(req))))
  app.post('/api/agent-templates/:id/remove', (req, res) => guard(res, () => { need('removeAgentTemplate')(req.params.id); return { ok: true } }))
  app.post('/api/projects/:name/workflows/:trade/agents', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    const r = need('addAgent')(p.name, req.params.trade, body(req))
    io.broadcast({ type: 'project', project: p.name })
    return r
  }))
  app.get('/api/skills', (req, res) => guard(res, () => need('skills')(req.query.project ? project(String(req.query.project)).name : undefined)))
  app.post('/api/skills', (req, res) => guard(res, () => need('saveSkill')(body(req) as any)))
  app.post('/api/skills/:id/remove', (req, res) => guard(res, () => { need('removeSkill')(req.params.id); return { ok: true } }))

  // ---------- durable work items ----------
  app.get('/api/projects/:name/work', (req, res) => guard(res, () => ({ items: need('workItems')(project(req.params.name).name) })))
  app.post('/api/projects/:name/work', (req, res) => guard(res, () => need('openWork')(project(req.params.name).name, String(body(req).title ?? ''))))
  app.post('/api/projects/:name/work/:id/assign', (req, res) => guard(res, () => need('assignWork')(project(req.params.name).name, req.params.id, String(body(req).agentId ?? ''))))
  app.post('/api/projects/:name/work/:id/comment', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    const item = need('commentWork')(p.name, req.params.id, String(body(req).text ?? '')) as { id: string; assignee?: string }
    if (body(req).wake === true) return wakeItem(p, req.params.id, String(body(req).agentId || item.assignee || ''), String(body(req).trade || ''))
    return item
  }))
  app.post('/api/projects/:name/work/:id/release', (req, res) => guard(res, () => need('releaseWork')(project(req.params.name).name, req.params.id)))
  app.post('/api/projects/:name/work/:id/wake', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    const current = need('getWork')(p.name, req.params.id)
    return wakeItem(p, req.params.id, String(body(req).agentId || current?.assignee || ''), String(body(req).trade || ''))
  }))
  app.get('/api/projects/:name/sessions', (req, res) => guard(res, () => ({ sessions: need('sessions')(project(req.params.name).name) })))
  app.post('/api/projects/:name/sessions/reset', (req, res) => guard(res, () => need('resetSessions')(project(req.params.name).name, body(req).agentId ? String(body(req).agentId) : undefined)))

  const wakeItem = (p: ControlProject, id: string, agentId: string, trade: string) => {
    if (!agentId) throw new Error('Assign one agent first')
    const item = need('assignWork')(p.name, id, agentId)
    const brief = need('wakeBrief')(p.name, id)
    const added = queue.addTask({ project: p.name, trade: trade || p.defaultTrade || 'software', task: brief, agent: agentId, workItemId: id })
    queue.tick()
    return { item, queued: added }
  }

  // ---------- always-on & backlog ----------
  app.get('/api/projects/:name/backlog', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    return { items: autopilot!.backlog(p), autopilot: autopilot!.status(p) }
  }))
  app.post('/api/projects/:name/autopilot', (req, res) => guard(res, () => autopilot!.setConfig(project(req.params.name), body(req))))
  app.post('/api/projects/:name/discover', (req, res) => guard(res, () => autopilot!.discover(project(req.params.name), 'owner')))
  app.post('/api/projects/:name/backlog', (req, res) => guard(res, () => autopilot!.addIdea(project(req.params.name), body(req) as any)))
  app.post('/api/projects/:name/backlog/:id/:action', (req, res) => guard(res, () => {
    const a = req.params.action
    if (!['approve', 'reject', 'run', 'reopen', 'delete'].includes(a)) throw new Error('Unknown action')
    return autopilot!.act(project(req.params.name), req.params.id, a as any) ?? { ok: true }
  }))

  // Folder picker for "add project": directories only, on this machine
  app.get('/api/fs', (req, res) => guard(res, () => {
    const at = resolve(String(req.query.path || homedir()))
    if (!existsSync(at) || !statSync(at).isDirectory()) throw new Error('No such folder')
    const dirs = readdirSync(at, { withFileTypes: true })
      .filter((d) => { try { return d.isDirectory() && !d.name.startsWith('.') && !['node_modules', '$Recycle.Bin'].includes(d.name) } catch { return false } })
      .map((d) => d.name).sort((a, b) => a.localeCompare(b)).slice(0, 400)
    const parent = dirname(at)
    return { path: at, parent: parent === at ? null : parent, root: parse(at).root, dirs, hasAiWorker: existsSync(join(at, '.ai-worker')) }
  }))

  // ---------- queue & runs ----------
  app.post('/api/runs', (req, res) => guard(res, () => {
    const { project: name, trade, task, deploy, autoApprove, agent, redoOnReject, rounds, continuous } = body(req)
    if (typeof name !== 'string' || typeof trade !== 'string' || typeof task !== 'string' || !task.trim()) throw new Error('project, trade and task are required')
    project(name)
    const keepGoing = continuous === true
    // A bare redo flag is four rounds: more than the old two-round stop.
    const redoRounds = keepGoing ? undefined : clampRounds(rounds) ?? (redoOnReject === true ? 4 : undefined)
    // Always through the queue: starts now when the project is free, otherwise waits its turn
    const added = queue.addTask({ project: name, trade, task: task.trim(), deploy: deploy === true, autoApprove: autoApprove === true, agent: typeof agent === 'string' && agent ? agent : undefined, ...(keepGoing ? { continuous: true } : {}), ...(redoRounds ? { rounds: redoRounds } : {}) })
    queue.tick()
    return { ok: true, queued: added, waiting: added[0].status !== 'running' }
  }))
  // One named model answers in the composer. This does not enter the queue or the team pipeline.
  app.post('/api/ask', (req, res) => guardAsync(res, async () => {
    const b = body(req)
    const name = typeof b.project === 'string' ? b.project : ''
    const model = typeof b.model === 'string' ? b.model.trim() : ''
    const prompt = typeof b.prompt === 'string' ? b.prompt.trim() : ''
    if (!name || !model || !prompt) throw new Error('project, model and prompt are required')
    if (model.length > 200) throw new Error('Unknown model')
    if (prompt.length > 16000) throw new Error('That question is too long')
    project(name)
    const raw = Array.isArray(b.history) ? b.history.slice(-8) : []
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = []
    for (const m of raw) {
      if (!m || typeof m !== 'object') continue
      const role = (m as { role?: unknown }).role
      const content = (m as { content?: unknown }).content
      if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') continue
      const text = content.trim().slice(0, 4000)
      if (text) history.push({ role, content: text })
    }
    const text = await need('askDirect')(name, prompt, model, history)
    return { text }
  }))
  app.get('/api/queue', (_, res) => guard(res, () => queue.list()))
  app.post('/api/queue/:id/approve', (req, res) => guard(res, () => { const it = queue.approve(req.params.id); queue.tick(); return it }))
  app.post('/api/queue/:id/cancel', (req, res) => guard(res, () => queue.cancel(req.params.id)))
  app.post('/api/queue/:id/move', (req, res) => guard(res, () => queue.move(req.params.id, String(body(req).to ?? 'up') as any)))
  app.post('/api/queue/:id/retry', (req, res) => guard(res, () => { const it = queue.retry(req.params.id); queue.tick(); return it }))
  app.post('/api/runs/:project/:id/deploy', (req, res) => guard(res, () => {
    project(req.params.project)
    const it = queue.addDeploy({ project: req.params.project, runs: [req.params.id], approved: req.body?.approved === true })
    queue.tick()
    return it
  }))
  app.post('/api/runs/stop', (_, res) => guard(res, () => { queue.stopAll(); engine.stop(); return { ok: true } }))

  // The team and conversation last drawn for this project, so Live survives a refresh.
  app.get('/api/projects/:name/live', (req, res) => guard(res, () => {
    const p = project(req.params.name)
    const runningItem = queue.list().find((it) => it.project === p.name && it.status === 'running' && it.kind === 'task')
    let best: { dir: string; at: number } | null = null
    for (const dir of runDirs(p)) {
      const at = runInfo(p, dir, false).startedAt
      if (!best || at >= best.at) best = { dir, at }
    }
    const onDisk = best ? liveFromDir(best.dir, live(best.dir)) : null
    if (runningItem && onDisk && runningItem.runId && best!.dir.split(sep).pop() === runningItem.runId) {
      return { key: runningItem.id, project: p.name, state: onDisk }
    }
    const mem = [...queue.snapshots()].reverse().find((s) => s.project === p.name)
    if (mem && (!onDisk || mem.state.startedAt >= onDisk.startedAt)) return { key: mem.key, project: p.name, state: mem.state }
    if (!onDisk || !best) return { key: '', project: p.name, state: null }
    return { key: `run:${best.dir.split(sep).pop()}`, project: p.name, state: onDisk }
  }))

  app.get('/api/runs', (_, res) => guard(res, () =>
    control.projects().flatMap((p) => runDirs(p).map((dir) => runInfo(p, dir, live(dir)))).sort((a, b) => b.startedAt - a.startedAt).slice(0, 150)))

  app.get('/api/runs/:project/:id', (req, res) => guard(res, () => {
    const p = project(req.params.project)
    const dir = findRun(p, req.params.id)
    const played = liveFromDir(dir, live(dir))
    return {
      ...runInfo(p, dir, live(dir)),
      dir,
      summary: readIf(join(dir, 'SUMMARY.md')),
      checks: JSON.parse(readIf(join(dir, 'checks.json')) || '[]'),
      steps: existsSync(join(dir, 'steps')) ? readdirSync(join(dir, 'steps')).sort() : [],
      files: deliveredFiles(p, dir),
      chat: played?.chat ?? [],
      ...runEvidence(p, dir),
    }
  }))

  // Screenshots from the run (browser/) or nothing else. Images only, and only inside the run folder.
  app.get('/api/runs/:project/:id/raw', (req, res) => {
    try {
      const p = project(req.params.project)
      const dir = findRun(p, req.params.id)
      const rel = String(req.query.path ?? '')
      const type = IMAGE_TYPE[rel.toLowerCase().slice(rel.lastIndexOf('.'))]
      if (!type) throw new Error('Not an image')
      const file = inside(dir, rel)
      if (!file || !existsSync(file) || !statSync(file).isFile()) throw new Error('No such file')
      res.setHeader('Cache-Control', 'no-store')
      res.type(type).send(readFileSync(file))
    } catch (e) { res.status(400).json({ error: (e as Error).message }) }
  })

  app.get('/api/runs/:project/:id/file', (req, res) => guard(res, () => {
    const p = project(req.params.project)
    const dir = findRun(p, req.params.id)
    const path = String(req.query.path ?? '')
    const file = inside(dir, path)
    if (!file || !existsSync(file) || !statSync(file).isFile()) throw new Error('No such file')
    const content = readFileSync(file)
    const rel = /^deliverables[\\/](.+)$/.exec(path)?.[1]
    const target = rel ? targetPath(p, rel) : null
    return {
      content: content.subarray(0, MAX_VIEW).toString('utf8'),
      truncated: content.length > MAX_VIEW,
      // The project's present version, so the dashboard can show a diff
      current: target && existsSync(target) && statSync(target).isFile() ? readFileSync(target).subarray(0, MAX_VIEW).toString('utf8') : null,
    }
  }))

  // Copy chosen deliverables into the project folder; the replaced versions are kept in the run folder
  app.post('/api/runs/:project/:id/apply', (req, res) => guard(res, () => {
    const p = project(req.params.project)
    const dir = findRun(p, req.params.id)
    if (live(dir)) throw new Error('Wait for the run to finish')
    const paths = (req.body?.paths ?? []) as unknown[]
    if (!Array.isArray(paths) || !paths.length) throw new Error('Choose at least one file')
    return { ok: true, ...applyFiles(p, dir, paths.map(String)) }
  }))

  setTimeout(() => { queue.tick(); autopilot!.tick() }, 1000).unref()
  return { queue, autopilot, settings, audit }
}

interface RuleRow { id: string; description: string; trade?: string; enabled?: boolean; enforcer?: string }

/** Business rules every agent is told, and the time / retry limits per agent step. */
export function readRules(p: ControlProject) {
  const dir = join(p.path, '.ai-worker', 'rules')
  const biz = readJson<{ rules: RuleRow[] }>(join(dir, 'business.json'), { rules: [] }).rules
  const pipe = readJson<{ rules: Array<{ type: string; agent?: string; maxSeconds?: number; maxRetries?: number }> }>(join(dir, 'pipeline.json'), { rules: [] }).rules
  return {
    business: biz.map((r) => ({ id: r.id, description: r.description, trade: r.trade ?? null, enabled: r.enabled !== false })),
    timeoutSec: pipe.find((r) => r.type === 'timeout' && r.agent === '*')?.maxSeconds ?? 300,
    retries: pipe.find((r) => r.type === 'retry' && r.agent === '*')?.maxRetries ?? 3,
  }
}

export function writeRules(p: ControlProject, b: Record<string, any>) {
  const dir = join(p.path, '.ai-worker', 'rules')
  mkdirSync(dir, { recursive: true })
  if (Array.isArray(b.business)) {
    const seen = new Set<string>()
    const rules = (b.business as RuleRow[]).filter((r) => String(r?.description ?? '').trim()).slice(0, 100).map((r, i) => {
      let id = String(r.id || '').trim() || `rule-${Date.now().toString(36)}-${i}`
      while (seen.has(id)) id += '-2'
      seen.add(id)
      return { id, description: String(r.description).trim().slice(0, 1000), enforcer: 'reviewer', ...(r.trade ? { trade: String(r.trade) } : {}), ...(r.enabled === false ? { enabled: false } : {}) }
    })
    writeFileSync(join(dir, 'business.json'), JSON.stringify({ rules }, null, 2) + '\n')
  }
  if (b.timeoutSec !== undefined || b.retries !== undefined) {
    const f = join(dir, 'pipeline.json')
    const cur = readJson<{ rules: Array<Record<string, unknown>> }>(f, { rules: [] }).rules.filter((r) => !((r.type === 'timeout' || r.type === 'retry') && r.agent === '*'))
    const now = readRules(p)
    const t = b.timeoutSec !== undefined ? Math.min(7200, Math.max(30, Math.round(Number(b.timeoutSec)) || 300)) : now.timeoutSec
    const r = b.retries !== undefined ? Math.min(5, Math.max(1, Math.round(Number(b.retries)) || 1)) : now.retries
    cur.push({ id: 'time', type: 'timeout', agent: '*', maxSeconds: t }, { id: 'retry', type: 'retry', agent: '*', maxRetries: r })
    writeFileSync(f, JSON.stringify({ rules: cur }, null, 2) + '\n')
  }
  return readRules(p)
}

function readJson<T>(f: string, fallback: T): T {
  try { return JSON.parse(readFileSync(f, 'utf8')) as T } catch { return fallback }
}

/** The last runs of a project, newest first (for the PO's context). */
export function recentRuns(p: ControlProject, n: number) {
  return runDirs(p).map((d) => runInfo(p, d, false)).sort((a, b) => b.startedAt - a.startedAt).slice(0, n)
}

const IMAGE_TYPE: Record<string, string> = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp' }
const looksBinary = (buf: Buffer) => buf.subarray(0, 8000).includes(0)

/** Added and removed lines. Null when the file is binary or too large to diff here. */
function diffCounts(before: string | null, after: string): { added: number; removed: number } | null {
  if (after.includes('\0') || after.length > 180_000) return null
  if (before === null) return { added: after === '' ? 0 : after.replace(/\r/g, '').split('\n').length, removed: 0 }
  if (before.includes('\0') || before.length > 180_000) return null
  const al = before.replace(/\r/g, '').split('\n'), bl = after.replace(/\r/g, '').split('\n')
  let s = 0
  while (s < al.length && s < bl.length && al[s] === bl[s]) s++
  let e = 0
  while (e < al.length - s && e < bl.length - s && al[al.length - 1 - e] === bl[bl.length - 1 - e]) e++
  const x = al.slice(s, al.length - e), y = bl.slice(s, bl.length - e)
  if (x.length * y.length > 1_500_000) return null
  const w = y.length + 1
  const t = new Uint32Array((x.length + 1) * w)
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
    t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
  }
  const same = t[0]
  return { added: y.length - same, removed: x.length - same }
}

function imageNames(dir: string, prefix: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return []
  return readdirSync(dir).filter((n) => IMAGE_TYPE[n.toLowerCase().slice(n.lastIndexOf('.'))]).sort().slice(0, 16).map((n) => `${prefix}/${n}`)
}

/** Screenshots taken during the run, and the UI report folder the runner wrote into the project. */
function runEvidence(p: ControlProject, dir: string): { shots: string[]; uiReport: string | null; uiShots: string[] } {
  const shots = imageNames(join(dir, 'browser'), 'browser')
  let uiReport: string | null = null
  try {
    const line = readFileSync(join(dir, 'browser', 'report.txt'), 'utf8').split('\n').find((l) => l.startsWith('report: '))
    const rel = line?.slice('report: '.length).trim().replace(/\\/g, '/')
    if (rel && inside(p.path, rel)) uiReport = rel
  } catch { /* this run did not drive a browser */ }
  let uiShots: string[] = []
  if (uiReport) {
    const abs = inside(p.path, uiReport)
    if (abs && existsSync(abs)) uiShots = statSync(abs).isDirectory() ? imageNames(abs, uiReport) : IMAGE_TYPE[uiReport.toLowerCase().slice(uiReport.lastIndexOf('.'))] ? [uiReport] : []
  }
  return { shots, uiReport, uiShots }
}

/** Files a run delivered and how they compare with the project. Reports (*.md at the top) and tests/ are not deployed. */
export function deliveredFiles(p: ControlProject, dir: string) {
  const del = join(dir, 'deliverables')
  return walk(del).map((f) => {
    const target = targetPath(p, f)
    const mine = readFileSync(join(del, f))
    const state: 'locked' | 'new' | 'same' | 'changed' = !target ? 'locked' : !existsSync(target) ? 'new' : readFileSync(target).equals(mine) ? 'same' : 'changed'
    let added: number | undefined, removed: number | undefined
    if (!looksBinary(mine) && (state === 'new' || state === 'changed')) {
      const before = state === 'changed' && target ? readFileSync(target) : null
      const counts = !before || !looksBinary(before) ? diffCounts(before ? before.toString('utf8') : null, mine.toString('utf8')) : null
      if (counts) { added = counts.added; removed = counts.removed }
    }
    return { path: f, size: mine.length, state, deployable: state !== 'locked' && !/^[^/]+\.md$/i.test(f) && !f.startsWith('tests/'), ...(added !== undefined ? { added, removed } : {}) }
  })
}

/** Copy delivered files into the project; the replaced versions are kept under <run>/replaced/<time>/. */
export function applyFiles(p: ControlProject, dir: string, paths: string[]): { applied: string[]; backup: string | null } {
  const jobs = paths.map((f) => {
    const src = inside(join(dir, 'deliverables'), f)
    const dst = targetPath(p, f)
    if (!src || !existsSync(src) || !statSync(src).isFile() || !dst) throw new Error(`Cannot apply ${f}`)
    return { f, src, dst }
  })
  const backup = join(dir, 'replaced', new Date().toISOString().replace(/[:.]/g, '-'))
  for (const j of jobs) {
    if (existsSync(j.dst)) {
      mkdirSync(dirname(join(backup, j.f)), { recursive: true })
      copyFileSync(j.dst, join(backup, j.f))
    }
    mkdirSync(dirname(j.dst), { recursive: true })
    copyFileSync(j.src, j.dst)
  }
  return { applied: jobs.map((j) => j.f), backup: existsSync(backup) ? backup : null }
}

function outputRoots(p: ControlProject): string[] {
  return [join(p.path, '.ai-worker', 'output'), join(p.path, 'output')].filter((d) => existsSync(d))
}

function runDirs(p: ControlProject): string[] {
  return outputRoots(p).flatMap((root) => readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{12}-/.test(d.name)).map((d) => join(root, d.name)))
}

export function findRun(p: ControlProject, id: string): string {
  const dir = runDirs(p).find((d) => d.split(sep).pop() === id)
  if (!dir) throw new Error('No such run')
  return dir
}

function runInfo(p: ControlProject, dir: string, isLive: boolean) {
  const id = dir.split(sep).pop()!
  let meta: any = {}
  try { meta = JSON.parse(readIf(join(dir, 'run.json')) || '{}') } catch { /* half-written */ }
  // Runs from before run.json: the folder name starts with the UTC time
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)-(.*)$/.exec(id)!
  const status = isLive ? 'running' : meta.status === 'running' ? 'interrupted' : meta.status ?? 'done'
  return {
    project: p.name, id, status,
    startedAt: (meta.startedAt ?? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) as number,
    finishedAt: meta.finishedAt as number | undefined,
    trade: (meta.trade ?? m[6]) as string,
    task: (meta.task ?? '') as string,
    verdict: meta.verdict as string | undefined,
    agents: meta.agents ?? [],
  }
}

/** Absolute path of rel inside root, or null when it escapes (.., absolute, or through a link). */
function inside(root: string, rel: string): string | null {
  if (!rel || isAbsolute(rel) || /^[a-z]:/i.test(rel)) return null
  const within = (base: string, f: string) => {
    const r = relative(base, f)
    return r !== '' && r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r)
  }
  const abs = resolve(root, rel)
  if (!within(resolve(root), abs)) return null
  if (existsSync(abs) && !within(realpathSync(root), realpathSync(abs))) return null
  return abs
}

/** Where a deliverable goes in the project, or null for places the dashboard must not write. */
function targetPath(p: ControlProject, rel: string): string | null {
  const abs = inside(p.path, rel)
  if (!abs) return null
  const parts = relative(resolve(p.path), abs).toLowerCase().split(sep)
  if (parts.some((s) => s === '.git' || s === '.ai-worker' || s === 'node_modules' || s.startsWith('.env'))) return null
  return abs
}

function walk(root: string, rel = ''): string[] {
  if (!existsSync(join(root, rel))) return []
  return readdirSync(join(root, rel), { withFileTypes: true }).flatMap((d) => {
    const r = rel ? `${rel}/${d.name}` : d.name
    return d.isDirectory() ? walk(root, r) : d.isFile() ? [r] : []
  })
}

const readIf = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '')

export function isLoopback(addr?: string): boolean {
  return !!addr && (addr === '::1' || addr.startsWith('127.') || addr === '::ffff:127.0.0.1')
}

export function isLocalOrigin(origin: string): boolean {
  try {
    const h = new URL(origin).hostname
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]'
  } catch {
    return false
  }
}
