import { Command } from 'commander'
import chalk from 'chalk'
import { join } from 'path'
import { createInterface } from 'readline'
import { listTradePacks, chooseModels, PROVIDER_MODELS } from '@ai-worker/agent-runtime'
import type { ModelTier, TradePack } from '@ai-worker/shared'
import { readCompany, writeCompany, projectTradesDir } from '../company.js'
import { statusBadge } from './trades.js'

interface InitOpts {
  trade?: string
  provider?: string
  reasoning?: string
  fast?: string
  yes?: boolean
}

/** First-run setup: pick the trade(s) this company works in, pick the AI, write the agent team. */
export function initCommand(): Command {
  return new Command('init')
    .description('Choose your trade(s) — software, design, video, accounting, finance… — and create the matching agents')
    .option('-t, --trade <ids>', 'Comma list of trade ids (skips the question)')
    .option('-p, --provider <name>', 'ai-proxy | anthropic | openai | google | ollama (skips the question)')
    .option('--reasoning <model>', 'Model for planning/production agents')
    .option('--fast <model>', 'Model for reviewers')
    .option('-y, --yes', 'Accept defaults for anything not given')
    .action(async (opts: InitOpts) => {
      const configDir = join(process.cwd(), '.ai-worker')
      const packs = listTradePacks([projectTradesDir(configDir)])
      const ask = opts.yes ? null : prompt()

      console.log(chalk.green.bold('\n⚡ AI-Worker — thiết lập công ty / company setup\n'))
      const existing = readCompany(configDir)
      if (existing) console.log(chalk.gray(`Current: ${existing.trades.join(', ')} (default ${existing.defaultTrade}). Agent files you edited are kept.\n`))

      // 1. Trades
      let chosen: TradePack[]
      if (opts.trade) {
        const ids = opts.trade.split(',').map((s) => s.trim()).filter(Boolean)
        chosen = ids.map((id) => {
          const p = packs.find((x) => x.id === id)
          if (!p) throw new Error(`Unknown trade "${id}". Available: ${packs.map((x) => x.id).join(', ')}`)
          return p
        })
      } else {
        console.log(chalk.bold('1. Bạn làm lĩnh vực nào? / Which trade(s)?\n'))
        packs.forEach((p, i) => {
          console.log(`  ${chalk.cyan(String(i + 1).padStart(2))}. ${statusBadge(p)} ${chalk.bold(p.name_vi)} ${chalk.gray(`(${p.name})`)}`)
          console.log(chalk.gray(`        ${p.description_vi}`))
        })
        console.log(chalk.gray('\n  preview = tạo bản nháp; công cụ quyết định của ngành chưa có (xem "ai-worker trades show <id>")'))
        const answer = ask ? await ask('\n  Chọn số, cách nhau bởi dấu phẩy [1]: ') : '1'
        const nums = (answer.trim() || '1').split(',').map((s) => parseInt(s.trim(), 10) - 1)
        chosen = [...new Set(nums.filter((n) => n >= 0 && n < packs.length))].map((n) => packs[n])
        if (!chosen.length) chosen = [packs[0]]
      }

      // 2. AI
      const choices = chooseModels()
      let pick = choices[0]
      if (opts.provider) {
        const models = PROVIDER_MODELS[opts.provider]
        if (!models) throw new Error(`Unknown provider "${opts.provider}". Use: ${Object.keys(PROVIDER_MODELS).join(', ')}`)
        pick = choices.find((c) => c.provider === opts.provider) ?? { provider: opts.provider, models, reason: '--provider' }
      } else if (ask && choices.length > 1) {
        console.log(chalk.bold('\n2. Dùng AI nào? / Which AI?\n'))
        choices.forEach((c, i) => console.log(`  ${chalk.cyan(String(i + 1).padStart(2))}. ${c.provider.padEnd(10)} ${chalk.gray(`${c.models.reasoning} / ${c.models.fast} — ${c.reason}`)}`))
        const n = parseInt((await ask(`\n  Chọn số [1]: `)).trim() || '1', 10) - 1
        pick = choices[n] ?? choices[0]
      }
      const models: Record<ModelTier, string> = {
        reasoning: opts.reasoning ?? pick.models.reasoning,
        fast: opts.fast ?? pick.models.fast,
      }
      if (pick.provider === 'ollama' && !opts.provider) {
        console.log(chalk.yellow('\n  No API key or AI proxy found in .env — using local Ollama. Set AI_PROXY_BASE_URL to use your proxy, then run init again.'))
      }

      // 3. Default trade
      let defaultTrade = chosen[0].id
      if (ask && chosen.length > 1) {
        const a = (await ask(`\n3. Ngành mặc định khi chạy "ai-worker start" [${defaultTrade}]: `)).trim()
        if (chosen.some((p) => p.id === a)) defaultTrade = a
      }
      ask?.close()

      const { created, kept } = writeCompany(configDir, chosen, defaultTrade, models)

      console.log(chalk.green.bold('\n✓ Đã tạo đội agent / Team created\n'))
      for (const p of chosen) {
        console.log(`  ${statusBadge(p)} ${chalk.bold(p.name_vi)}: ${p.pipeline.map((id) => p.agents.find((a) => a.id === id)!.emoji + ' ' + id).join(' → ')}`)
        if (p.status === 'preview') console.log(chalk.yellow(`           chưa có: ${p.missingHands.join(', ')}`))
      }
      console.log(chalk.gray(`\n  Models: reasoning=${models.reasoning} · fast=${models.fast}`))
      console.log(chalk.gray(`  Files: .ai-worker/company.json, .ai-worker/agents/ (${created.length} new${kept.length ? `, ${kept.length} kept` : ''}), .ai-worker/rules/business.json`))
      const first = chosen.find((p) => p.id === defaultTrade)!
      console.log(chalk.bold('\n  Chạy thử / Try:'))
      console.log(chalk.cyan(`    ai-worker start --task "${first.starterTasks[0] ?? 'Describe your task'}"`))
      console.log(chalk.gray('    (other trades: --trade <id>; models per agent: edit .ai-worker/agents/<id>.json)\n'))
    })
}

function prompt() {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const fn = (q: string) => new Promise<string>((res) => rl.question(q, res))
  return Object.assign(fn, { close: () => rl.close() })
}
