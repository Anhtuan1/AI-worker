import type { PipelineRule, BusinessRule, AgentId, AgentStatus } from '@ai-worker/shared'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'

export class RulesEngine {
  private pipelineRules: PipelineRule[]
  private businessRules: BusinessRule[]

  constructor(
    pipelineRules: PipelineRule[] = [],
    businessRules: BusinessRule[] = []
  ) {
    this.pipelineRules = pipelineRules
    this.businessRules = businessRules
  }

  static fromConfigDir(dir: string): RulesEngine {
    const pipelinePath = join(dir, 'rules', 'pipeline.json')
    const businessPath = join(dir, 'rules', 'business.json')
    const pipelineRules: PipelineRule[] = existsSync(pipelinePath)
      ? (JSON.parse(readFileSync(pipelinePath, 'utf-8')) as { rules: PipelineRule[] }).rules
      : []
    const businessRules: BusinessRule[] = existsSync(businessPath)
      ? (JSON.parse(readFileSync(businessPath, 'utf-8')) as { rules: BusinessRule[] }).rules
      : []
    return new RulesEngine(pipelineRules, businessRules)
  }

  canRun(agentId: AgentId, currentStatuses: Record<string, AgentStatus>): boolean {
    const depRule = this.pipelineRules.find(
      (r) => r.type === 'dependency' && r.agent === agentId
    )
    if (!depRule || !depRule.waitFor) return true
    return currentStatuses[depRule.waitFor] === 'done'
  }

  maxRetries(agentId: AgentId): number {
    const rule = this.pipelineRules.find(
      (r) => r.type === 'retry' && (r.agent === agentId || r.agent === '*')
    )
    return rule?.maxRetries ?? 3
  }

  timeoutSeconds(agentId: AgentId): number {
    const rule = this.pipelineRules.find(
      (r) => r.type === 'timeout' && (r.agent === agentId || r.agent === '*')
    )
    return rule?.maxSeconds ?? 300
  }

  getBusinessRules(): BusinessRule[] {
    return this.businessRules
  }
}
