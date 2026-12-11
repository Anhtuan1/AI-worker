import OpenAI from 'openai'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const openaiProvider = {
  providerName: 'openai' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
    const response = await client.chat.completions.create({
      model,
      messages: messages.map((m) => ({ role: m.role as 'user' | 'assistant' | 'system', content: m.content })),
    })
    return {
      content: response.choices[0].message.content ?? '',
      tokensUsed: response.usage?.total_tokens ?? 0,
    }
  },
}
