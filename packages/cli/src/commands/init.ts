import { Command } from 'commander'
import chalk from 'chalk'
import { join } from 'path'
import { createInterface } from 'readline'
import { listTradePacks, chooseModels, PROVIDER_MODELS, PROVIDERS, providerAvailability } from '@ai-worker/agent-runtime'
import { existsSync, readFileSync, writeFileSync } from 'fs'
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
    .option('-p, --provider <name>', 'claude-cli | grok-cli | xai | deepseek | ai-proxy | anthropic | openai | google | ollama (skips the question)')
    .option('--reasoning <model>', 'Model for planning/production agents')
    .option('--fast <model>', 'Model for reviewers')
    .option('-y, --yes', 'Accept defaults for anything not given')
    .action(async (opts: InitOpts) => {
      const configDir = join(process.cwd(), '.ai-worker')
      const packs = listTradePacks([projectTradesDir(configDir)])
      const ask = opts.yes ? null : prompt()

      console.log(chalk.green.bold('\n⚡ AI-Worker — company setup\n'))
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
        console.log(chalk.bold('1. Which trade(s)?\n'))
        packs.forEach((p, i) => {
          console.log(`  ${chalk.cyan(String(i + 1).padStart(2))}. ${statusBadge(p)} ${chalk.bold(p.name)}`)
          console.log(chalk.gray(`        ${p.description}`))
        })
        console.log(chalk.gray('\n  preview = produces drafts; the trade\'s decision tools are not built yet (see "ai-worker trades show <id>")'))
        const answer = ask ? await ask('\n  Pick numbers, comma-separated [1]: ') : '1'
        const nums = (answer.trim() || '1').split(',').map((s) => parseInt(s.trim(), 10) - 1)
        chosen = [...new Set(nums.filter((n) => n >= 0 && n < packs.length))].map((n) => packs[n])
        if (!chosen.length) chosen = [packs[0]]
      }

      // 2. AI — manual: one model for producers (reasoning), one for reviewers (fast), optional per agent
      const avail = providerAvailability()
      const choices = chooseModels()
      let models: Record<ModelTier, string> = { ...(choices[0]?.models ?? PROVIDER_MODELS.ollama) }
      const perAgent: Record<string, string> = {}
      if (opts.provider) {
        const m = PROVIDER_MODELS[opts.provider]
        if (!m) throw new Error(`Unknown provider "${opts.provider}". Use: ${Object.keys(PROVIDER_MODELS).join(', ')}`)
        models = { ...m }
      } else if (ask) {
        console.log(chalk.bold('\n2. Choose the AI\n'))
        PROVIDERS.forEach((p, i) => {
          const mark = avail[p.id] ? chalk.green('✓') : chalk.gray('✗')
          const need = avail[p.id] ? '' : chalk.gray(` — needs ${p.needs.join(', ')}`)
          console.log(`  ${chalk.cyan(String(i + 1).padStart(2))}. ${mark} ${p.label} ${chalk.gray(`[${p.cost}${p.vision ? '' : ', no images'}]`)}${need}`)
        })
        const recommended = PROVIDERS.findIndex((p) => p.id === choices[0]?.provider) + 1 || 1
        models.reasoning = await pickModel(ask, 'Planning & producing agents (reasoning)', recommended, 'reasoning')
        models.fast = await pickModel(ask, 'Review & light-work agents (fast)', recommended, 'fast')

        for (const model of [models.reasoning, models.fast]) await ensureCredentials(ask, model)

        if (/^y/i.test((await ask(chalk.bold('\n  Choose a model per agent? [y/N]: '))).trim())) {
          for (const p of chosen) for (const id of p.pipeline) {
            const a = p.agents.find((x) => x.id === id)!
            const def = models[a.tier]
            const v = (await ask(`    ${a.emoji} ${p.id}/${id} [${def}]: `)).trim()
            if (v && v !== def) { perAgent[id] = v; await ensureCredentials(ask, v) }
          }
        }
      }
      if (opts.reasoning) models.reasoning = opts.reasoning
      if (opts.fast) models.fast = opts.fast
      if (models.reasoning.startsWith('ollama/') && !opts.provider && !ask) {
        console.log(chalk.yellow('\n  No AI found in .env and no Claude CLI — using local Ollama. Re-run init to choose manually.'))
      }

      // 3. Default trade
      let defaultTrade = chosen[0].id
      if (ask && chosen.length > 1) {
        const a = (await ask(`\n3. Default trade when running "ai-worker start" [${defaultTrade}]: `)).trim()
        if (chosen.some((p) => p.id === a)) defaultTrade = a
      }
      ask?.close()

      const { created, kept } = writeCompany(configDir, chosen, defaultTrade, models, perAgent)

      console.log(chalk.green.bold('\n✓ Team created\n'))
      for (const p of chosen) {
        console.log(`  ${statusBadge(p)} ${chalk.bold(p.name)}: ${p.pipeline.map((id) => p.agents.find((a) => a.id === id)!.emoji + ' ' + id).join(' → ')}`)
        if (p.status === 'preview') console.log(chalk.yellow(`           missing: ${p.missingHands.join(', ')}`))
      }
      console.log(chalk.gray(`\n  Models: reasoning=${models.reasoning} · fast=${models.fast}`))
      console.log(chalk.gray(`  Files: .ai-worker/company.json, .ai-worker/agents/ (${created.length} new${kept.length ? `, ${kept.length} kept` : ''}), .ai-worker/rules/business.json`))
      const first = chosen.find((p) => p.id === defaultTrade)!
      console.log(chalk.bold('\n  Try:'))
      console.log(chalk.cyan(`    ai-worker start --task "${first.starterTasks[0] ?? 'Describe your task'}"`))
      console.log(chalk.gray('    (other trades: --trade <id>; models per agent: edit .ai-worker/agents/<id>.json)\n'))
    })
}

type Ask = ((q: string) => Promise<string>) & { close(): void }

/** Pick a provider by number (Enter = recommended), then one of its models, or type any model id. */
async function pickModel(ask: Ask, label: string, recommended: number, tier: ModelTier): Promise<string> {
  const a = (await ask(`\n  ${chalk.bold(label)} — provider number or model name [${recommended}]: `)).trim()
  if (a && !/^\d+$/.test(a)) return a
  const p = PROVIDERS[(parseInt(a || String(recommended), 10) || recommended) - 1] ?? PROVIDERS[recommended - 1]
  const options = [...new Set([p.models[tier], p.models.reasoning, p.models.fast, ...p.more])]
  if (options.length === 1) return options[0]
  options.forEach((m, i) => console.log(`     ${chalk.cyan(String(i + 1))}. ${m}${i === 0 ? chalk.gray(' (suggested)') : ''}`))
  const n = parseInt((await ask('     Model [1]: ')).trim() || '1', 10) - 1
  return options[n] ?? options[0]
}

/** DeepSeek and Grok need a key: offer to save it into .env (never printed back). */
async function ensureCredentials(ask: Ask, model: string): Promise<void> {
  const envName = model.startsWith('deepseek') ? 'DEEPSEEK_API_KEY'
    : model.startsWith('grok') && !model.startsWith('grok-cli') ? 'XAI_API_KEY' : ''
  if (!envName) return
  const v = process.env[envName]
  if (v && !/^your_/.test(v)) return
  const key = (await ask(chalk.yellow(`     ${envName} is not set. Paste a key to save it to .env (Enter to skip): `))).trim()
  if (!key) return
  const envFile = join(process.cwd(), '.env')
  const cur = existsSync(envFile) ? readFileSync(envFile, 'utf8') : ''
  const line = new RegExp(`^${envName}=.*$`, 'm')
  const next = line.test(cur) ? cur.replace(line, `${envName}=${key}`) : `${cur.replace(/\n?$/, '\n')}${envName}=${key}\n`
  writeFileSync(envFile, next)
  process.env[envName] = key
  console.log(chalk.green('     ✓ Saved to .env'))
}

function prompt() {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const fn = (q: string) => new Promise<string>((res) => rl.question(q, res))
  return Object.assign(fn, { close: () => rl.close() })
}
