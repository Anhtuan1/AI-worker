// The Live tab is rebuilt from memory and from the run folder, so a refresh still shows the team.
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { chatText } from '@ai-worker/pipeline-engine'
import type { AgentChatLine, AgentId, PipelineState, PresetName } from '@ai-worker/shared'

const LOGS = 20
const CHAT = 80
const STEP_NAME = /^(\d+)-(.+?)(?:-rev(\d+))?\.md$/

export interface LiveSnap {
  key: string
  project: string
  state: PipelineState
}

/** A copy small enough to keep and send again. The task stays, because the open Live view already shows it. */
export function slimLive(state: PipelineState): PipelineState {
  const agents = {} as PipelineState['agents']
  for (const [id, agent] of Object.entries(state.agents ?? {})) {
    agents[id as AgentId] = { ...agent, logs: (agent.logs ?? []).slice(-LOGS) }
  }
  const running = state.status === 'running' || state.status === 'paused'
  return {
    id: state.id,
    preset: state.preset || 'custom',
    ...(state.trade ? { trade: state.trade } : {}),
    task: state.task ?? '',
    status: state.status,
    ...(running && state.heldAgent ? { heldAgent: state.heldAgent } : {}),
    ...(state.outputDir ? { outputDir: state.outputDir } : {}),
    startedAt: state.startedAt,
    agents,
    chat: (state.chat ?? []).slice(-CHAT).map((line) => ({ ...line, text: String(line.text ?? '').slice(0, 1600) })),
    pendingQuestions: [],
  }
}

/** One snapshot per run, newest last, capped. */
export function rememberLive(list: LiveSnap[], snap: LiveSnap, cap = 8): LiveSnap[] {
  const next = list.filter((s) => s.key !== snap.key)
  next.push(snap)
  return next.slice(-cap)
}

/**
 * The Live view of one run folder. `live.json` is the conversation captured at the end.
 * Older runs have no such file: each step becomes one message. A folder the engine has
 * left is not shown as still running.
 */
export function liveFromDir(dir: string, running = false): PipelineState | null {
  let meta: Record<string, unknown> = {}
  try { meta = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')) as Record<string, unknown> } catch { return null }
  const saved = readSaved(dir)
  const agents = saved?.agents && Object.keys(saved.agents).length ? cloneAgents(saved.agents) : agentsFromMeta(meta)
  const startedAt = typeof meta.startedAt === 'number' ? meta.startedAt : saved?.startedAt ?? 0
  const chat = saved?.chat?.length ? saved.chat.slice(-CHAT) : chatFromSteps(dir, agents, startedAt)
  if (!Object.keys(agents).length) return null
  const metaStatus = typeof meta.status === 'string' ? meta.status : ''
  let status: PipelineState['status']
  if (running) status = saved?.status === 'paused' ? 'paused' : 'running'
  else if (metaStatus === 'done') status = 'done'
  else status = 'error'
  if (!running) {
    for (const agent of Object.values(agents)) {
      if (agent.status === 'running' || agent.status === 'waiting') agent.status = status === 'error' ? 'error' : 'done'
    }
  }
  const trade = typeof meta.trade === 'string' ? meta.trade : saved?.trade
  const id = (typeof meta.id === 'string' && meta.id) || saved?.id || dir.split(/[\\/]/).pop() || 'run'
  return {
    id,
    preset: (saved?.preset as PresetName) || 'custom',
    ...(trade ? { trade } : {}),
    // The request already lives in run.json. Do not keep a second copy from live.json.
    task: typeof meta.task === 'string' ? meta.task : '',
    status,
    ...(running && saved?.heldAgent ? { heldAgent: saved.heldAgent } : {}),
    outputDir: dir,
    startedAt,
    agents,
    chat,
    pendingQuestions: [],
  }
}

function readSaved(dir: string): PipelineState | null {
  try {
    const v = JSON.parse(readFileSync(join(dir, 'live.json'), 'utf8')) as PipelineState
    if (!v || typeof v !== 'object' || !v.agents) return null
    return v
  } catch { return null }
}

function cloneAgents(src: PipelineState['agents']): PipelineState['agents'] {
  const agents = {} as PipelineState['agents']
  for (const [id, agent] of Object.entries(src)) {
    agents[id as AgentId] = { ...agent, agentId: agent.agentId || id, logs: (agent.logs ?? []).slice(-LOGS) }
  }
  return agents
}

function agentsFromMeta(meta: Record<string, unknown>): PipelineState['agents'] {
  const agents = {} as PipelineState['agents']
  const list = Array.isArray(meta.agents) ? meta.agents : []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const a = raw as { id?: string; name?: string; emoji?: string; model?: string }
    if (!a.id) continue
    agents[a.id] = {
      agentId: a.id, status: 'idle', tokensUsed: 0, logs: [],
      ...(a.name ? { name: a.name } : {}),
      ...(a.emoji ? { emoji: a.emoji } : {}),
      ...(a.model ? { model: a.model } : {}),
    }
  }
  return agents
}

function chatFromSteps(dir: string, agents: PipelineState['agents'], startedAt: number): AgentChatLine[] {
  const folder = join(dir, 'steps')
  if (!existsSync(folder)) return []
  const lines: AgentChatLine[] = []
  readdirSync(folder).filter((name) => STEP_NAME.test(name)).sort().forEach((name, i) => {
    const m = STEP_NAME.exec(name)!
    const agentId = m[2]
    let output = ''
    try { output = readFileSync(join(folder, name), 'utf8').slice(0, 200_000) } catch { return }
    const text = chatText(output)
    if (!text) return
    const skipped = output.startsWith('Skipped')
    if (!agents[agentId]) {
      agents[agentId] = { agentId, status: skipped ? 'skipped' : 'done', tokensUsed: 0, logs: [], name: agentId }
    } else if (agents[agentId].status === 'idle') {
      agents[agentId].status = skipped ? 'skipped' : 'done'
    }
    const agent = agents[agentId]
    agent.logs = [...agent.logs, text.split('\n')[0].slice(0, 120)].slice(-LOGS)
    lines.push({
      agentId,
      name: agent.name || agentId,
      emoji: agent.emoji,
      text,
      revision: m[3] ? Number(m[3]) : 0,
      at: startedAt + (i + 1) * 1000,
    })
  })
  return lines.slice(-CHAT)
}
