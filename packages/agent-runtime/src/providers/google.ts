import { GoogleGenerativeAI } from '@google/generative-ai'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const googleProvider = {
  providerName: 'google' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY ?? '')
    const systemMsg = messages.find(m => m.role === 'system')
    const chatMessages = messages.filter(m => m.role !== 'system')
    const gemini = genAI.getGenerativeModel({
      model,
      systemInstruction: systemMsg?.content,
    })
    const history = chatMessages.slice(0, -1).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }))
    const last = chatMessages[chatMessages.length - 1]
    const chat = gemini.startChat({ history })
    const result = await chat.sendMessage([
      ...(last?.images ?? []).map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.data } })),
      { text: last?.content ?? '' },
    ])
    return { content: result.response.text(), tokensUsed: 0 }
  },
}
