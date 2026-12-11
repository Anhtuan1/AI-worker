import OpenAI from 'openai'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

/** DeepSeek (OpenAI-compatible). Models: deepseek-chat, deepseek-reasoner. Text only. */
export const deepseekProvider = {
  providerName: 'deepseek' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const key = process.env.DEEPSEEK_API_KEY
    if (!key || /^your_/.test(key)) throw new Error('DEEPSEEK_API_KEY not set in .env')
    if (messages.some((m) => m.images?.length)) {
      throw new Error('DeepSeek cannot see images. Use a vision model (claude-cli/*, claude-*, gpt-4o, gemini-*) for screen control.')
    }
    const client = new OpenAI({ apiKey: key, baseURL: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com' })
    const response = await client.chat.completions.create({
      model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    })
    return {
      content: response.choices[0]?.message.content ?? '',
      tokensUsed: response.usage?.total_tokens ?? 0,
    }
  },
}
