import type { AgentConfig, ModelTier, ProviderName, TradePack } from '@ai-worker/shared'
import { BaseAgent } from '../base-agent.js'
import { agentInstructions } from './registry.js'

const FILE_CONVENTION = [
  'Deliver files as fenced blocks whose info string is file:<relative path>, for example:',
  '```file:notes/summary.md',
  '…content…',
  '```',
  'Everything outside such blocks is your working note for the next agent.',
  'To withdraw a file you delivered in an earlier round, list its path in a ```drop block (one path per line). It only removes it from this delivery, never from the project.',
].join('\n')

/** Generic agent for trade packs: its behaviour comes from the pack, not from a class per role. */
export class TradeAgent extends BaseAgent {
  async run(input: string): Promise<string> {
    this.setStatus('running')
    this.addLog(`${this.config.name}: working…`)
    const out = await this.complete([{ role: 'user', content: input }], this.cliCall)
    this.addLog(`${this.config.name}: done (${out.length} chars)`)
    this.setStatus('done')
    return out
  }
}

export function providerOf(model: string): ProviderName {
  if (model.startsWith('claude-cli/')) return 'claude-cli'
  if (model.startsWith('claude')) return 'anthropic'
  if (model === 'grok-cli' || model.startsWith('grok-cli/')) return 'grok-cli'
  if (model === 'codex-cli' || model.startsWith('codex-cli/')) return 'codex-cli'
  if (model.startsWith('deepseek')) return 'deepseek'
  if (model.startsWith('grok')) return 'xai'
  if (model.startsWith('gemini')) return 'google'
  if (model.startsWith('ollama/')) return 'ollama'
  return 'openai'
}

/** Resolved configs for every agent in the pack's pipeline. Overrides come from .ai-worker/agents/<id>.json. */
export function tradeAgentConfigs(
  pack: TradePack,
  models: Record<ModelTier, string>,
  overrides: Record<string, Partial<AgentConfig>> = {}
): AgentConfig[] {
  return pack.pipeline.map((id) => {
    const spec = pack.agents.find((a) => a.id === id)!
    const model = models[spec.tier]
    const base: AgentConfig = {
      id: spec.id,
      name: spec.name,
      emoji: spec.emoji,
      role: spec.role,
      model,
      provider: providerOf(model),
      tools: spec.tools,
      hands: spec.hands,
      color: spec.color,
      maxRetries: spec.maxRetries ?? 2,
      trade: pack.id,
      receivesChecks: spec.receivesChecks ?? false,
      ...(spec.shellAllow ? { shellAllow: spec.shellAllow } : {}),
      ...(spec.from ? { from: spec.from } : {}),
      ...(spec.sendBackTo ? { sendBackTo: spec.sendBackTo } : {}),
      ...(spec.skills?.length ? { skills: spec.skills } : {}),
      instructions: [agentInstructions(pack, id), FILE_CONVENTION].filter(Boolean).join('\n\n'),
    }
    const o = overrides[id] ?? {}
    const merged = { ...base, ...o }
    if (o.model && !o.provider) merged.provider = providerOf(o.model)
    // "repo" means the agent reads the project. The engine reads only through the shell hand (peek.mjs), and
    // agents/<id>.json files written by older versions copied hands without it, which left the agent blind.
    if (pack.shell && merged.hands?.includes('repo') && !merged.hands.includes('shell')) merged.hands = [...merged.hands, 'shell']
    // The project's own instructions replace the pack's; the file convention always stays
    if (o.instructions) merged.instructions = [o.instructions, FILE_CONVENTION].join('\n\n')
    if (o.skillsText) merged.instructions = `${merged.instructions}\n\n# Skills\n${o.skillsText}`
    return merged
  })
}

export function buildAgentsForTrade(
  pack: TradePack,
  models: Record<ModelTier, string>,
  overrides: Record<string, Partial<AgentConfig>> = {}
): TradeAgent[] {
  return tradeAgentConfigs(pack, models, overrides).map((c) => new TradeAgent(c))
}
