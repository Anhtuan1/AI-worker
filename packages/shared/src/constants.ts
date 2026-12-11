import type { AgentId, PresetName, ProviderName } from './types.js'

export const PRESETS: Record<PresetName, AgentId[]> = {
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
}

export const DB_PATH = `${process.env.HOME}/.ai-worker`
export const HISTORY_DB = `${DB_PATH}/history.db`
export const QUESTIONS_DB = `${DB_PATH}/questions.db`
