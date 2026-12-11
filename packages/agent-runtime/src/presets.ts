import { PRESETS } from '@ai-worker/shared'
import type { CoreAgentId, AgentConfig, PresetName } from '@ai-worker/shared'
import { PMAgent } from './agents/pm.js'
import { POAgent } from './agents/po.js'
import { PlannerAgent } from './agents/planner.js'
import { CoderAgent } from './agents/coder.js'
import { ReviewerAgent } from './agents/reviewer.js'
import { ReporterAgent } from './agents/reporter.js'
import { BaseAgent } from './base-agent.js'

const DEFAULT_CONFIGS: Record<CoreAgentId, AgentConfig> = {
  pm: { id: 'pm', name: 'PM', emoji: '📋', role: 'Project manager. Coordinates pipeline and tracks progress.', model: 'claude-sonnet-4-6', provider: 'anthropic', tools: ['question_ask', 'jira_read'], color: '#00ff88', maxRetries: 3 },
  po: { id: 'po', name: 'PO', emoji: '🎯', role: 'Product owner. Defines requirements and product direction.', model: 'claude-sonnet-4-6', provider: 'anthropic', tools: ['question_ask', 'jira_read'], color: '#a855f7', maxRetries: 3 },
  planner: { id: 'planner', name: 'Planner', emoji: '🧠', role: 'Breaks the task into step-by-step plans for other agents.', model: 'claude-sonnet-4-6', provider: 'anthropic', tools: ['fs_read', 'jira_read'], color: '#00ccff', maxRetries: 3 },
  coder: { id: 'coder', name: 'Coder', emoji: '⚡', role: 'Writes working code based on the plan.', model: 'gpt-4o', provider: 'openai', tools: ['fs_read', 'fs_write', 'github_push'], color: '#0088ff', maxRetries: 3 },
  reviewer: { id: 'reviewer', name: 'Reviewer', emoji: '🔍', role: 'Reviews code/output for correctness and rule compliance.', model: 'gemini-2.0-flash', provider: 'google', tools: ['fs_read'], color: '#ff6600', maxRetries: 3 },
  reporter: { id: 'reporter', name: 'Reporter', emoji: '📝', role: 'Writes the final summary report.', model: 'claude-sonnet-4-6', provider: 'anthropic', tools: ['fs_write'], color: '#a855f7', maxRetries: 2 },
}

type AgentConstructor = new (config: AgentConfig) => BaseAgent

const AGENT_CLASSES: Record<CoreAgentId, AgentConstructor> = {
  pm: PMAgent as AgentConstructor,
  po: POAgent as AgentConstructor,
  planner: PlannerAgent,
  coder: CoderAgent,
  reviewer: ReviewerAgent,
  reporter: ReporterAgent,
}

export function buildAgentsForPreset(
  preset: PresetName,
  overrides: Partial<Record<CoreAgentId, Partial<AgentConfig>>> = {}
): BaseAgent[] {
  const agentIds = PRESETS[preset]
  return agentIds.map((id) => {
    const config = { ...DEFAULT_CONFIGS[id], ...overrides[id] }
    const AgentClass = AGENT_CLASSES[id]
    return new AgentClass(config)
  })
}
