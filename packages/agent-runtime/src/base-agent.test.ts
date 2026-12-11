import { describe, it, expect } from 'vitest'
import { BaseAgent } from './base-agent.js'
import type { AgentConfig } from '@ai-worker/shared'

const mockConfig: AgentConfig = {
  id: 'coder',
  name: 'Coder',
  emoji: '⚡',
  role: 'Writes code.',
  model: 'claude-sonnet-4-6',
  provider: 'anthropic',
  tools: ['fs_read', 'fs_write'],
  color: '#0088ff',
  maxRetries: 3,
}

class TestAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    return `echo: ${task}`
  }
}

describe('BaseAgent', () => {
  it('buildSystemPrompt includes role and tools', () => {
    const agent = new TestAgent(mockConfig)
    const prompt = agent.buildSystemPrompt()
    expect(prompt).toContain('Writes code.')
    expect(prompt).toContain('fs_read')
  })

  it('addLog appends to log array', () => {
    const agent = new TestAgent(mockConfig)
    agent.addLog('test log entry')
    expect(agent.logs.some(l => l.includes('test log entry'))).toBe(true)
  })

  it('setStatus updates status and emits event', () => {
    const agent = new TestAgent(mockConfig)
    let emitted = ''
    agent.on('status', ({ status }: { agentId: string; status: string }) => { emitted = status })
    agent.setStatus('running')
    expect(agent.status).toBe('running')
    expect(emitted).toBe('running')
  })
})
