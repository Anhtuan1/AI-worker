import { readFileSync, readdirSync, existsSync } from 'fs'
import { join, resolve } from 'path'
import { fileURLToPath } from 'url'
import type { TradePack } from '@ai-worker/shared'

const HANDS = new Set([
  'text', 'repo', 'ticket', 'figma_read', 'figma_write', 'pointer', 'media_timeline', 'image',
  'spreadsheet', 'ledger', 'doc_parse', 'browser', 'channel', 'slides', 'shell',
])
const ID = /^[a-z][a-z0-9-]*$/

/** Repo-level trades/ folder (built-in packs). AI_WORKER_TRADES_DIR overrides. */
export function builtinTradesDir(): string | undefined {
  if (process.env.AI_WORKER_TRADES_DIR) return process.env.AI_WORKER_TRADES_DIR
  const here = fileURLToPath(new URL('.', import.meta.url))
  // dist/index.js → ../../../trades ; src/trades/registry.ts → ../../../../trades
  for (const up of [3, 4]) {
    const dir = resolve(here, ...Array(up).fill('..'), 'trades')
    if (existsSync(join(dir, 'software', 'trade.json'))) return dir
  }
  return undefined
}

/** Return a list of problems; empty means the manifest is usable. */
export function validateTradePack(t: Partial<TradePack>): string[] {
  const errs: string[] = []
  if (t.specVersion !== '1.0') errs.push('specVersion must be "1.0"')
  if (!t.id || !ID.test(t.id)) errs.push('id must be lowercase letters, digits and dashes')
  for (const k of ['name', 'name_vi', 'description', 'deliverable'] as const) if (!t[k]) errs.push(`${k} is required`)
  if (t.status !== 'ready' && t.status !== 'preview') errs.push('status must be "ready" or "preview"')
  if (!Array.isArray(t.agents) || !t.agents.length) errs.push('agents must be a non-empty array')
  const ids = new Set<string>()
  for (const a of t.agents ?? []) {
    if (!a.id || !ID.test(a.id)) errs.push(`agent id "${a.id}" is invalid`)
    if (ids.has(a.id)) errs.push(`agent id "${a.id}" is duplicated`)
    ids.add(a.id)
    if (a.tier !== 'reasoning' && a.tier !== 'fast') errs.push(`agent ${a.id}: tier must be reasoning or fast`)
    for (const h of a.hands ?? []) if (!HANDS.has(h)) errs.push(`agent ${a.id}: unknown hand "${h}"`)
  }
  if (!Array.isArray(t.pipeline) || !t.pipeline.length) errs.push('pipeline must list agent ids')
  const usesShell = (t.agents ?? []).some((a) => (a.hands ?? []).includes('shell'))
  if (usesShell && !t.shell?.allow?.length) errs.push('agents use the shell hand but the pack has no shell.allow list')
  for (const a of t.agents ?? []) for (const r of a.shellAllow ?? []) { try { new RegExp(r) } catch { errs.push(`agent ${a.id}: bad shellAllow regex ${r}`) } }
  for (const r of t.shell?.allow ?? []) { try { new RegExp(r) } catch { errs.push(`shell.allow: bad regex ${r}`) } }
  for (const id of t.pipeline ?? []) if (!ids.has(id)) errs.push(`pipeline names unknown agent "${id}"`)
  for (const a of t.agents ?? []) {
    for (const f of a.from ?? []) if (!ids.has(f) || f === a.id) errs.push(`agent ${a.id}: from names unknown agent "${f}"`)
    if (a.sendBackTo && (!ids.has(a.sendBackTo) || a.sendBackTo === a.id)) errs.push(`agent ${a.id}: sendBackTo names unknown agent "${a.sendBackTo}"`)
  }
  if (t.status === 'preview' && !(t.missingHands ?? []).length) errs.push('a preview trade must say which hands are missing')
  return errs
}

/** Load one pack folder: trade.json plus agents/<id>.md instructions. */
export function loadTradePack(dir: string): TradePack {
  const raw = JSON.parse(readFileSync(join(dir, 'trade.json'), 'utf8')) as TradePack
  const errs = validateTradePack(raw)
  if (errs.length) throw new Error(`Invalid trade pack ${dir}: ${errs.join('; ')}`)
  return { ...raw, dir }
}

/** Instructions for one agent of a pack ('' when the .md file is absent). */
export function agentInstructions(pack: TradePack, agentId: string): string {
  if (!pack.dir) return ''
  const f = join(pack.dir, 'agents', `${agentId}.md`)
  return existsSync(f) ? readFileSync(f, 'utf8') : ''
}

/**
 * All packs: built-in first, then each extra folder (e.g. <project>/.ai-worker/trades).
 * A later pack with the same id replaces the earlier one, so a project can customise a trade.
 */
export function listTradePacks(extraDirs: string[] = []): TradePack[] {
  const byId = new Map<string, TradePack>()
  const roots = [builtinTradesDir(), ...extraDirs].filter((d): d is string => !!d && existsSync(d))
  for (const root of roots) {
    for (const name of readdirSync(root, { withFileTypes: true })) {
      if (!name.isDirectory() || !existsSync(join(root, name.name, 'trade.json'))) continue
      const pack = loadTradePack(join(root, name.name))
      byId.set(pack.id, pack)
    }
  }
  const order = ['software', 'design', 'video', 'content', 'accounting', 'finance', 'consulting']
  return [...byId.values()].sort((a, b) => {
    const ia = order.indexOf(a.id), ib = order.indexOf(b.id)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.id.localeCompare(b.id)
  })
}

export function getTradePack(id: string, extraDirs: string[] = []): TradePack {
  const pack = listTradePacks(extraDirs).find((p) => p.id === id)
  if (!pack) throw new Error(`Unknown trade "${id}". Run: ai-worker trades`)
  return pack
}
