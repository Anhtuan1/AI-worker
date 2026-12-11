import { BaseAgent } from '../base-agent.js'
import { handleQuestionAsk } from '@ai-worker/mcp-server'

export class PMAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('PM: coordinating pipeline...')
    const plan = await this.complete([
      { role: 'user', content: `As Project Manager, break this into agent tasks and track progress:\n\n${task}` },
    ])
    this.addLog('PM: initial plan ready.')
    this.setStatus('done')
    return plan
  }

  async raiseQuestion(question: string, context: string): Promise<void> {
    handleQuestionAsk({ agentId: 'pm', question, context, priority: 'medium' })
    this.addLog(`PM: raised question — "${question}"`)
  }
}
