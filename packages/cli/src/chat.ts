// Chat with one agent directly: same model, instructions, skills and rules as in a run.
// Agents with the shell hand may run their allowlisted (read-only for most packs) commands while answering.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getTradePack, tradeAgentConfigs, TradeAgent } from '@ai-worker/agent-runtime'
import { extractRuns, formatResults, runCommand, shellPolicy, RulesEngine } from '@ai-worker/pipeline-engine'
import type { LLMMessage, ModelTier } from '@ai-worker/shared'
import { projectTradesDir, readAgentOverrides, readCompany, withTradeSkills } from './company.js'

export interface ChatMessage { role: 'user' | 'assistant'; content: string; at: number; commands?: Array<{ cmd: string; code: number | null; refused?: string }> }

const FALLBACK: Record<ModelTier, string> = { reasoning: 'claude-cli/sonnet', fast: 'claude-cli/haiku' }
const KEEP = 60
const chatFile = (configDir: string, trade: string, agent: string) => join(configDir, 'chats', `${trade}__${agent}.json`)

export function readChat(configDir: string, trade: string, agent: string): ChatMessage[] {
  try { return JSON.parse(readFileSync(chatFile(configDir, trade, agent), 'utf8')) as ChatMessage[] } catch { return [] }
}

export function clearChat(configDir: string, trade: string, agent: string): void {
  const f = chatFile(configDir, trade, agent)
  if (existsSync(f)) writeFileSync(f, '[]')
}

export async function chatWithAgent(configDir: string, projectRoot: string, trade: string, agentId: string, text: string): Promise<ChatMessage[]> {
  if (!text.trim()) throw new Error('Enter a message')
  const pack = getTradePack(trade, [projectTradesDir(configDir)])
  const cfg = tradeAgentConfigs(pack, readCompany(configDir)?.models ?? FALLBACK, withTradeSkills(pack, readAgentOverrides(configDir, pack.pipeline), configDir)).find((c) => c.id === agentId)
  if (!cfg) throw new Error(`No such agent "${agentId}" trong ${trade}`)
  const rules = RulesEngine.fromConfigDir(configDir).getBusinessRules().filter((r) => r.enabled !== false && (!r.trade || r.trade === pack.id)).map((r) => r.description)
  const policy = pack.shell && cfg.hands?.includes('shell') ? shellPolicy(pack.shell, projectRoot) : undefined
  const allow = cfg.shellAllow ?? pack.shell?.allow ?? []
  if (policy && cfg.shellAllow) policy.allow = cfg.shellAllow.map((r) => new RegExp(`^(?:${r})$`))

  const brief = [
    '# Direct chat with the owner',
    'The owner is talking to you directly, outside a run. Answer in English, briefly and concretely. Do what they ask within your role.',
    'Do not deliver ```file: blocks unless the owner asks for a file; nothing you write here changes the project.',
    ...(rules.length ? ['', '# Rules you must follow', ...rules.map((r) => `- ${r}`)] : []),
    ...(pack.id === 'po' ? poContext(configDir) : []),
    ...(policy ? ['', '# Shell hand', `You may run commands in ${policy.cwd} with a \`\`\`run block (one per line). Allowed: ${allow.map((a) => `\`${a}\``).join(', ')}.`, 'You will see the output and can continue. Answer without a run block when done.'] : []),
  ].join('\n')

  const history = readChat(configDir, trade, agentId)
  const now: ChatMessage = { role: 'user', content: text.trim().slice(0, 20_000), at: Date.now() }
  const msgs: LLMMessage[] = [...history.slice(-20), now].map((m) => ({ role: m.role, content: m.content }))
  msgs[0] = { ...msgs[0], content: `${brief}\n\n---\n${msgs[0].content}` }

  const agent = new TradeAgent(cfg)
  let reply = await agent.complete(msgs)
  const commands: NonNullable<ChatMessage['commands']> = []
  const vars = { deliverables: join(configDir, 'chats', 'tmp'), output: join(configDir, 'chats', 'tmp'), ...(pack.dir ? { pack: pack.dir } : {}) }
  for (let turn = 1; policy && turn <= Math.min(policy.maxTurns, 6); turn++) {
    const cmds = extractRuns(reply)
    if (!cmds.length) break
    const results = []
    for (const c of cmds.slice(0, 8)) { const r = await runCommand(c, policy, vars); results.push(r); commands.push({ cmd: r.cmd, code: r.code, refused: r.refused }) }
    msgs.push({ role: 'assistant', content: reply }, { role: 'user', content: `Command results:\n\`\`\`text\n${formatResults(results)}\n\`\`\`\n${turn === 6 ? 'Answer now, no more commands.' : 'Continue, or answer without a run block.'}` })
    reply = await agent.complete(msgs)
  }

  const out = [...history, now, { role: 'assistant' as const, content: reply.trim(), at: Date.now(), ...(commands.length ? { commands } : {}) }].slice(-KEEP)
  mkdirSync(join(configDir, 'chats'), { recursive: true })
  writeFileSync(chatFile(configDir, trade, agentId), JSON.stringify(out, null, 2))
  return out
}

/** The PO answers about the product: give it the owner's goal and the backlog (not readable through its tools). */
function poContext(configDir: string): string[] {
  const read = <T>(f: string, d: T): T => { try { return JSON.parse(readFileSync(join(configDir, f), 'utf8')) as T } catch { return d } }
  const goal = read<{ goal?: string }>('autopilot.json', {}).goal
  const items = read<Array<{ id: string; title: string; status: string; impact: number; effort: number; risk: string; source: string; note?: string }>>('backlog.json', [])
  const names: Record<string, string> = { proposed: 'to approve', approved: 'approved', queued: 'in progress', done: 'done', failed: 'failed', rejected: 'dropped' }
  return [
    '', '# Product context',
    goal ? `Owner's goal: ${goal}` : 'The owner has not written a goal yet.',
    '', `## Backlog (${items.length} items)`,
    ...(items.length ? items.slice(-40).map((x) => `- [${names[x.status] ?? x.status}] ${x.title} — impact ${x.impact}/5, effort ${x.effort}/5, risk ${x.risk}, ${x.source === 'owner' ? 'owner idea' : 'PO proposal'}${x.note ? ` (${x.note.slice(0, 120)})` : ''}`) : ['(empty)']),
  ]
}
