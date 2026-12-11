import OpenAI from 'openai'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const openaiProvider = {
  providerName: 'openai' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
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
      content: response.choices[0].message.content ?? '',
      tokensUsed: response.usage?.total_tokens ?? 0,
    }
  },
}
