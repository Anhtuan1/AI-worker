import { Command } from 'commander'
import chalk from 'chalk'
import { join, resolve } from 'path'
import { existsSync, readFileSync } from 'fs'
import { listTradePacks, getTradePack, validateTradePack } from '@ai-worker/agent-runtime'
import type { TradePack } from '@ai-worker/shared'
import { projectTradesDir } from '../company.js'

const configDir = () => join(process.cwd(), '.ai-worker')

export const statusBadge = (p: TradePack) =>
  p.status === 'ready' ? chalk.green('ready  ') : chalk.yellow('preview')

export function tradesCommand(): Command {
  const cmd = new Command('trades').description('List the trade packs (software, design, video, accounting, finance…)')

  cmd.command('list', { isDefault: true })
    .description('List available trades')
    .action(() => {
      console.log()
      for (const p of listTradePacks([projectTradesDir(configDir())])) {
        console.log(` ${statusBadge(p)}  ${chalk.bold(p.id.padEnd(11))} ${p.name_vi} ${chalk.gray(`(${p.name})`)}`)
        console.log(chalk.gray(`            ${p.pipeline.map((id) => p.agents.find((a) => a.id === id)!.emoji + ' ' + id).join(' → ')}`))
      }
      console.log(chalk.gray('\nDetails: ai-worker trades show <id> · Set up: ai-worker init'))
    })

  cmd.command('show <id>')
    .description('Show one trade: agents, deliverable, checks, human gates')
    .action((id: string) => {
      try { printTrade(getTradePack(id, [projectTradesDir(configDir())])) }
      catch (e) { console.error(chalk.red((e as Error).message)); process.exitCode = 1 }
    })

  cmd.command('validate <dir>')
    .description('Validate a trade pack folder (trade.json + agents/*.md)')
    .action((dir: string) => {
      const f = join(resolve(dir), 'trade.json')
      if (!existsSync(f)) { console.error(chalk.red(`${f} not found`)); process.exitCode = 1; return }
      const errs = validateTradePack(JSON.parse(readFileSync(f, 'utf8')))
      for (const e of errs) console.log(chalk.red(`✗ ${e}`))
      if (errs.length) process.exitCode = 1
      else console.log(chalk.green('✓ valid trade pack'))
    })

  return cmd
}

export function printTrade(p: TradePack): void {
  console.log(`\n ${chalk.bold(p.name_vi)} ${chalk.gray(`— ${p.name} · ${p.id} · ${p.company}`)}  ${statusBadge(p)}`)
  console.log(`\n ${p.description_vi}`)
  console.log(chalk.gray(` ${p.description}`))
  console.log(`\n ${chalk.bold('Deliverable:')} ${p.deliverable}`)
  if (p.missingHands.length) console.log(` ${chalk.yellow('Not built yet:')} ${p.missingHands.join(', ')}`)
  console.log(`\n ${chalk.bold('Agents')}`)
  for (const id of p.pipeline) {
    const a = p.agents.find((x) => x.id === id)!
    console.log(`   ${a.emoji} ${a.name.padEnd(20)} ${chalk.gray(a.tier.padEnd(9))} ${a.role}`)
  }
  if (p.checks.length) console.log(`\n ${chalk.bold('Machine checks:')} ${p.checks.map((c) => c.id + (c.files ? ` (${c.files})` : '')).join(', ')}`)
  console.log(`\n ${chalk.bold('Waits for you:')}`)
  for (const g of p.humanGates) console.log(`   • ${g}`)
  if (p.starterTasks.length) {
    console.log(`\n ${chalk.bold('Try:')}`)
    for (const t of p.starterTasks) console.log(chalk.cyan(`   ai-worker start --trade ${p.id} --task "${t}"`))
  }
  console.log()
}
