// dashboard/src/state.ts
import type { PipelineState, AgentId, PendingQuestion, TeamNotification, IntegrationStatus, ApprovalRequest } from '../../packages/shared/src/types.js'
import type { RunInfo } from './api.js'

type Listener = () => void

export class DashboardState {
  runs: RunInfo[] = []
  pipeline: PipelineState | null = null
  selectedAgent: AgentId | null = null
  pendingQuestions: PendingQuestion[] = []
  notifications: TeamNotification[] = []
  integrations: IntegrationStatus[] = []
  approvals: ApprovalRequest[] = []
  private listeners = new Set<Listener>()

  update(patch: Partial<DashboardState>): void {
    Object.assign(this, patch)
    this.notify()
  }

  setAgentStatus(agentId: AgentId, status: string): void {
    if (!this.pipeline) return
    this.pipeline.agents[agentId].status = status as any
    this.notify()
  }

  appendLog(agentId: AgentId, line: string): void {
    if (!this.pipeline) return
    this.pipeline.agents[agentId].logs.push(line)
    this.notify()
  }

  addQuestion(q: PendingQuestion): void {
    this.pendingQuestions = [...this.pendingQuestions, q]
    this.notify()
  }

  removeQuestion(id: string): void {
    this.pendingQuestions = this.pendingQuestions.filter((q) => q.id !== id)
    this.notify()
  }

  addNotification(n: TeamNotification): void {
    if (this.notifications.some((x) => x.id === n.id)) return
    this.notifications = [n, ...this.notifications].slice(0, 50)
    this.notify()
  }

  markNotificationsRead(id: string | null): void {
    const now = Date.now()
    this.notifications = this.notifications.map((n) => (!id || n.id === id) && !n.readAt ? { ...n, readAt: now } : n)
    this.notify()
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn())
  }
}
