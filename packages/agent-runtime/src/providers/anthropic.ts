import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'
import { resolveClaudeRoute } from './proxy-config.js'

export const anthropicProvider = {
  providerName: 'anthropic' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const route = resolveClaudeRoute()

    if (route.kind === 'openai') {
      // OpenAI-compatible AI proxy serving Claude models
      const client = new OpenAI({ baseURL: route.baseURL, apiKey: route.apiKey })
      const response = await client.chat.completions.create({
        model,
        max_tokens: 4096,
        messages: messages.map((m) => (m.images?.length && m.role === 'user'
          ? { role: 'user' as const, content: [
              ...m.images.map((i) => ({ type: 'image_url' as const, image_url: { url: `data:${i.mediaType};base64,${i.data}` } })),
              { type: 'text' as const, text: m.content },
            ] }
          : { role: m.role, content: m.content })) as any,
      })
      return {
        content: response.choices[0]?.message.content ?? '',
        tokensUsed: response.usage?.total_tokens ?? 0,
      }
    }

    const client = new Anthropic({
      baseURL: route.baseURL,
      apiKey: route.apiKey ?? null,
      authToken: route.authToken ?? null,
    })
    const systemMsg = messages.find(m => m.role === 'system')
    const chatMessages = messages.filter(m => m.role !== 'system')
    const response = await client.messages.create({
      model,
      max_tokens: 4096,
      system: systemMsg?.content,
      messages: chatMessages.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.images?.length
          ? [
              ...m.images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType, data: i.data } })),
              { type: 'text' as const, text: m.content },
            ]
          : m.content,
      })),
    })
    const content = response.content
      .map((b) => (b.type === 'text' ? b.text : ''))
      .join('')
    return {
      content,
      tokensUsed: (response.usage?.input_tokens ?? 0) + (response.usage?.output_tokens ?? 0),
    }
  },
}
