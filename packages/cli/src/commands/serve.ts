import { Command } from 'commander'
import chalk from 'chalk'
import { PipelineEngine } from '@ai-worker/pipeline-engine'
import { createDashboardServer } from '@ai-worker/dashboard-server'
import { integrationStatus } from '@ai-worker/mcp-server'
import { findDashboardDist } from '../dashboard-dist.js'

/** Long-running dashboard + webhook receiver, without starting a pipeline. */
export function serveCommand(): Command {
  return new Command('serve')
    .description('Run the dashboard and the GitHub/Jira/Figma webhook receiver without a pipeline')
    .option('--port <port>', 'Port', '4000')
    .action((opts: { port: string }) => {
      const port = parseInt(opts.port)
      const server = createDashboardServer(new PipelineEngine(), port, findDashboardDist())

      console.log(chalk.green(`\n⚡ AI-Worker server on ${server.url}`))
      console.log(chalk.gray('Webhook endpoints:'))
      for (const i of integrationStatus()) {
        if (i.id === 'slack') continue
        const state = i.webhookSecured ? chalk.green('ready') : chalk.yellow('secret not set — requests rejected')
        console.log(`  POST ${server.url}/webhooks/${i.id}  ${state}`)
      }
      console.log(chalk.gray('\nCtrl+C to stop.'))
      process.on('SIGINT', () => { server.close(); process.exit(0) })
    })
}
