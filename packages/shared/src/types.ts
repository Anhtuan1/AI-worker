export type AgentId = 'pm' | 'po' | 'planner' | 'coder' | 'reviewer' | 'reporter'
export type ProviderName = 'anthropic' | 'openai' | 'google' | 'ollama'
export type AgentStatus = 'idle' | 'running' | 'waiting' | 'done' | 'error'
export type PresetName = 'dev' | 'report' | 'video' | 'full' | 'custom'
export type QuestionPriority = 'low' | 'medium' | 'high'
export type RuleType = 'dependency' | 'retry' | 'timeout'

export interface AgentConfig {
  id: AgentId
  name: string
  emoji: string
  role: string
  model: string
  provider: ProviderName
  tools: string[]
  color: string
  maxRetries: number
}

export interface PipelineRule {
  id: string
  type: RuleType
  agent?: AgentId | '*'
  waitFor?: AgentId
  condition?: string
  trigger?: string
  maxRetries?: number
  maxSeconds?: number
}

export interface BusinessRule {
  id: string
  description: string
  enforcer: AgentId | 'pipeline'
}

export interface PendingQuestion {
  id: string
  agentId: AgentId
  question: string
  context: string
  priority: QuestionPriority
  createdAt: number
  answeredAt?: number
  answer?: string
}

export interface AgentStateEntry {
  agentId: AgentId
  status: AgentStatus
  currentTask?: string
  tokensUsed: number
  startedAt?: number
  logs: string[]
}

export interface PipelineState {
  id: string
  preset: PresetName
  task: string
  status: 'running' | 'paused' | 'done' | 'error'
  startedAt: number
  agents: Record<AgentId, AgentStateEntry>
  pendingQuestions: PendingQuestion[]
}

export interface LLMMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
}

export interface LLMResponse {
  content: string
  tokensUsed: number
}

export type IntegrationId = 'github' | 'jira' | 'figma' | 'slack'
export type NotificationSource = IntegrationId

export interface TeamNotification {
  id: string
  source: NotificationSource
  event: string
  title: string
  detail: string
  url?: string
  actor?: string
  createdAt: number
  readAt?: number
}

export interface IntegrationStatus {
  id: IntegrationId
  name: string
  /** API credentials present — MCP tools can call the real service */
  connected: boolean
  /** Webhook secret present — incoming events are signature-checked */
  webhookSecured: boolean
  /** Env vars still missing for the API side */
  missing: string[]
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'executed' | 'failed'

/** A write that leaves the machine (push, PR, ticket, message), held until a person decides. */
export interface ApprovalRequest {
  id: string
  tool: string
  params: Record<string, unknown>
  /** One line a person can judge without opening params */
  summary: string
  requestedBy?: string
  status: ApprovalStatus
  createdAt: number
  decidedAt?: number
  /** Tool output after execution, or the error */
  result?: string
}
