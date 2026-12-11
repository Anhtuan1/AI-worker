import type { ModelTier } from '@ai-worker/shared'
import { resolveClaudeRoute } from '../providers/proxy-config.js'

const real = (v?: string) => !!v && !/^your_/.test(v)

/** Default model per tier for each way of reaching an AI. Change per agent in .ai-worker/agents/<id>.json. */
export const PROVIDER_MODELS: Record<string, Record<ModelTier, string>> = {
  'ai-proxy': { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' },
  anthropic: { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' },
  openai: { reasoning: 'gpt-4o', fast: 'gpt-4o-mini' },
  google: { reasoning: 'gemini-2.0-flash', fast: 'gemini-2.0-flash' },
  ollama: { reasoning: 'ollama/llama3', fast: 'ollama/llama3' },
}

export interface ModelChoice {
  provider: string
  models: Record<ModelTier, string>
  reason: string
}

/** Pick a model per tier from whatever the environment can reach. Order: AI proxy/Claude, OpenAI, Gemini, Ollama. */
export function chooseModels(env: NodeJS.ProcessEnv = process.env): ModelChoice[] {
  const out: ModelChoice[] = []
  const claude = resolveClaudeRoute(env)
  if (claude.baseURL) {
    out.push({ provider: 'ai-proxy', models: PROVIDER_MODELS['ai-proxy'], reason: `AI proxy at ${claude.baseURL}` })
  } else if (claude.kind === 'anthropic' && (claude.apiKey || claude.authToken)) {
    out.push({ provider: 'anthropic', models: PROVIDER_MODELS.anthropic, reason: 'ANTHROPIC_API_KEY' })
  }
  if (real(env.OPENAI_API_KEY)) out.push({ provider: 'openai', models: PROVIDER_MODELS.openai, reason: 'OPENAI_API_KEY' })
  if (real(env.GOOGLE_API_KEY)) out.push({ provider: 'google', models: PROVIDER_MODELS.google, reason: 'GOOGLE_API_KEY' })
  out.push({ provider: 'ollama', models: PROVIDER_MODELS.ollama, reason: 'local Ollama (no key)' })
  return out
}
