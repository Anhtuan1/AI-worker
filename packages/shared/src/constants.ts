import { homedir } from 'os'
import { join } from 'path'
import type { CoreAgentId, PresetName, ProviderName } from './types.js'

export const PRESETS: Record<PresetName, CoreAgentId[]> = {
  dev: ['pm', 'planner', 'coder', 'reviewer'],
  report: ['pm', 'po', 'planner', 'reporter'],
  video: ['pm', 'planner', 'coder', 'reviewer'],
  full: ['pm', 'po', 'planner', 'coder', 'reviewer', 'reporter'],
  custom: [],
}

export const DEFAULT_MODELS: Record<ProviderName, string> = {
  anthropic: 'claude-sonnet-4-6',
  openai: 'gpt-4o',
  google: 'gemini-2.0-flash',
  ollama: 'llama3',
  'claude-cli': 'claude-cli/sonnet',
  deepseek: 'deepseek-chat',
  xai: 'grok-4.7',
  'grok-cli': 'grok-cli/grok-4.7',
  'codex-cli': 'codex-cli/gpt-6-luna',
}

/** Data dir. Override with AI_WORKER_HOME. HOME is unset in Windows shells, so fall back to os.homedir(). */
export const DB_PATH = process.env.AI_WORKER_HOME ?? join(homedir(), '.ai-worker')
export const HISTORY_DB = join(DB_PATH, 'history.db')
export const QUESTIONS_DB = join(DB_PATH, 'questions.db')
export const NOTIFICATIONS_DB = join(DB_PATH, 'notifications.db')
export const APPROVALS_DB = join(DB_PATH, 'approvals.db')

/** MCP tools whose effect is visible outside this machine. They wait for approval unless auto-approved. */
export const EXTERNAL_WRITE_TOOLS = ['github_push', 'github_pr', 'jira_create', 'slack_send'] as const
