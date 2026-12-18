// packages/cli/src/commands/start.ts
import { Command } from 'commander'
import chalk from 'chalk'
import ora from 'ora'
import { PipelineEngine } from '@ai-worker/pipeline-engine'
import { createDashboardServer } from '@ai-worker/dashboard-server'
import type { PresetName, AgentId } from '@ai-worker/shared'
import { ProjectRegistry } from '../projects.js'
import { join } from 'path'
import { existsSync } from 'fs'
import { findDashboardDist } from '../dashboard-dist.js'
import { getTradePack } from '@ai-worker/agent-runtime'
import { readCompany, readAgentOverrides, projectTradesDir, withTradeSkills } from '../company.js'
import { recordSession } from '../agent-learning.js'

export function startCommand(): Command {
  return new Command('start')
    .description('Start a pipeline (opens web dashboard automatically)')
    .option('-p, --preset <preset>', 'Legacy preset: dev|report|video|full|custom')
    .option('--trade <id>', 'Trade pack: software|design|video|content|accounting|finance|consulting (default: from ai-worker init)')
    .option('-t, --task <task>', 'Task description')
    .option('--project <name>', 'Project to run pipeline in (uses active project if not set)')
    .option('--port <port>', 'Dashboard server port', '4000')
    .option('--no-browser', 'Do not open browser automatically')
    .option('--exit', 'Exit when the run finishes (for scheduled runs) instead of keeping the dashboard open')
    .action(async (opts: { preset?: PresetName; trade?: string; task?: string; project?: string; port: string; browser: boolean; exit?: boolean }) => {
      // Resolve project config dir
      const registry = new ProjectRegistry()
      if (opts.project) {
        try { registry.setCurrent(opts.project) } catch { /* project not found, use cwd */ }
      }
      // A folder with its own .ai-worker/ wins over the active project unless --project is given
      const current = !opts.project && existsSync(join(process.cwd(), '.ai-worker')) ? null : registry.getCurrent()
      const configDir = current ? join(current.path, '.ai-worker') : join(process.cwd(), '.ai-worker')

      if (current) {
        console.log(chalk.gray(`Project: ${current.name} (${current.path})`))
      }

      // Trade mode: --trade, or the default trade chosen at `ai-worker init` when no --preset is given
      const company = readCompany(configDir)
      const tradeId = opts.trade ?? (opts.preset ? undefined : company?.defaultTrade)
      const pack = tradeId ? getTradePack(tradeId, [projectTradesDir(configDir)]) : undefined
      if (!pack && !opts.preset && !company) {
        console.log(chalk.gray('Tip: run "ai-worker init" to pick your trade (software, design, video, accounting, finance…). Using preset dev.'))
      }
      if (pack?.status === 'preview') {
        console.log(chalk.yellow(`Preview trade: produces drafts. Not built yet: ${pack.missingHands.join(', ')}`))
      }

      const task = opts.task ?? (await promptForTask())
      const port = parseInt(opts.port)

      const engine = new PipelineEngine()

      // Start dashboard server
      // Look for built dashboard in <package-root>/../../dashboard/dist
      const staticDir = findDashboardDist()
      const dashboard = createDashboardServer(engine, port, staticDir)

      console.log(chalk.green(`\n⚡ AI-Worker starting — ${pack ? `trade: ${pack.name} (${pack.id})` : `preset: ${opts.preset ?? 'dev'}`}`))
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

      engine.on('error', ({ agentId, error, outputDir }: { agentId: string; error: string; outputDir?: string }) => {
        spinner.fail(chalk.red(`Failed at ${agentId}: ${error}`))
        if (outputDir) console.log(chalk.gray(`Partial work: ${outputDir}`))
        if (/fetch failed|ECONNREFUSED|API key|apiKey|authentication/i.test(error)) {
          console.log(chalk.yellow('No AI reachable. Set AI_PROXY_BASE_URL (or an API key) in .env, then: ai-worker check-ai'))
        }
        dashboard.close()
        process.exit(1)
      })

      // Handle Ctrl+C
      process.on('SIGINT', () => {
        dashboard.close()
        process.exit(0)
      })

      try {
        if (pack) {
          const models = company?.models ?? { reasoning: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5' }
          const result = await engine.startTrade({ pack, task, configDir, models, overrides: withTradeSkills(pack, readAgentOverrides(configDir, pack.pipeline), configDir), route: true })
          const failed = result.checks.filter((c) => c.status === 'fail')
          let learned = ''
          try {
            const team = pack.pipeline.map((id) => {
              const spec = pack.agents.find((a) => a.id === id)
              return { id, name: spec?.name ?? id }
            })
            learned = recordSession(configDir, { task, verdict: result.verdict, outputDir: result.outputDir, outputs: result.outputs, team }) ?? ''
          } catch { /* learning never fails a finished run */ }
          console.log(chalk.bold(`
📁 ${result.outputDir}`))
          console.log(`   Verdict: ${result.verdict === 'approved' ? chalk.green('approved') : result.verdict === 'rejected' ? chalk.red('rejected') : chalk.gray(result.verdict)}` +
            `   Checks: ${failed.length ? chalk.red(`${failed.length} failed`) : chalk.green('pass')}   See SUMMARY.md` +
            (learned ? chalk.gray(`\n   ${learned}`) : ''))
        } else {
          await engine.start({ preset: opts.preset ?? 'dev', task, configDir })
        }
      } catch {
        dashboard.close()
        process.exit(1)
      }

      if (opts.exit) { dashboard.close(); process.exit(0) }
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
