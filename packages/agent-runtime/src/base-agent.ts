import { EventEmitter } from 'events'
import type { AgentConfig, LLMMessage, AgentStatus } from '@ai-worker/shared'
import { getProvider } from './provider-factory.js'

export abstract class BaseAgent extends EventEmitter {
  readonly config: AgentConfig
  status: AgentStatus = 'idle'
  logs: string[] = []

  constructor(config: AgentConfig) {
    super()
    this.config = config
  }

  abstract run(task: string): Promise<string>

  buildSystemPrompt(): string {
    return [
      `You are ${this.config.name} (${this.config.emoji}).`,
      `Role: ${this.config.role}`,
      `Available MCP tools: ${this.config.tools.join(', ')}`,
      ...(this.config.hands?.length ? [`Hands (capabilities you may use): ${this.config.hands.join(', ')}`] : []),
      'Be concise. Output only what is asked. Use tools when needed.',
      ...(this.config.instructions ? ['', this.config.instructions.trim()] : []),
    ].join('\n')
  }

  async complete(messages: LLMMessage[]): Promise<string> {
    const provider = getProvider(this.config.model)
    const systemMsg: LLMMessage = { role: 'system', content: this.buildSystemPrompt() }
    const result = await provider.complete(this.config.model, [systemMsg, ...messages])
    this.addLog(`tokens: ${result.tokensUsed}`)
    return result.content
  }

  addLog(entry: string): void {
    const ts = new Date().toISOString().slice(11, 19)
    const line = `[${ts}] ${entry}`
    this.logs.push(line)
    this.emit('log', { agentId: this.config.id, line })
  }

  setStatus(status: AgentStatus): void {
    this.status = status
    this.emit('status', { agentId: this.config.id, status })
  }
}
