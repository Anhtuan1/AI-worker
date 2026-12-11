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
  { id: 'claude-cli', label: 'Claude CLI (đăng nhập Claude Code, không cần API key)', cost: 'theo gói Claude của bạn',
    models: { reasoning: 'claude-cli/sonnet', fast: 'claude-cli/haiku' }, more: ['claude-cli/opus'], vision: true, needs: ['claude (Claude Code) trên PATH'] },
  { id: 'deepseek', label: 'DeepSeek API', cost: 'rẻ nhất, không xem được ảnh',
    models: { reasoning: 'deepseek-chat', fast: 'deepseek-chat' }, more: ['deepseek-reasoner'], vision: false, needs: ['DEEPSEEK_API_KEY'] },
  { id: 'ai-proxy', label: 'AI proxy (Claude qua proxy của bạn)', cost: 'theo proxy',
    models: { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' }, more: ['claude-opus-4'], vision: true, needs: ['AI_PROXY_BASE_URL'] },
  { id: 'anthropic', label: 'Anthropic API', cost: 'trả theo token',
    models: { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' }, more: ['claude-opus-4'], vision: true, needs: ['ANTHROPIC_API_KEY'] },
  { id: 'openai', label: 'OpenAI API', cost: 'trả theo token',
    models: { reasoning: 'gpt-4o', fast: 'gpt-4o-mini' }, more: [], vision: true, needs: ['OPENAI_API_KEY'] },
  { id: 'google', label: 'Google Gemini API', cost: 'trả theo token',
    models: { reasoning: 'gemini-2.0-flash', fast: 'gemini-2.0-flash' }, more: [], vision: true, needs: ['GOOGLE_API_KEY'] },
  { id: 'ollama', label: 'Ollama (chạy local)', cost: 'miễn phí, cần máy mạnh',
    models: { reasoning: 'ollama/llama3', fast: 'ollama/llama3' }, more: [], vision: false, needs: ['Ollama đang chạy'] },
]

/** Default model per tier for each provider id. */
export const PROVIDER_MODELS: Record<string, Record<ModelTier, string>> =
  Object.fromEntries(PROVIDERS.map((p) => [p.id, p.models]))

/** Is the Claude Code CLI installed? (looks on PATH, no process spawned) */
export function claudeCliInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.CLAUDE_CLI_PATH) return existsSync(env.CLAUDE_CLI_PATH)
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  return (env.PATH ?? env.Path ?? '').split(delimiter).some((d) => d && exts.some((e) => existsSync(join(d, 'claude' + e))))
}

/** Which providers are usable right now. */
export function providerAvailability(env: NodeJS.ProcessEnv = process.env): Record<string, boolean> {
  const claude = resolveClaudeRoute(env)
  return {
    'claude-cli': claudeCliInstalled(env),
    deepseek: real(env.DEEPSEEK_API_KEY),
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
  const order = ['ai-proxy', 'claude-cli', 'anthropic', 'deepseek', 'openai', 'google', 'ollama']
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
