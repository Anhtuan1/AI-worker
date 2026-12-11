import { BaseAgent } from '../base-agent.js'

export class ReporterAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('Writing report...')
    const report = await this.complete([
      { role: 'user', content: `Write a concise summary report of the following pipeline output:\n\n${task}` },
    ])
    this.addLog('Report done.')
    this.setStatus('done')
    return report
  }
}
