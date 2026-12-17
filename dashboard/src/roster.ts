import type { PipelineState } from '../../packages/shared/src/types.js'

/** Fold agents the router added into the live pipeline. Keeps logs and status already on screen. */
export function mergeRoster(prev: PipelineState, next: PipelineState): void {
  const merged = {} as PipelineState['agents']
  for (const [id, agent] of Object.entries(next.agents)) {
    const had = prev.agents[id]
    if (!had) {
      merged[id] = { ...agent, logs: [...(agent.logs ?? [])] }
      continue
    }
    merged[id] = {
      ...had,
      name: agent.name ?? had.name,
      emoji: agent.emoji ?? had.emoji,
      color: agent.color ?? had.color,
      model: agent.model ?? had.model,
    }
  }
  prev.agents = merged
}
