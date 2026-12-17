import { EventEmitter } from 'events'
import type { AgentChatLine, AgentId, AgentStatus, PipelineState, PresetName } from '@ai-worker/shared'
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
      chat: [],
      pendingQuestions: [],
    }
  }

  get(): PipelineState {
    return this.state
  }

  setAgentStatus(agentId: AgentId, status: AgentStatus): void {
    const agent = this.state.agents[agentId]
    if (!agent) return
    agent.status = status
    this.emit('agentStatus', { agentId, status })
  }

  appendLog(agentId: AgentId, line: string): void {
    const agent = this.state.agents[agentId]
    if (!agent) return
    agent.logs.push(line)
    this.emit('log', { agentId, line })
  }

  setPipelineStatus(status: PipelineState['status']): void {
    this.state.status = status
    this.emit('pipelineStatus', { status })
  }

  addChat(line: AgentChatLine): void {
    this.state.chat = this.state.chat ?? []
    this.state.chat.push(line)
  }

  setHeld(agentId: AgentId | undefined): void {
    this.state.heldAgent = agentId
  }

  /** An agent the router added after the run had already started. */
  addAgent(agentId: AgentId, display?: Pick<PipelineState['agents'][AgentId], 'name' | 'emoji' | 'color' | 'model'>): void {
    const existing = this.state.agents[agentId]
    if (existing) {
      if (display) Object.assign(existing, display)
      return
    }
    this.state.agents[agentId] = {
      agentId,
      status: 'idle',
      tokensUsed: 0,
      logs: [],
      ...display,
    }
  }

  /** Canvas order follows the routed work, then anyone left over. */
  orderAgents(ids: AgentId[]): void {
    const next = {} as PipelineState['agents']
    for (const id of ids) {
      if (this.state.agents[id] && !next[id]) next[id] = this.state.agents[id]
    }
    for (const [id, agent] of Object.entries(this.state.agents)) {
      if (!next[id]) next[id] = agent
    }
    this.state.agents = next
  }
}
