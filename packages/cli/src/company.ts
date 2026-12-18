import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { AgentConfig, CompanyConfig, ModelTier, TradePack } from '@ai-worker/shared'
import { tradeAgentConfigs } from '@ai-worker/agent-runtime'
import { skillCards, skillsText } from './skills.js'
import { knowledgeSkillIds } from './agent-learning.js'

/** Read .ai-worker/company.json written by `ai-worker init` (undefined before init). */
export function readCompany(configDir: string): CompanyConfig | undefined {
  const f = join(configDir, 'company.json')
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as CompanyConfig) : undefined
}

/**
 * Per-agent overrides in .ai-worker/agents/*.json (files the user may edit).
 * `agentIds` also receives the project's knowledge skills when those files exist,
 * including agents that do not have a json file yet.
 */
export function readAgentOverrides(configDir: string, agentIds: string[] = []): Record<string, Partial<AgentConfig>> {
  const dir = join(configDir, 'agents')
  const out: Record<string, Partial<AgentConfig>> = {}
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue
      const cfg = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Partial<AgentConfig>
      const id = cfg.id ?? f.replace(/\.json$/, '')
      out[id] = cfg.skills?.length ? withSkills(cfg, cfg.skills, configDir) : cfg
    }
  }
  for (const id of new Set([...Object.keys(out), ...agentIds])) {
    const extra = knowledgeSkillIds(configDir, id)
    if (!extra.length) continue
    const cfg = out[id] ?? { id }
    const skills = [...new Set([...(cfg.skills ?? []), ...extra])]
    out[id] = withSkills(cfg, skills, configDir)
  }
  return out
}

/**
 * Built-in skills named on the trade are added for this run.
 * Skills already stored on the agent stay, and this does not rewrite the agent file.
 */
export function withTradeSkills(pack: TradePack, overrides: Record<string, Partial<AgentConfig>>, configDir: string): Record<string, Partial<AgentConfig>> {
  const out = { ...overrides }
  for (const spec of pack.agents) {
    const defaults = spec.skills ?? []
    if (!defaults.length) continue
    const cur = out[spec.id] ?? { id: spec.id }
    const prev = cur.skills ?? []
    const skills = [...new Set([...prev, ...defaults])]
    if (prev.length === skills.length && skills.every((id, i) => id === prev[i])) continue
    out[spec.id] = withSkills(cur, skills, configDir)
  }
  return out
}

/** Briefs go in the standing prompt. Cards keep the body for a later match. */
function withSkills(cfg: Partial<AgentConfig>, skills: string[], configDir: string): Partial<AgentConfig> {
  const cards = skillCards(skills, configDir)
  const text = skillsText(skills, configDir)
  return { ...cfg, skills, ...(text ? { skillsText: text } : {}), ...(cards.length ? { skillCards: cards } : {}) }
}

/** Packs installed per project: <configDir>/trades/<id>/trade.json */
export const projectTradesDir = (configDir: string) => join(configDir, 'trades')

/**
 * Write company.json, one editable agents/<id>.json per agent (model, tools, hands — not the
 * instructions, which stay in the pack's .md so pack updates reach the project), and merge the
 * trades' business rules into rules/business.json. Existing agent files are kept.
 */
export function writeCompany(
  configDir: string,
  packs: TradePack[],
  defaultTrade: string,
  models: Record<ModelTier, string>,
  perAgent: Record<string, string> = {}
): { created: string[]; kept: string[] } {
  mkdirSync(join(configDir, 'agents'), { recursive: true })
  mkdirSync(join(configDir, 'rules'), { recursive: true })
  const company: CompanyConfig = { version: 1, trades: packs.map((p) => p.id), defaultTrade, models, createdAt: new Date().toISOString() }
  writeFileSync(join(configDir, 'company.json'), JSON.stringify(company, null, 2) + '\n')

  const created: string[] = [], kept: string[] = []
  for (const pack of packs) {
    const overrides = Object.fromEntries(Object.entries(perAgent).map(([id, model]) => [id, { model }]))
    for (const c of tradeAgentConfigs(pack, models, overrides)) {
      const f = join(configDir, 'agents', `${c.id}.json`)
      if (existsSync(f) && !perAgent[c.id]) { kept.push(c.id); continue }
      const { instructions: _omit, ...editable } = c
      writeFileSync(f, JSON.stringify(editable, null, 2) + '\n')
      created.push(c.id)
    }
  }

  const bizFile = join(configDir, 'rules', 'business.json')
  const biz = existsSync(bizFile) ? (JSON.parse(readFileSync(bizFile, 'utf8')) as { rules: Array<{ id: string }> }) : { rules: [] }
  const have = new Set(biz.rules.map((r) => r.id))
  for (const pack of packs) {
    for (const r of pack.businessRules) {
      const id = `${pack.id}.${r.id}`
      if (!have.has(id)) { biz.rules.push({ id, description: r.description, enforcer: 'reviewer', trade: pack.id } as any); have.add(id) }
    }
  }
  writeFileSync(bizFile, JSON.stringify(biz, null, 2) + '\n')
  return { created, kept }
}
