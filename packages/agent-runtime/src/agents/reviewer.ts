import { BaseAgent } from '../base-agent.js'

export class ReviewerAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('Reviewing...')
    const review = await this.complete([
      { role: 'user', content: `Review the following output. Check for correctness, missing tests, and rule violations. Return APPROVED or REJECTED with reasons.\n\n${task}` },
    ])
    this.addLog(`Review result: ${review.startsWith('APPROVED') ? 'APPROVED' : 'REJECTED'}`)
    this.setStatus('done')
    return review
  }
}
