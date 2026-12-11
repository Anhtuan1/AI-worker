import { anthropicProvider } from './providers/anthropic.js'
import { openaiProvider } from './providers/openai.js'
import { googleProvider } from './providers/google.js'
import { ollamaProvider } from './providers/ollama.js'

type Provider = typeof anthropicProvider | typeof openaiProvider | typeof googleProvider | typeof ollamaProvider

export function getProvider(model: string): Provider {
  if (model.startsWith('claude')) return anthropicProvider
  if (model.startsWith('gpt') || model.startsWith('o1') || model.startsWith('o3')) return openaiProvider
  if (model.startsWith('gemini')) return googleProvider
  if (model.startsWith('ollama/')) return ollamaProvider
  throw new Error(`Unknown model: ${model}. Expected claude-*, gpt-*, gemini-*, or ollama/*`)
}
