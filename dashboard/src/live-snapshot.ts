// Last Live view kept in the tab, so a refresh paints the team before the socket answers.
import type { PipelineState } from '../../packages/shared/src/types.js'

const LOGS = 20
const CHAT = 80

export interface SavedLive {
  key: string
  project: string
  state: PipelineState
}

export function slimLive(state: PipelineState): PipelineState {
  const agents = {} as PipelineState['agents']
  for (const [id, agent] of Object.entries(state.agents ?? {})) {
    agents[id] = { ...agent, logs: (agent.logs ?? []).slice(-LOGS) }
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

export function readLive(raw: string): SavedLive | null {
  try {
    const v = JSON.parse(raw) as Partial<SavedLive>
    if (!v || typeof v.key !== 'string' || typeof v.project !== 'string') return null
    const s = v.state
    if (!s || typeof s.id !== 'string' || !s.agents || typeof s.agents !== 'object') return null
    if (!Object.keys(s.agents).length) return null
    if (s.status !== 'running' && s.status !== 'paused' && s.status !== 'done' && s.status !== 'error') return null
    return { key: v.key, project: v.project, state: s }
  } catch {
    return null
  }
}

/**
 * A refreshed page must not offer Pause for an engine that has already exited.
 * `known` is false until the queue list has loaded.
 */
export function settledStatus(
  status: PipelineState['status'],
  queueStatus: string | undefined,
  known: boolean,
): PipelineState['status'] {
  if (status !== 'running' && status !== 'paused') return status
  if (!known) return status
  if (queueStatus === 'running') return status
  if (queueStatus === 'failed' || queueStatus === 'cancelled') return 'error'
  return 'done'
}
