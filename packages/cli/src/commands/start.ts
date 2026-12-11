import { Command } from 'commander'
import chalk from 'chalk'
import ora from 'ora'
import { PipelineEngine } from '@ai-worker/pipeline-engine'
import type { PresetName, AgentId } from '@ai-worker/shared'
import { ProjectRegistry } from '../projects.js'
import { join } from 'path'

export function startCommand(): Command {
  return new Command('start')
    .description('Start a pipeline')
    .option('-p, --preset <preset>', 'Preset: dev|report|video|full|custom', 'dev')
    .option('-t, --task <task>', 'Task description')
    .option('--project <name>', 'Project to run pipeline in (uses active project if not set)')
    .action(async (opts: { preset: PresetName; task?: string; project?: string }) => {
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

      console.log(chalk.green(`\n⚡ AI-Worker starting — preset: ${opts.preset}\n`))

      const engine = new PipelineEngine()

      engine.on('log', ({ agentId, line }: { agentId: AgentId; line: string }) => {
        const colors: Partial<Record<AgentId, typeof chalk>> = {
          pm: chalk.green, po: chalk.magenta,
          planner: chalk.cyan, coder: chalk.blue,
          reviewer: chalk.yellow, reporter: chalk.white,
        }
        const color = (colors[agentId] ?? chalk.white) as typeof chalk
        console.log(color(`[${agentId}] ${line}`))
      })

      engine.on('agentStatus', ({ agentId, status }: { agentId: AgentId; status: string }) => {
        const icon = status === 'running' ? '▶' : status === 'done' ? '✓' : status === 'error' ? '✗' : '○'
        console.log(chalk.gray(`  ${icon} ${agentId}: ${status}`))
      })

      const spinner = ora('Pipeline running...').start()

      engine.on('done', ({ outputs }: { outputs: Record<string, string> }) => {
        spinner.succeed(chalk.green('Pipeline complete!'))
        console.log(chalk.bold('\n📋 Final output:'))
        const lastAgent = Object.keys(outputs).pop()
        if (lastAgent) console.log(outputs[lastAgent])
      })

      engine.on('error', ({ agentId, error }: { agentId: string; error: string }) => {
        spinner.fail(chalk.red(`Pipeline failed at ${agentId}: ${error}`))
        process.exit(1)
      })

      try {
        await engine.start({ preset: opts.preset, task, configDir })
      } catch {
        process.exit(1)
      }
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
