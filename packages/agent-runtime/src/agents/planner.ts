import { BaseAgent } from '../base-agent.js'

export class PlannerAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('Analyzing task...')
    const plan = await this.complete([
      { role: 'user', content: `Break this task into clear, numbered steps for other agents to follow:\n\n${task}` },
    ])
    this.addLog('Plan created.')
    this.setStatus('done')
    return plan
  }
}
