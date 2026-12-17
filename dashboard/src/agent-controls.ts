import type { AgentId, AgentStateEntry, PipelineState } from '../../packages/shared/src/types.js'

export type AgentAct = 'pause' | 'resume' | 'skip'

/** Pause / Resume / Skip for one agent while a run is live. Empty when that agent is finished. */
export function liveAgentActions(pipeline: PipelineState | null, id: AgentId, agent: AgentStateEntry): string {
  if (!pipeline || (pipeline.status !== 'running' && pipeline.status !== 'paused')) return ''
  if (agent.status === 'done' || agent.status === 'error' || agent.status === 'skipped') return ''
  const held = pipeline.heldAgent === id
  const resume = (pipeline.status === 'paused' && (held || (!pipeline.heldAgent && agent.status === 'running')))
    || (held && agent.status !== 'running')
  const act = resume ? 'resume' : 'pause'
  const label = resume ? 'Resume' : 'Pause'
  const pauseTitle = resume
    ? 'Continue this agent'
    : agent.status === 'running'
      ? 'Pause this agent'
      : 'Pause when this agent is about to start'
  return `<span class="agent-acts"><button type="button" class="agent-act" data-act="${act}" data-agent="${escapeAttr(id)}" title="${escapeAttr(pauseTitle)}">${label}</button><button type="button" class="agent-act" data-act="skip" data-agent="${escapeAttr(id)}" title="Stop this agent. The other agents continue.">Skip</button></span>`
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}
