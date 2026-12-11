import { BaseAgent } from '../base-agent.js'

export class CoderAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('Reading plan...')
    const code = await this.complete([
      { role: 'user', content: `Implement the following plan. Write complete, working code.\n\n${task}` },
    ])
    this.addLog('Code written.')
    this.setStatus('done')
    return code
  }
}
