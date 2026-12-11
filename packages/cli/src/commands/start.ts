// packages/cli/src/commands/start.ts
import { Command } from 'commander'
import chalk from 'chalk'
import ora from 'ora'
import { PipelineEngine } from '@ai-worker/pipeline-engine'
import { createDashboardServer } from '@ai-worker/dashboard-server'
import type { PresetName, AgentId } from '@ai-worker/shared'
import { ProjectRegistry } from '../projects.js'
import { join, resolve } from 'path'
import { fileURLToPath } from 'url'
import { existsSync } from 'fs'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export function startCommand(): Command {
  return new Command('start')
    .description('Start a pipeline (opens web dashboard automatically)')
    .option('-p, --preset <preset>', 'Preset: dev|report|video|full|custom', 'dev')
    .option('-t, --task <task>', 'Task description')
    .option('--project <name>', 'Project to run pipeline in (uses active project if not set)')
    .option('--port <port>', 'Dashboard server port', '4000')
    .option('--no-browser', 'Do not open browser automatically')
    .action(async (opts: { preset: PresetName; task?: string; project?: string; port: string; browser: boolean }) => {
      // Resolve project config dir
      const registry = new ProjectRegistry()
      if (opts.project) {
        try { registry.setCurrent(opts.project) } catch { /* project not found, use cwd */ }
      }
      const current = registry.getCurrent()
      const configDir = current ? join(current.path, '.ai-worker') : join(process.cwd(), '.ai-worker')

      if (current) {
        console.log(chalk.gray(`Project: ${current.name} (${current.path})`))
      }

      const task = opts.task ?? (await promptForTask())
      const port = parseInt(opts.port)

      const engine = new PipelineEngine()

      // Start dashboard server
      // Look for built dashboard in <package-root>/../../dashboard/dist
      const dashboardDist = resolve(__dirname, '..', '..', '..', '..', 'dashboard', 'dist')
      const staticDir = existsSync(dashboardDist) ? dashboardDist : undefined
      const dashboard = createDashboardServer(engine, port, staticDir)

      console.log(chalk.green(`\n⚡ AI-Worker starting — preset: ${opts.preset}`))
      console.log(chalk.cyan(`📊 Dashboard: ${dashboard.url}\n`))

      // Open browser
      if (opts.browser) {
        const { default: open } = await import('open')
        await open(dashboard.url)
      }

      // Wire CLI log output
      engine.on('log', ({ agentId, line }: { agentId: AgentId; line: string }) => {
        let colored: string
        switch (agentId) {
          case 'pm':       colored = chalk.green(`[${agentId}] ${line}`); break
          case 'po':       colored = chalk.magenta(`[${agentId}] ${line}`); break
          case 'planner':  colored = chalk.cyan(`[${agentId}] ${line}`); break
          case 'coder':    colored = chalk.blue(`[${agentId}] ${line}`); break
          case 'reviewer': colored = chalk.yellow(`[${agentId}] ${line}`); break
          default:         colored = chalk.white(`[${agentId}] ${line}`)
        }
        process.stdout.write(colored + '\n')
      })

      const spinner = ora('Pipeline running...').start()

      engine.on('done', () => {
        spinner.succeed(chalk.green('Pipeline complete!'))
        console.log(chalk.gray(`Dashboard still running at ${dashboard.url} — Ctrl+C to exit`))
      })

      engine.on('error', ({ agentId, error }: { agentId: string; error: string }) => {
        spinner.fail(chalk.red(`Failed at ${agentId}: ${error}`))
        dashboard.close()
        process.exit(1)
      })

      // Handle Ctrl+C
      process.on('SIGINT', () => {
        dashboard.close()
        process.exit(0)
      })

      try {
        await engine.start({ preset: opts.preset, task, configDir })
      } catch {
        dashboard.close()
        process.exit(1)
      }

      // Keep process alive so dashboard remains accessible
      await new Promise(() => {})
    })
}

async function promptForTask(): Promise<string> {
  const { createInterface } = await import('readline')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    rl.question(chalk.cyan('📝 Task description: '), (answer) => {
      rl.close()
      resolve(answer)
    })
  })
}
