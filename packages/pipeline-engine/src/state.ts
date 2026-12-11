import { EventEmitter } from 'events'
import type { AgentId, AgentStatus, PipelineState, PresetName } from '@ai-worker/shared'
import { randomUUID } from 'crypto'

export class PipelineStateManager extends EventEmitter {
  private state: PipelineState

  constructor(preset: PresetName, task: string, agentIds: AgentId[]) {
    super()
    this.state = {
      id: randomUUID(),
      preset,
      task,
      status: 'running',
      startedAt: Date.now(),
      agents: Object.fromEntries(
        agentIds.map((id) => [id, { agentId: id, status: 'idle' as AgentStatus, tokensUsed: 0, logs: [] }])
      ) as unknown as PipelineState['agents'],
      pendingQuestions: [],
    }
  }

  get(): PipelineState {
    return this.state
  }

  setAgentStatus(agentId: AgentId, status: AgentStatus): void {
    this.state.agents[agentId].status = status
    this.emit('agentStatus', { agentId, status })
  }

  appendLog(agentId: AgentId, line: string): void {
    this.state.agents[agentId].logs.push(line)
    this.emit('log', { agentId, line })
  }

  setPipelineStatus(status: PipelineState['status']): void {
    this.state.status = status
    this.emit('pipelineStatus', { status })
  }
}
