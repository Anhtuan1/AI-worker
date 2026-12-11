import { Command } from 'commander'
import chalk from 'chalk'
import { buildAgentsForPreset } from '@ai-worker/agent-runtime'

export function agentsCommand(): Command {
  const cmd = new Command('agents').description('Manage agents')

  cmd
    .command('list')
    .description('List all available agents')
    .action(() => {
      const agents = buildAgentsForPreset('full')
      console.log(chalk.bold('\n Available agents:\n'))
      for (const agent of agents) {
        console.log(
          `  ${agent.config.emoji} ${chalk.bold(agent.config.name.padEnd(10))} ` +
          `${chalk.gray(agent.config.model.padEnd(22))} ${chalk.dim(agent.config.role.slice(0, 50))}`
        )
      }
      console.log()
    })

  return cmd
}
