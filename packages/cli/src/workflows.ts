// Workflows = trade packs. Built-in ones are templates; editing one for a project makes the project's own
// copy in <project>/.ai-worker/trades/<id>/ (same id replaces the built-in for that project only).
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { listTradePacks, validateTradePack, agentInstructions } from '@ai-worker/agent-runtime'
import type { TradeAgentSpec, TradePack } from '@ai-worker/shared'
import { projectTradesDir } from './company.js'

export interface WorkflowView {
  id: string; name: string; description: string; status: string; source: 'built-in' | 'project'
  /** A project copy that replaces a built-in pack with the same id */
  overridesBuiltIn: boolean
  agents: Array<TradeAgentSpec & { instructions: string }>
  pipeline: string[]; maxRevisions: number; starterTasks: string[]; shellAllow: string[]
  deliverable: string; humanGates: string[]; businessRules: Array<{ id: string; description: string }>
}

export interface WorkflowPatch {
  name?: string; description?: string
  agents?: Array<Partial<TradeAgentSpec> & { id: string; instructions?: string }>
  pipeline?: string[]; maxRevisions?: number; starterTasks?: string[]; shellAllow?: string[]
}

const isProjectPack = (configDir: string, p: TradePack) =>
  !!p.dir && resolve(p.dir).toLowerCase().startsWith(resolve(projectTradesDir(configDir)).toLowerCase())

export function listWorkflows(configDir: string): WorkflowView[] {
  const builtIn = new Set(listTradePacks().map((p) => p.id))
  return listTradePacks([projectTradesDir(configDir)]).map((p) => view(configDir, p, builtIn))
}

function view(configDir: string, p: TradePack, builtIn: Set<string>): WorkflowView {
  const own = isProjectPack(configDir, p)
  return {
    id: p.id, name: p.name, description: p.description, status: p.status,
    source: own ? 'project' : 'built-in', overridesBuiltIn: own && builtIn.has(p.id),
    agents: p.agents.map((a) => ({ ...a, instructions: agentInstructions(p, a.id) })),
    pipeline: p.pipeline, maxRevisions: p.maxRevisions ?? 1, starterTasks: p.starterTasks ?? [],
    shellAllow: p.shell?.allow ?? [], deliverable: p.deliverable, humanGates: p.humanGates, businessRules: p.businessRules,
  }
}

function find(configDir: string, id: string): TradePack {
  const p = listTradePacks([projectTradesDir(configDir)]).find((x) => x.id === id)
  if (!p) throw new Error(`No such workflow "${id}"`)
  return p
}

/** The project's own editable copy of a pack (made on first edit). */
function ownCopy(configDir: string, id: string, newId = id): string {
  const p = find(configDir, id)
  const dest = join(projectTradesDir(configDir), newId)
  if (isProjectPack(configDir, p) && newId === id) return p.dir!
  if (existsSync(dest)) throw new Error(`There is already a workflow "${newId}" in the project`)
  mkdirSync(projectTradesDir(configDir), { recursive: true })
  cpSync(p.dir!, dest, { recursive: true })
  return dest
}

const SLUG = /^[a-z][a-z0-9-]{1,40}$/
export const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'a$1').slice(0, 40)

export function createWorkflow(configDir: string, from: string, name: string, id?: string): WorkflowView {
  const newId = id?.trim() || slug(name)
  if (!SLUG.test(newId)) throw new Error('Workflow id: lowercase letters, digits, dashes, starting with a letter')
  if (listTradePacks([projectTradesDir(configDir)]).some((p) => p.id === newId)) throw new Error(`There is already a workflow "${newId}"`)
  const dir = ownCopy(configDir, from, newId)
  const raw = JSON.parse(readFileSync(join(dir, 'trade.json'), 'utf8')) as TradePack
  raw.id = newId
  raw.name = raw.name_vi = name.trim() || newId
  write(dir, raw)
  return listWorkflows(configDir).find((w) => w.id === newId)!
}

export function saveWorkflow(configDir: string, id: string, patch: WorkflowPatch): WorkflowView {
  const dir = ownCopy(configDir, id)
  const raw = JSON.parse(readFileSync(join(dir, 'trade.json'), 'utf8')) as TradePack
  if (patch.name !== undefined) raw.name = raw.name_vi = patch.name.trim() || raw.name
  if (patch.description !== undefined) raw.description = raw.description_vi = patch.description.trim() || raw.description
  if (patch.maxRevisions !== undefined) raw.maxRevisions = Math.min(99, Math.max(0, Math.round(Number(patch.maxRevisions)) || 0))
  if (patch.starterTasks) raw.starterTasks = patch.starterTasks.map((s) => s.trim()).filter(Boolean).slice(0, 20)
  if (patch.shellAllow) {
    const allow = patch.shellAllow.map((s) => s.trim()).filter(Boolean)
    if (allow.length) raw.shell = { cwd: '.', timeoutSec: 300, maxTurns: 6, ...raw.shell, allow }
    else delete raw.shell
  }
  if (patch.agents) {
    const instructions: Record<string, string> = {}
    raw.agents = patch.agents.map((a) => {
      const old = raw.agents.find((x) => x.id === a.id)
      if (a.instructions !== undefined) instructions[a.id] = a.instructions
      return {
        id: a.id, name: (a.name ?? old?.name ?? a.id).slice(0, 60), emoji: (a.emoji ?? old?.emoji ?? '🤖').slice(0, 8),
        role: (a.role ?? old?.role ?? '').slice(0, 300), tier: a.tier ?? old?.tier ?? 'reasoning',
        tools: a.tools ?? old?.tools ?? [], hands: a.hands ?? old?.hands ?? ['text'], color: a.color ?? old?.color ?? pickColor(a.id),
        ...((a.receivesChecks ?? old?.receivesChecks) ? { receivesChecks: true } : {}),
        ...(old?.shellAllow ? { shellAllow: old.shellAllow } : {}),
        ...(old?.maxRetries ? { maxRetries: old.maxRetries } : {}),
        ...flowOf(a, old),
      }
    })
    mkdirSync(join(dir, 'agents'), { recursive: true })
    for (const [aid, text] of Object.entries(instructions)) writeFileSync(join(dir, 'agents', `${aid}.md`), text.trim().slice(0, 40_000) + '\n')
  }
  if (patch.pipeline) raw.pipeline = patch.pipeline
  // Agents no longer in the pipeline are dropped from the pack, and so are connections to them
  // (a connection only points to an agent that runs earlier)
  raw.agents = raw.agents.filter((a) => raw.pipeline.includes(a.id))
  for (const a of raw.agents) {
    const before = raw.pipeline.slice(0, raw.pipeline.indexOf(a.id))
    if (a.from) { a.from = a.from.filter((f) => before.includes(f)); if (!a.from.length) delete a.from }
    if (a.sendBackTo && (!before.includes(a.sendBackTo) || !a.receivesChecks)) delete a.sendBackTo
  }
  write(dir, raw)
  return listWorkflows(configDir).find((w) => w.id === id)!
}

/** Remove the project's copy (kept in .ai-worker/trash). A built-in pack with the same id comes back. */
export function removeWorkflow(configDir: string, id: string): void {
  const p = find(configDir, id)
  if (!isProjectPack(configDir, p)) throw new Error('Built-in workflows cannot be deleted; only the project\'s own copy can')
  mkdirSync(join(configDir, 'trash'), { recursive: true })
  renameSync(p.dir!, join(configDir, 'trash', `${id}-${Date.now()}`))
}

function write(dir: string, raw: TradePack): void {
  const { dir: _d, ...clean } = raw as TradePack & { dir?: string }
  const errs = validateTradePack(clean)
  if (errs.length) throw new Error(errs.join('; '))
  writeFileSync(join(dir, 'trade.json'), JSON.stringify(clean, null, 2) + '\n')
}

/** Connections of a saved agent: the patch's when given (empty = default), else the old ones. */
function flowOf(a: Partial<TradeAgentSpec>, old?: TradeAgentSpec): Pick<TradeAgentSpec, 'from' | 'sendBackTo'> {
  const from = a.from !== undefined ? a.from : old?.from
  const back = a.sendBackTo !== undefined ? a.sendBackTo : old?.sendBackTo
  return { ...(from?.length ? { from: [...new Set(from.map(String))] } : {}), ...(back ? { sendBackTo: String(back) } : {}) }
}

const COLORS = ['#00ff88', '#00ccff', '#0088ff', '#ff9500', '#c084fc', '#f472b6', '#facc15', '#34d399']
const pickColor = (id: string) => COLORS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length]

export interface NewAgent {
  name: string; emoji?: string; role: string; tier?: 'reasoning' | 'fast'; reviewer?: boolean; shell?: boolean
  instructions?: string
  /** Connections: runs right after this agent (null = first; undefined = before the first reviewer, or last for a reviewer) */
  after?: string | null
  from?: string[]; sendBackTo?: string | null
}

/** Add an agent (from a template, a draft or the form) to a workflow, placed and connected. Returns its id. */
export function addAgentToWorkflow(configDir: string, trade: string, a: NewAgent): { id: string; workflow: WorkflowView } {
  const w = listWorkflows(configDir).find((x) => x.id === trade)
  if (!w) throw new Error(`No such workflow "${trade}"`)
  const base = slug(a.name).slice(0, 30) || 'agent'
  let id = /^[a-z]/.test(base) ? base : `a-${base}`
  for (let n = 2; w.agents.some((x) => x.id === id); n++) id = `${base}-${n}`
  const pipeline = [...w.pipeline]
  let at: number
  if (a.after === null) at = 0
  else if (a.after && pipeline.includes(a.after)) at = pipeline.indexOf(a.after) + 1
  else if (a.reviewer) at = pipeline.length
  else { const r = pipeline.findIndex((x) => w.agents.find((y) => y.id === x)?.receivesChecks); at = r < 0 ? pipeline.length : r }
  // Reviewers that fall back to "the nearest producer" keep the one they had: adding an agent must not
  // silently change who fixes their rejections
  const isRev = (x: string) => !!w.agents.find((y) => y.id === x)?.receivesChecks
  const pinned = new Map<string, string>()
  if (!a.reviewer) {
    w.pipeline.forEach((x, i) => {
      const r = w.agents.find((y) => y.id === x)!
      if (!r.receivesChecks || r.sendBackTo || i < at) return
      const was = [...w.pipeline.slice(0, i)].reverse().find((y) => !isRev(y))
      if (was) pinned.set(x, was)
    })
  }
  pipeline.splice(at, 0, id)
  // In a team that reads the project through peek.mjs, every agent needs that to do its work
  const shell = w.shellAllow.length > 0 && (!!a.shell || w.shellAllow.some((x) => x.includes('peek')))
  const agents = [
    ...w.agents.map(({ instructions: _i, ...x }) => (pinned.has(x.id) ? { ...x, sendBackTo: pinned.get(x.id) } : x)),
    {
      id, name: a.name, emoji: a.emoji || '🤖', role: a.role, tier: a.tier === 'fast' ? 'fast' as const : 'reasoning' as const,
      tools: [], hands: shell ? ['text', 'shell'] : ['text'], receivesChecks: !!a.reviewer,
      instructions: a.instructions?.trim() || `# ${a.name}\n\n${a.role}`,
      ...(a.from?.length ? { from: a.from } : {}), ...(a.reviewer && a.sendBackTo ? { sendBackTo: a.sendBackTo } : {}),
    },
  ]
  // saveWorkflow drops connections that do not point to an earlier agent
  return { id, workflow: saveWorkflow(configDir, trade, { agents, pipeline }) }
}
