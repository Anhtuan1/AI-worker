import { describe, it, expect } from 'vitest'
import { RulesEngine } from './rules-engine.js'
import type { PipelineRule, AgentStatus } from '@ai-worker/shared'

const rules: PipelineRule[] = [
  { id: 'coder-waits-planner', type: 'dependency', agent: 'coder', waitFor: 'planner', condition: 'completed' },
  { id: 'max-runtime', type: 'timeout', agent: '*', maxSeconds: 300 },
]

describe('RulesEngine', () => {
  it('canRun returns false when dependency not satisfied', () => {
    const engine = new RulesEngine(rules)
    const statuses: Record<string, AgentStatus> = { planner: 'running', coder: 'idle' }
    expect(engine.canRun('coder', statuses)).toBe(false)
  })

  it('canRun returns true when dependency is done', () => {
    const engine = new RulesEngine(rules)
    const statuses: Record<string, AgentStatus> = { planner: 'done', coder: 'idle' }
    expect(engine.canRun('coder', statuses)).toBe(true)
  })

  it('canRun returns true for agent with no dependency rule', () => {
    const engine = new RulesEngine(rules)
    const statuses: Record<string, AgentStatus> = { planner: 'idle' }
    expect(engine.canRun('planner', statuses)).toBe(true)
  })
})
