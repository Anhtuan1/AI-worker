import { EventEmitter } from 'events'
import type { PresetName, AgentId, AgentStatus } from '@ai-worker/shared'
import { buildAgentsForPreset } from '@ai-worker/agent-runtime'
import type { BaseAgent } from '@ai-worker/agent-runtime'
import { PipelineStateManager } from './state.js'
import { RulesEngine } from './rules-engine.js'
import { join } from 'path'

export class PipelineEngine extends EventEmitter {
  private stateManager!: PipelineStateManager
  private agents: BaseAgent[] = []
  private rulesEngine!: RulesEngine
  private paused = false

  async start(options: {
    preset: PresetName
    task: string
    configDir?: string
  }): Promise<void> {
    const configDir = options.configDir ?? join(process.cwd(), '.ai-worker')
    this.rulesEngine = RulesEngine.fromConfigDir(configDir)
    this.agents = buildAgentsForPreset(options.preset)
    const agentIds = this.agents.map((a) => a.config.id)

    this.stateManager = new PipelineStateManager(options.preset, options.task, agentIds)

    for (const agent of this.agents) {
      agent.on('log', ({ agentId, line }: { agentId: AgentId; line: string }) => {
        this.stateManager.appendLog(agentId, line)
        this.emit('log', { agentId, line })
      })
      agent.on('status', ({ agentId, status }: { agentId: AgentId; status: AgentStatus }) => {
        this.stateManager.setAgentStatus(agentId, status)
        this.emit('agentStatus', { agentId, status })
      })
    }

    this.emit('start', this.stateManager.get())
    await this.runPipeline(options.task)
  }

  private async runPipeline(task: string): Promise<void> {
    let currentInput = task
    const outputs: Record<string, string> = {}

    for (const agent of this.agents) {
      await this.waitIfPaused()

      const statuses = Object.fromEntries(
        this.agents.map((a) => [a.config.id, a.status])
      ) as Record<string, AgentStatus>

      if (!this.rulesEngine.canRun(agent.config.id, statuses)) {
        await this.waitForDependency(agent)
      }

      const timeoutMs = this.rulesEngine.timeoutSeconds(agent.config.id) * 1000
      const maxRetries = this.rulesEngine.maxRetries(agent.config.id)

      let lastOutput = ''
      let attempts = 0

      while (attempts < maxRetries) {
        attempts++
        try {
          lastOutput = await Promise.race([
            agent.run(currentInput),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Timeout: ${agent.config.id}`)), timeoutMs)
            ),
          ])
          outputs[agent.config.id] = lastOutput
          break
        } catch (err) {
          if (attempts >= maxRetries) {
            this.stateManager.setPipelineStatus('error')
            this.emit('pipelineStatus', { status: 'error' })
            this.emit('error', { agentId: agent.config.id, error: String(err) })
            throw err
          }
        }
      }

      currentInput = lastOutput
    }

    this.stateManager.setPipelineStatus('done')
    this.emit('pipelineStatus', { status: 'done' })
    this.emit('done', { outputs })
  }

  private async waitIfPaused(): Promise<void> {
    while (this.paused) {
      await new Promise((r) => setTimeout(r, 500))
    }
  }

  private async waitForDependency(agent: BaseAgent): Promise<void> {
    while (true) {
      const statuses = Object.fromEntries(
        this.agents.map((a) => [a.config.id, a.status])
      ) as Record<string, AgentStatus>
      if (this.rulesEngine.canRun(agent.config.id, statuses)) break
      await new Promise((r) => setTimeout(r, 1000))
    }
  }

  pause(): void {
    this.paused = true
    this.emit('paused')
  }

  resume(): void {
    this.paused = false
    this.emit('resumed')
  }

  getState(): ReturnType<PipelineStateManager['get']> | null {
    return this.stateManager?.get() ?? null
  }
}
