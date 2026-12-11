import { anthropicProvider } from './providers/anthropic.js'
import { openaiProvider } from './providers/openai.js'
import { googleProvider } from './providers/google.js'
import { ollamaProvider } from './providers/ollama.js'
import { claudeCliProvider } from './providers/claude-cli.js'
import { deepseekProvider } from './providers/deepseek.js'

type Provider =
  | typeof anthropicProvider | typeof openaiProvider | typeof googleProvider
  | typeof ollamaProvider | typeof claudeCliProvider | typeof deepseekProvider

export function getProvider(model: string): Provider {
  if (model.startsWith('claude-cli/')) return claudeCliProvider
  if (model.startsWith('claude')) return anthropicProvider
  if (model.startsWith('deepseek')) return deepseekProvider
  if (model.startsWith('gpt') || model.startsWith('o1') || model.startsWith('o3') || model.startsWith('o4')) return openaiProvider
  if (model.startsWith('gemini')) return googleProvider
  if (model.startsWith('ollama/')) return ollamaProvider
  throw new Error(`Unknown model: ${model}. Expected claude-cli/*, claude-*, deepseek-*, gpt-*, gemini-*, or ollama/*`)
}

/** Whether a model can take images (needed for the screen-control hand). */
export function supportsImages(model: string): boolean {
  return /^(claude|gpt-4o|gpt-4\.1|gpt-5|o3|o4|gemini)/.test(model.replace(/^claude-cli\//, 'claude-'))
}
