import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const ollamaProvider = {
  providerName: 'ollama' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const baseUrl = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434'
    const modelName = model.replace('ollama/', '')
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelName,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        stream: false,
      }),
    })
    if (!response.ok) throw new Error(`Ollama error: ${response.statusText}`)
    const data = (await response.json()) as { message: { content: string } }
    return { content: data.message.content, tokensUsed: 0 }
  },
}
