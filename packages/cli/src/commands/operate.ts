import { Command } from 'commander'
import chalk from 'chalk'
import { join } from 'path'
import { createInterface } from 'readline'
import { WindowsDriver, APPS, GENERIC_APP, TERMINAL_APP, findApp, operate, supportsImages } from '@ai-worker/agent-runtime'
import { handleQuestionAsk } from '@ai-worker/mcp-server'
import { DB_PATH } from '@ai-worker/shared'
import { readCompany } from '../company.js'

export function windowsCommand(): Command {
  return new Command('windows')
    .description('List open windows the screen-control hand can bind to')
    .action(async () => {
      const d = new WindowsDriver()
      try {
        const wins = await d.listWindows()
        console.log()
        for (const w of wins.sort((a, b) => b.w * b.h - a.w * a.h)) {
          const app = APPS.find((a) => a.match.test(w.title) || a.match.test(w.process))
          console.log(`  ${(app ? chalk.green(app.id) : chalk.gray('—')).padEnd(20)} ${w.process.padEnd(18)} ${String(w.w + 'x' + w.h).padEnd(10)} ${w.title.slice(0, 70)}`)
        }
        console.log(chalk.gray('\n  Known apps: ' + APPS.map((a) => a.id).join(', ') + ' · or --window "<part of title>"\n'))
      } finally { d.close() }
    })
}

export function operateCommand(): Command {
  return new Command('operate')
    .description('Let an agent control the screen of one app window (Figma, CapCut, Canva, …) to reach a goal')
    .requiredOption('-g, --goal <text>', 'What to do, e.g. "Duplicate the Login frame and change the button text to Đăng nhập"')
    .option('-a, --app <id>', `App profile: ${[...APPS, TERMINAL_APP].map((a) => a.id).join("|")}`)
    .option('-w, --window <title>', 'Bind to a window whose title contains this text')
    .option('-m, --model <model>', 'Vision model (default: reasoning model from init, else claude-cli/sonnet)')
    .option('--max-actions <n>', 'Stop after this many actions', '30')
    .option('--dry-run', 'Look and plan the first action without touching mouse or keyboard')
    .option('--confirm', 'Ask before every action')
    .action(async (opts: { goal: string; app?: string; window?: string; model?: string; maxActions: string; dryRun?: boolean; confirm?: boolean }) => {
      const app = opts.app ? findApp(opts.app) : GENERIC_APP
      if (!app) { console.error(chalk.red(`Unknown app "${opts.app}". Known: ${[...APPS, TERMINAL_APP].map((a) => a.id).join(", ")}`)); process.exitCode = 1; return }
      if (!opts.app && !opts.window) { console.error(chalk.red('Give --app or --window')); process.exitCode = 1; return }

      const company = readCompany(join(process.cwd(), '.ai-worker'))
      const fromInit = company?.models.reasoning
      const model = opts.model ?? (fromInit && supportsImages(fromInit) ? fromInit : 'claude-cli/sonnet')
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
      const outputDir = join(process.cwd(), 'output', `${stamp}-operate-${app.id}`)
      const windowTitle = opts.window ? new RegExp(opts.window.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : undefined

      console.log(chalk.green.bold(`\n🖱️  Screen control — ${app.name}`))
      console.log(chalk.gray(`   Goal: ${opts.goal}`))
      console.log(chalk.gray(`   Model: ${model} · max ${opts.maxActions} actions${opts.dryRun ? ' · DRY RUN' : ''}`))
      if (!opts.dryRun) {
        console.log(chalk.yellow(`   Move the mouse at any time to take back control, or create ${join(DB_PATH, 'STOP')}.`))
        for (let s = 3; s > 0; s--) { process.stdout.write(chalk.yellow(`   Starting in ${s}…\r`)); await new Promise((r) => setTimeout(r, 1000)) }
        console.log()
      }

      const rl = opts.confirm ? createInterface({ input: process.stdin, output: process.stdout }) : undefined
      const driver = new WindowsDriver()
      try {
        const r = await operate({
          goal: opts.goal, app, model, driver, outputDir, windowTitle,
          maxActions: parseInt(opts.maxActions) || 30,
          dryRun: opts.dryRun,
          confirm: rl ? (s) => new Promise((res) => rl.question(chalk.cyan(`   Do ${s}? [Y/n] `), (a) => res(!/^n/i.test(a.trim())))) : undefined,
          onLog: (l) => console.log('   ' + l),
        })
        const color = r.status === 'done' ? chalk.green : r.status === 'needs_input' ? chalk.yellow : r.status === 'dry_run' ? chalk.cyan : chalk.red
        console.log(color(`\n   ${r.status.toUpperCase()}: ${r.summary}`))
        if (r.question) {
          const q = handleQuestionAsk({ agentId: `operator-${app.id}`, question: r.question, context: opts.goal, priority: 'high' })
          console.log(chalk.yellow(`   Question queued (${q.id.slice(0, 8)}) — answer with: ai-worker answer`))
        }
        console.log(chalk.gray(`   Log + screenshots: ${r.outputDir}\n`))
        if (r.status === 'error') process.exitCode = 1
      } finally {
        rl?.close()
        driver.close()
      }
    })
}
