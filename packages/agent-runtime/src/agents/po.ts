import { BaseAgent } from '../base-agent.js'
import { handleQuestionAsk } from '@ai-worker/mcp-server'

export class POAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('PO: reviewing product requirements...')
    const analysis = await this.complete([
      { role: 'user', content: `As Product Owner, review this task for scope, priority, and product fit:\n\n${task}` },
    ])
    this.setStatus('done')
    return analysis
  }

  async answerQuery(query: string): Promise<string> {
    this.setStatus('running')
    const answer = await this.complete([
      { role: 'user', content: `As Product Owner, answer this question about the project:\n\n${query}` },
    ])
    this.setStatus('done')
    return answer
  }

  async raiseQuestion(question: string, context: string): Promise<void> {
    handleQuestionAsk({ agentId: 'po', question, context, priority: 'high' })
    this.addLog(`PO: raised question — "${question}"`)
  }
}
