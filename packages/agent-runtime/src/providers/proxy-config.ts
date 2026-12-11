/**
 * Resolve how Claude models are reached: direct Anthropic API, or an AI proxy.
 *
 * Env (all optional):
 *   AI_PROXY_BASE_URL   proxy endpoint, e.g. http://localhost:8317 or https://proxy.example.com/v1
 *   AI_PROXY_API_KEY    key the proxy expects
 *   AI_PROXY_FORMAT     'anthropic' (default: proxy speaks /v1/messages)
 *                       'openai'    (proxy speaks /v1/chat/completions, OpenAI-compatible)
 *   ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN  standard Anthropic SDK overrides, used when AI_PROXY_* is unset
 */
export type ClaudeRoute =
  | { kind: 'anthropic'; baseURL?: string; apiKey?: string; authToken?: string }
  | { kind: 'openai'; baseURL: string; apiKey: string }

const isPlaceholder = (v?: string) => !v || /^your_/.test(v)

export function resolveClaudeRoute(env: NodeJS.ProcessEnv = process.env): ClaudeRoute {
  const proxyUrl = isPlaceholder(env.AI_PROXY_BASE_URL) ? undefined : env.AI_PROXY_BASE_URL!.replace(/\/+$/, '')
  const proxyKey = isPlaceholder(env.AI_PROXY_API_KEY) ? undefined : env.AI_PROXY_API_KEY
  const format = (env.AI_PROXY_FORMAT ?? 'anthropic').toLowerCase()

  if (proxyUrl && format === 'openai') {
    // OpenAI SDK appends /chat/completions; most proxies mount it under /v1
    const baseURL = /\/v\d+$/.test(proxyUrl) ? proxyUrl : `${proxyUrl}/v1`
    return { kind: 'openai', baseURL, apiKey: proxyKey ?? 'not-needed' }
  }
  if (proxyUrl) {
    // Anthropic SDK appends /v1/messages itself
    return { kind: 'anthropic', baseURL: proxyUrl.replace(/\/v1$/, ''), apiKey: proxyKey ?? 'not-needed' }
  }
  return {
    kind: 'anthropic',
    baseURL: isPlaceholder(env.ANTHROPIC_BASE_URL) ? undefined : env.ANTHROPIC_BASE_URL,
    apiKey: isPlaceholder(env.ANTHROPIC_API_KEY) ? undefined : env.ANTHROPIC_API_KEY,
    authToken: isPlaceholder(env.ANTHROPIC_AUTH_TOKEN) ? undefined : env.ANTHROPIC_AUTH_TOKEN,
  }
}
