import { existsSync } from 'fs'
import { join, delimiter } from 'path'
import type { ModelTier } from '@ai-worker/shared'
import { resolveClaudeRoute } from '../providers/proxy-config.js'

const real = (v?: string) => !!v && !/^your_/.test(v)

/** One way of reaching an AI, as shown in `ai-worker init`. */
export interface ProviderOption {
  id: string
  label: string
  /** Cost note shown next to the choice */
  cost: string
  models: Record<ModelTier, string>
  /** Other models the user may pick manually */
  more: string[]
  vision: boolean
  /** Env var(s) to set when not available */
  needs: string[]
}

export const PROVIDERS: ProviderOption[] = [
  { id: 'claude-cli', label: 'Claude CLI (Claude Code sign-in, no API key needed)', cost: 'included in your Claude plan',
    models: { reasoning: 'claude-cli/sonnet', fast: 'claude-cli/haiku' }, more: ['claude-cli/opus'], vision: true, needs: ['claude (Claude Code) on PATH'] },
  { id: 'grok-cli', label: 'Grok CLI (grok.com sign-in, no API key needed)', cost: 'included in your Grok plan',
    models: { reasoning: 'grok-cli/grok-4.7', fast: 'grok-cli/grok-4.7-build-fast' }, more: ['grok-cli/grok-4.6', 'grok-cli/grok-4.5'], vision: true, needs: ['grok on PATH'] },
  { id: 'codex-cli', label: 'Codex CLI (ChatGPT sign-in, no API key needed)', cost: 'included in your ChatGPT plan',
    models: { reasoning: 'codex-cli/gpt-6-luna', fast: 'codex-cli/gpt-5.6-luna' }, more: [], vision: true, needs: ['codex on PATH'] },
  { id: 'deepseek', label: 'DeepSeek API', cost: 'cheapest, cannot see images',
    models: { reasoning: 'deepseek-chat', fast: 'deepseek-chat' }, more: ['deepseek-reasoner'], vision: false, needs: ['DEEPSEEK_API_KEY'] },
  { id: 'xai', label: 'Grok (xAI API)', cost: 'pay per token, can see images',
    models: { reasoning: 'grok-4.7', fast: 'grok-4.3' }, more: ['grok-4.20'], vision: true, needs: ['XAI_API_KEY'] },
  { id: 'ai-proxy', label: 'AI proxy (Claude through your proxy)', cost: 'theo proxy',
    models: { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' }, more: ['claude-opus-4'], vision: true, needs: ['AI_PROXY_BASE_URL'] },
  { id: 'anthropic', label: 'Anthropic API', cost: 'pay per token',
    models: { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' }, more: ['claude-opus-4'], vision: true, needs: ['ANTHROPIC_API_KEY'] },
  { id: 'openai', label: 'OpenAI API', cost: 'pay per token',
    models: { reasoning: 'gpt-4o', fast: 'gpt-4o-mini' }, more: [], vision: true, needs: ['OPENAI_API_KEY'] },
  { id: 'google', label: 'Google Gemini API', cost: 'pay per token',
    models: { reasoning: 'gemini-2.0-flash', fast: 'gemini-2.0-flash' }, more: [], vision: true, needs: ['GOOGLE_API_KEY'] },
  { id: 'ollama', label: 'Ollama (local)', cost: 'free, needs a strong machine',
    models: { reasoning: 'ollama/llama3', fast: 'ollama/llama3' }, more: [], vision: false, needs: ['Ollama running'] },
]

/** Default model per tier for each provider id. */
export const PROVIDER_MODELS: Record<string, Record<ModelTier, string>> =
  Object.fromEntries(PROVIDERS.map((p) => [p.id, p.models]))

function cliInstalled(bin: string, explicit: string | undefined, env: NodeJS.ProcessEnv): boolean {
  if (explicit) return existsSync(explicit)
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  return (env.PATH ?? env.Path ?? '').split(delimiter).some((d) => d && exts.some((e) => existsSync(join(d, bin + e))))
}

/** Is the Claude Code CLI installed? (looks on PATH, no process spawned) */
export function claudeCliInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  return cliInstalled('claude', env.CLAUDE_CLI_PATH, env)
}

/** Is the Grok CLI installed? (looks on PATH, no process spawned) */
export function grokCliInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  return cliInstalled('grok', env.GROK_CLI_PATH, env)
}

/** Is the Codex CLI installed? (looks on PATH, no process spawned) */
export function codexCliInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  return cliInstalled('codex', env.CODEX_CLI_PATH, env)
}

/** Which providers are usable right now. */
export function providerAvailability(env: NodeJS.ProcessEnv = process.env): Record<string, boolean> {
  const claude = resolveClaudeRoute(env)
  return {
    'claude-cli': claudeCliInstalled(env),
    'grok-cli': grokCliInstalled(env),
    'codex-cli': codexCliInstalled(env),
    deepseek: real(env.DEEPSEEK_API_KEY),
    xai: real(env.XAI_API_KEY),
    'ai-proxy': !!(claude.kind === 'openai' || (claude.baseURL && real(env.AI_PROXY_BASE_URL))),
    anthropic: !real(env.AI_PROXY_BASE_URL) && claude.kind === 'anthropic' && !!(claude.apiKey || claude.authToken),
    openai: real(env.OPENAI_API_KEY),
    google: real(env.GOOGLE_API_KEY),
    ollama: true,
  }
}

export interface ModelChoice {
  provider: string
  models: Record<ModelTier, string>
  reason: string
}

/** Usable providers in recommended order (used as the default pick). */
export function chooseModels(env: NodeJS.ProcessEnv = process.env): ModelChoice[] {
  const ok = providerAvailability(env)
  const order = ['ai-proxy', 'grok-cli', 'claude-cli', 'codex-cli', 'xai', 'anthropic', 'deepseek', 'openai', 'google', 'ollama']
  return order.filter((id) => ok[id]).map((id) => {
    const p = PROVIDERS.find((x) => x.id === id)!
    return { provider: id, models: p.models, reason: p.label }
  })
}

/** Flat list of every model id offered in the manual picker. */
export function modelCatalog(): Array<{ model: string; provider: string; vision: boolean }> {
  return PROVIDERS.flatMap((p) =>
    [...new Set([p.models.reasoning, p.models.fast, ...p.more])].map((model) => ({ model, provider: p.id, vision: p.vision })))
}
