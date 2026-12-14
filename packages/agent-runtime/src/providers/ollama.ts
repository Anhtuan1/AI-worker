import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export function ollamaBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.OLLAMA_BASE_URL?.trim() || 'http://localhost:11434').replace(/\/$/, '')
}

/** True when Ollama answers `/api/tags`. A refused connection is false, not a throw. */
export async function ollamaReachable(env: NodeJS.ProcessEnv = process.env, timeoutMs = 800): Promise<boolean> {
  try {
    const res = await fetch(`${ollamaBaseUrl(env)}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) })
    return res.ok
  } catch {
    return false
  }
}

function cannotReach(base: string, e: unknown): Error {
  const cause = (e as { cause?: { code?: string; message?: string } }).cause
  const down = !cause || cause.code === 'ECONNREFUSED' || cause.code === 'ENOTFOUND' || /fetch failed/i.test((e as Error).message ?? '')
  return new Error(down
    ? `Ollama is not running at ${base}. Start Ollama, or set OLLAMA_BASE_URL.`
    : `Cannot reach Ollama at ${base}. ${cause?.message || (e as Error).message}`)
}

export const ollamaProvider = {
  providerName: 'ollama' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const baseUrl = ollamaBaseUrl()
    const modelName = model.replace(/^ollama\//, '')
    let response: Response
    try {
      response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          stream: false,
        }),
      })
    } catch (e) {
      throw cannotReach(baseUrl, e)
    }
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(response.status === 404
        ? `Ollama has no model "${modelName}". Pull it with: ollama pull ${modelName}`
        : `Ollama at ${baseUrl} rejected the test (${response.status}${body ? `: ${body.slice(0, 160)}` : ''})`)
    }
    const data = (await response.json()) as { message: { content: string } }
    return { content: data.message.content, tokensUsed: 0 }
  },
}
