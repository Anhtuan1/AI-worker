import OpenAI from 'openai'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

/** Grok via the xAI API (OpenAI-compatible). Models: grok-4.7, grok-4.3, grok-4.20. Vision is supported. */
export const xaiProvider = {
  providerName: 'xai' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const key = process.env.XAI_API_KEY
    if (!key || /^your_/.test(key)) throw new Error('XAI_API_KEY not set in .env')
    const client = new OpenAI({ apiKey: key, baseURL: process.env.XAI_BASE_URL || 'https://api.x.ai/v1' })
    const response = await client.chat.completions.create({
      model,
      messages: messages.map((m) => (m.images?.length && m.role === 'user'
        ? { role: 'user' as const, content: [
            ...m.images.map((i) => ({ type: 'image_url' as const, image_url: { url: `data:${i.mediaType};base64,${i.data}` } })),
            { type: 'text' as const, text: m.content },
          ] }
        : { role: m.role as 'user' | 'assistant' | 'system', content: m.content })) as any,
    })
    return {
      content: response.choices[0]?.message.content ?? '',
      tokensUsed: response.usage?.total_tokens ?? 0,
    }
  },
}
