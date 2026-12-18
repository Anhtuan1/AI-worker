/** The six built-in agents of the original presets */
export type CoreAgentId = 'pm' | 'po' | 'planner' | 'coder' | 'reviewer' | 'reporter'
/** Any agent id: a core agent, or one declared by a trade pack (e.g. 'bookkeeper', 'editor') */
export type AgentId = CoreAgentId | (string & {})
export type ProviderName = 'anthropic' | 'openai' | 'google' | 'ollama' | 'claude-cli' | 'deepseek' | 'xai' | 'grok-cli' | 'codex-cli'
export type AgentStatus = 'idle' | 'running' | 'waiting' | 'done' | 'error' | 'skipped'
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
  /** Capability hands (see docs/research/02-capability-hands.md) */
  hands?: string[]
  /** Extra instructions appended to the system prompt (trade packs load these from agents/<id>.md) */
  instructions?: string
  /** Trade pack this agent belongs to */
  trade?: string
  /** Reviewer-type agents get the machine-check report in their input */
  receivesChecks?: boolean
  /** Shell hand: only these of the pack's commands (regex, anchored); default all of shell.allow */
  shellAllow?: string[]
  /** Skill ids from the skill library, attached by the owner */
  skills?: string[]
  /** Routing lines for those skills (name plus when to use them). The body is separate. */
  skillsText?: string
  /** Full skill records. The engine adds a body only when the task matches. */
  skillCards?: SkillCard[]
  /** Flow: earlier agents whose results this agent reads (default: every earlier agent) */
  from?: AgentId[]
  /** Flow, reviewers: who revises after a rejection */
  sendBackTo?: AgentId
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
  /** Only for this trade (absent = every trade) */
  trade?: string
  /** Switched off by the owner (default on) */
  enabled?: boolean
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

/** One reply shown in the live conversation between agents. */
export interface AgentChatLine {
  agentId: AgentId
  name: string
  emoji?: string
  text: string
  /** Set when the owner addresses one person. Empty means the whole team. */
  to?: AgentId
  /** 0 is the first turn. Later turns are revisions after a failed check. */
  revision: number
  at: number
}

export interface AgentStateEntry {
  agentId: AgentId
  status: AgentStatus
  currentTask?: string
  tokensUsed: number
  startedAt?: number
  logs: string[]
  /** Display info, so the dashboard can draw agents it does not know */
  name?: string
  emoji?: string
  color?: string
  model?: string
}

export interface PipelineState {
  id: string
  preset: PresetName
  /** Trade pack id when the run was started with --trade */
  trade?: string
  task: string
  status: 'running' | 'paused' | 'done' | 'error'
  /** Agent a live pause is waiting on */
  heldAgent?: AgentId
  /** Folder holding this run's outputs and extracted files */
  outputDir?: string
  startedAt: number
  agents: Record<AgentId, AgentStateEntry>
  /** Replies agents have posted during this run, in order. */
  chat?: AgentChatLine[]
  pendingQuestions: PendingQuestion[]
}

export interface LLMImage {
  mediaType: 'image/png' | 'image/jpeg'
  /** base64, no data: prefix */
  data: string
}

export interface LLMMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
  /** Screenshots etc. Only vision-capable providers accept these */
  images?: LLMImage[]
}

export interface SkillCard {
  id: string
  name: string
  /** One line: Use when … Don't use when … */
  brief: string
  body: string
}

export interface LLMResponse {
  content: string
  tokensUsed: number
  /** Local CLI session to resume next time. Only a UUID is kept. */
  sessionId?: string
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
  /** GitHub only: `gh` is on PATH, so the dashboard can connect with the CLI login. */
  cli?: boolean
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

// ---------------------------------------------------------------- trade packs

export type ModelTier = 'reasoning' | 'fast'
/** ready: produces the trade's real deliverable · preview: produces drafts; the deciding hand is not built yet */
export type TradeStatus = 'ready' | 'preview'

export interface TradeAgentSpec {
  id: AgentId
  name: string
  emoji: string
  role: string
  tier: ModelTier
  tools: string[]
  hands: string[]
  color: string
  receivesChecks?: boolean
  /** Shell hand: only these of the pack's commands (regex, anchored); default all of shell.allow */
  shellAllow?: string[]
  maxRetries?: number
  /** Flow: earlier agents whose results this agent reads (default: every earlier agent) */
  from?: AgentId[]
  /** Flow, reviewers: the agent that revises when this reviewer rejects (default: the nearest earlier non-reviewer) */
  sendBackTo?: AgentId
  /** Built-in skill ids. A project file that already lists skills keeps those and gains any missing defaults. */
  skills?: string[]
}

export interface TradeCheckSpec {
  /** Check id from the built-in registry (json-valid, balanced-journal, timeline-schema, html-present, csv-valid, files-present) */
  id: string
  /** Glob-ish file filter on extracted artifacts, e.g. "*.json" */
  files?: string
}

/** A trade pack manifest: trades/<id>/trade.json */
export interface TradePack {
  specVersion: '1.0'
  id: string
  /** Company id from docs/research (company.software, company.design …) */
  company: string
  name: string
  name_vi: string
  description: string
  description_vi: string
  status: TradeStatus
  /** What the client gets back */
  deliverable: string
  /** Hands this trade needs that are not built yet (why status is preview) */
  missingHands: string[]
  agents: TradeAgentSpec[]
  /** Run order of agent ids */
  pipeline: AgentId[]
  checks: TradeCheckSpec[]
  /** Steps a person must approve, shown at init */
  humanGates: string[]
  businessRules: Array<{ id: string; description: string }>
  /** Example tasks shown in the wizard */
  starterTasks: string[]
  /** Lets agents with the "shell" hand run allowlisted commands (see docs/shell-hand.md) */
  shell?: ShellPolicySpec
  /** Times a reviewer may send work back before the run ends as rejected (default 1) */
  maxRevisions?: number
  /** Set by the loader: folder the pack came from */
  dir?: string
}

export interface ShellPolicySpec {
  /** Working folder, relative to the project root (where .ai-worker/ lives) or absolute */
  cwd: string
  /** Regular expressions (anchored by the engine) a command must match in full */
  allow: string[]
  /** Per command (default 600) */
  timeoutSec?: number
  /** Command rounds per agent step (default 6) */
  maxTurns?: number
}

/** .ai-worker/company.json, written by `ai-worker init` */
export interface CompanyConfig {
  version: 1
  trades: string[]
  defaultTrade: string
  models: Record<ModelTier, string>
  createdAt: string
}

export interface CheckResult {
  id: string
  file?: string
  status: 'pass' | 'fail' | 'unchecked'
  detail: string
}
