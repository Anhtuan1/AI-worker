import { Command } from 'commander'
import chalk from 'chalk'
import { buildAgentsForPreset } from '@ai-worker/agent-runtime'
import type { POAgent } from '@ai-worker/agent-runtime'

export function askPoCommand(): Command {
  return new Command('ask-po')
    .description('Ask the PO agent a question about the project')
    .argument('<question>', 'Question to ask')
    .action(async (question: string) => {
      console.log(chalk.magenta('\n🎯 Asking PO...\n'))
      const agents = buildAgentsForPreset('full')
      const po = agents.find((a): a is POAgent => a.config.id === 'po') as POAgent | undefined
      if (!po) {
        console.error(chalk.red('PO agent not available'))
        process.exit(1)
      }
      const answer = await po.answerQuery(question)
      console.log(chalk.white('\n📋 PO says:\n'))
      console.log(answer)
    })
}
