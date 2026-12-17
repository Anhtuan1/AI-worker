import { EventEmitter } from 'events'
import type { AgentConfig, LLMMessage, LLMResponse, AgentStatus } from '@ai-worker/shared'
import type { CliCall } from './cli-call.js'
import { getProvider } from './provider-factory.js'

export abstract class BaseAgent extends EventEmitter {
  readonly config: AgentConfig
  status: AgentStatus = 'idle'
  logs: string[] = []
  /** Set by the engine for one CLI call. Empty for a stateless call. */
  cliCall?: CliCall
  /** Session id returned by the last CLI call. */
  lastSessionId?: string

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

  async complete(messages: LLMMessage[], call?: CliCall): Promise<string> {
    const provider = getProvider(this.config.model)
    const systemMsg: LLMMessage = { role: 'system', content: this.buildSystemPrompt() }
    const result = await (provider.complete as (model: string, messages: LLMMessage[], call?: CliCall) => Promise<LLMResponse>)(
      this.config.model, [systemMsg, ...messages], call,
    )
    this.addLog(`tokens: ${result.tokensUsed}`)
    if (result.sessionId) this.lastSessionId = result.sessionId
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
