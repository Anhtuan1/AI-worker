import type { AgentConfig } from '@ai-worker/shared'

/** A deep request becomes at most this many small tasks. */
export const MAX_ROUTE_TASKS = 8
/** A request may add at most this many agents, each copied from one that already exists. */
export const MAX_NEW_AGENTS = 3

export interface RouteCreate {
  name: string
  role: string
  /** Id of an existing agent. The new agent copies that agent's hands. */
  basedOn: string
}

export interface RouteTask {
  title: string
  brief: string
  agentId: string
  create?: RouteCreate
}

export interface RoutePlan {
  tasks: RouteTask[]
}

export interface RouteSpawnSpec {
  id: string
  name: string
  role: string
  basedOn: string
}

const ROUTER_INSTRUCTIONS = [
  'You assign work. You do not do the work.',
  'Reply with JSON only. A deep request becomes small tasks, one agent each.',
  'Use an existing agent id when one fits. If none fits, create an agent by copying one existing agent (basedOn). A copy gets the same hands and no extra permissions.',
  'When the work can be wrong, include an agent who checks the work.',
].join('\n')

/** Config for the one-shot assigner. It is not given shell or browser hands. */
export function routerConfig(base: AgentConfig, reservedIds: string[] = []): AgentConfig {
  const id = reservedIds.includes('router') ? slugId('router', new Set(reservedIds)) : 'router'
  return {
    ...base,
    id,
    name: 'Router',
    emoji: '⤷',
    role: 'Split one request into small tasks and assign each task to an agent.',
    hands: [],
    tools: [],
    receivesChecks: false,
    shellAllow: undefined,
    from: undefined,
    sendBackTo: undefined,
    maxRetries: 1,
    instructions: ROUTER_INSTRUCTIONS,
  }
}

/** Copy of a teammate for a role the team did not have. Hands stay inside the base agent's hands. */
export function cloneConfig(base: AgentConfig, spec: { id: string; name: string; role: string }): AgentConfig {
  return clampConfig(base, {
    ...base,
    id: spec.id,
    name: spec.name,
    role: spec.role,
    receivesChecks: false,
    sendBackTo: undefined,
    from: undefined,
    instructions: [
      base.instructions ?? '',
      `# Role for this request\n${spec.role}`,
      `You were added for this request. You have the same hands as ${base.name}. Do only the task in the brief.`,
    ].filter(Boolean).join('\n\n'),
  })
}

/**
 * A new agent may not gain hands, tools, or shell patterns the base agent does not have.
 * With no shellAllow on the base, only patterns already on the pack list are kept.
 */
export function clampConfig(base: AgentConfig, next: AgentConfig, packAllow: string[] = []): AgentConfig {
  const hands = (next.hands ?? []).filter((h) => (base.hands ?? []).includes(h))
  const tools = (next.tools ?? []).filter((t) => (base.tools ?? []).includes(t))
  let shellAllow: string[] | undefined
  if (base.shellAllow?.length) {
    const requested = next.shellAllow?.length ? next.shellAllow : base.shellAllow
    const kept = requested.filter((p) => base.shellAllow!.includes(p))
    shellAllow = kept.length ? kept : [...base.shellAllow]
  } else if (next.shellAllow?.length && packAllow.length) {
    const kept = next.shellAllow.filter((p) => packAllow.includes(p))
    shellAllow = kept.length ? kept : undefined
  }
  return {
    ...next,
    hands,
    tools,
    shellAllow,
    receivesChecks: false,
    sendBackTo: undefined,
    from: undefined,
  }
}

export function routerPrompt(task: string, team: { id: string; name: string; role: string; receivesChecks?: boolean }[], layout?: string): string {
  const lines = team.map((a) => `- ${a.id}: ${a.name} — ${a.role || 'no role'}${a.receivesChecks ? ' (checks the work)' : ''}`)
  return [
    'Assign this request. Do not do the work yourself.',
    'Choose who should work. A deep request becomes several small tasks. Each small task goes to one agent.',
    'Use an existing agent id when one fits. If none fits, create up to 3 agents. A created agent copies one existing agent (basedOn) and gets the same hands, no extra permissions.',
    'When the work can be wrong, include an agent who checks the work.',
    'When later work depends on where the code or the screen lives, the first task is the agent who reads the project and writes a work order. A checker does not go first.',
    'Each later brief names the previous task it continues. Stay on that feature and that app.',
    `At most ${MAX_ROUTE_TASKS} tasks.`,
    'Reply with JSON only, no prose:',
    '{"tasks":[{"title":"...","brief":"...","agentId":"existing-id"},{"title":"...","brief":"...","create":{"name":"...","role":"...","basedOn":"existing-id"}}]}',
    'Each brief must be specific enough to do that piece without guessing. Name the files, the behavior, and what done looks like.',
    '',
    '# Team',
    ...lines,
    ...(layout ? ['', '# Project', layout] : []),
    '',
    '# Request',
    task,
  ].join('\n')
}

interface ChainMember {
  id: string
  name: string
  receivesChecks?: boolean
  sendBackTo?: string
  hands?: string[]
}

/**
 * Make a plan a chain. A checker does not run before someone who can read the project.
 * A checker's fixer is placed before that checker. Each later brief says which task it continues.
 */
export function chainPlan(plan: RoutePlan, team: ChainMember[], request: string): RoutePlan {
  const tasks = plan.tasks.map((t) => ({ ...t }))
  const member = (id: string) => team.find((a) => a.id === id)
  const isChecker = (t: RouteTask) => !t.create && !!member(t.agentId)?.receivesChecks
  const canRead = (a: ChainMember) => !a.receivesChecks && (a.hands ?? []).some((h) => h === 'repo' || h === 'shell')
  // Hands name who can open the repo. A team with no hands keeps the first non-checker.
  const reader = team.find(canRead) ?? team.find((a) => !a.receivesChecks)
  const firstChecker = tasks.findIndex(isChecker)
  const firstReader = tasks.findIndex((t) => !isChecker(t))
  if (reader && firstChecker !== -1 && (firstReader === -1 || firstReader > firstChecker)) {
    const existing = tasks.findIndex((t) => t.agentId === reader.id)
    if (existing === -1) {
      if (tasks.length >= MAX_ROUTE_TASKS) tasks.pop()
      tasks.unshift({
        title: 'Understand the project',
        brief: [
          'Read the project before anyone else works. Do not implement the change and do not run a browser scenario.',
          'Use peek on one top-level folder at a time. Name each app this request involves: what it is, the folder it lives in, and the URL or port if one is given.',
          'Write a work order for the next agent: the exact files or screens, the behavior to check or change, and what done looks like.',
          '',
          `Request: ${request.trim().slice(0, 2000)}`,
        ].join('\n'),
        agentId: reader.id,
      })
    } else {
      const [row] = tasks.splice(existing, 1)
      tasks.unshift(row)
    }
  }
  for (let i = 0; i < tasks.length; i++) {
    const checker = tasks[i]
    if (!isChecker(checker)) continue
    const fixerId = member(checker.agentId)?.sendBackTo
    const fixer = fixerId ? member(fixerId) : undefined
    if (!fixerId || !fixer || fixer.receivesChecks) continue
    if (tasks.slice(0, i).some((t) => t.agentId === fixerId)) continue
    const later = tasks.findIndex((t, j) => j > i && t.agentId === fixerId)
    let at = i
    let row: RouteTask
    if (later === -1) {
      if (tasks.length >= MAX_ROUTE_TASKS) {
        const drop = tasks.length - 1 === i ? i - 1 : tasks.length - 1
        if (drop < 0) continue
        tasks.splice(drop, 1)
        if (drop < i) at = i - 1
      }
      if (tasks.length >= MAX_ROUTE_TASKS) continue
      row = {
        title: 'Make the change',
        brief: [
          'Do the work this check will judge. Leave the verdict to the checker.',
          '',
          `Request: ${request.trim().slice(0, 2000)}`,
        ].join('\n'),
        agentId: fixerId,
      }
    } else {
      row = tasks.splice(later, 1)[0]
    }
    tasks.splice(at, 0, row)
    i++
  }
  for (let i = 1; i < tasks.length; i++) {
    if (tasks[i].brief.includes('Continue from the previous task')) continue
    const prev = tasks[i - 1]
    const who = team.find((a) => a.id === prev.agentId)?.name ?? prev.create?.name ?? prev.agentId
    tasks[i] = {
      ...tasks[i],
      brief: `${tasks[i].brief}\n\nContinue from the previous task "${prev.title}" (${who}). Use what that agent found. Stay on the same feature and the same app. Do not start over and do not switch to a different feature.`,
    }
  }
  return { tasks }
}

/** Ask the router to rewrite a failed brief. The engine falls back to clarifyRequirement if this is unusable. */
export function clarifyPrompt(brief: string, failure: string): string {
  return [
    'A check rejected the work. Rewrite the requirement so the next fix is specific.',
    'Reply with JSON only: {"brief":"..."}',
    'Name the exact miss from the failure and the exact result that would pass. Do not do the work.',
    '',
    `Current requirement:\n${brief}`,
    '',
    `Failure:\n${failure.slice(0, 4000)}`,
  ].join('\n')
}

/** The usual pipeline, each agent still doing the whole request. Used when the router reply is not a plan. */
export function fallbackPlan(task: string, team: { id: string; name: string }[]): RoutePlan {
  return { tasks: team.map((a) => ({ title: a.name, brief: task, agentId: a.id })) }
}

export function parseRoutePlan(text: string, team: { id: string; name: string }[], reservedIds: string[] = []): RoutePlan | null {
  const value = extractJson(text)
  const rawTasks = value && typeof value === 'object' ? (value as { tasks?: unknown }).tasks : undefined
  if (!Array.isArray(rawTasks)) return null
  const used = new Set([...team.map((a) => a.id), ...reservedIds])
  const tasks: RouteTask[] = []
  let created = 0
  for (const item of rawTasks) {
    if (tasks.length >= MAX_ROUTE_TASKS) break
    if (!item || typeof item !== 'object') continue
    const row = item as { title?: unknown; brief?: unknown; agentId?: unknown; agent?: unknown; create?: unknown }
    const brief = typeof row.brief === 'string' ? row.brief.trim().slice(0, 4000) : ''
    if (!brief) continue
    const title = (typeof row.title === 'string' && row.title.trim() ? row.title.trim() : brief).slice(0, 120)
    const named = typeof row.agentId === 'string' ? row.agentId : typeof row.agent === 'string' ? row.agent : ''
    const existing = named ? resolveAgent(named, team) : undefined
    if (existing) {
      tasks.push({ title, brief, agentId: existing })
      continue
    }
    if (created >= MAX_NEW_AGENTS) continue
    const made = row.create
    if (!made || typeof made !== 'object') continue
    const c = made as { name?: unknown; role?: unknown; basedOn?: unknown }
    const basedOn = typeof c.basedOn === 'string' ? resolveAgent(c.basedOn, team) : undefined
    const name = typeof c.name === 'string' ? c.name.trim().slice(0, 60) : ''
    const role = (typeof c.role === 'string' && c.role.trim() ? c.role.trim() : brief).slice(0, 400)
    if (!basedOn || !name || !role) continue
    const id = slugId(name, used)
    created++
    tasks.push({ title, brief, agentId: id, create: { name, role, basedOn } })
  }
  return tasks.length ? { tasks } : null
}

export function parseClarifiedBrief(text: string): string | null {
  const value = extractJson(text)
  if (!value || typeof value !== 'object') return null
  const brief = (value as { brief?: unknown }).brief
  if (typeof brief !== 'string') return null
  const trimmed = brief.trim()
  if (!trimmed || trimmed.length > 4000) return null
  return trimmed
}

/** Deterministic clearer requirement. Used when the router does not return a usable brief. */
export function clarifyRequirement(brief: string, failure: string): string {
  const lines = failure.split('\n').map((s) => s.trim()).filter(Boolean)
  const picked = lines.filter((l) =>
    /VERDICT:\s*REJECT/i.test(l) ||
    /\bFAIL\b/.test(l) ||
    /^[-*]\s+\S/.test(l) ||
    /\b(does not|missing|error|failed|wrong|cannot|can't)\b/i.test(l)
  )
  const excerpt = (picked.length ? picked : lines).slice(0, 12).join('\n').slice(0, 2000)
  return [
    'The previous attempt failed a check. Meet this requirement exactly.',
    '',
    `Original requirement: ${brief.trim()}`,
    '',
    'What failed:',
    excerpt || '(no detail was given)',
    '',
    'Fix only what failed. Deliver the corrected work in full. Say what you changed and why it now meets the requirement.',
  ].join('\n')
}

function resolveAgent(raw: string, team: { id: string; name: string }[]): string | undefined {
  const t = raw.trim()
  if (team.some((a) => a.id === t)) return t
  const lower = t.toLowerCase()
  const byName = team.filter((a) => a.name.toLowerCase() === lower)
  return byName.length === 1 ? byName[0].id : undefined
}

export function slugId(name: string, used: Set<string>): string {
  let base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  if (!base) base = 'specialist'
  let id = base
  let n = 2
  while (used.has(id)) id = `${base.slice(0, 36)}-${n++}`
  used.add(id)
  return id
}

function extractJson(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const raw = fence ? fence[1] : text
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try { return JSON.parse(raw.slice(start, end + 1)) } catch { return null }
}
