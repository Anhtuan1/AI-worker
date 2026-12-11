import Anthropic from '@anthropic-ai/sdk'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const anthropicProvider = {
  providerName: 'anthropic' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const systemMsg = messages.find(m => m.role === 'system')
    const chatMessages = messages.filter(m => m.role !== 'system')
    const response = await client.messages.create({
      model,
      max_tokens: 4096,
      system: systemMsg?.content,
      messages: chatMessages.map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    })
    const content = response.content[0].type === 'text' ? response.content[0].text : ''
    return {
      content,
      tokensUsed: response.usage.input_tokens + response.usage.output_tokens,
    }
  },
}
