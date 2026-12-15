// A project's own team: the agents chosen in the wizard become the project's workflow "team"
// (.ai-worker/trades/<id>/), with read-only access to the project through peek.mjs. Also the project
// profile (what the AI understood + the owner's description) and the private-file list.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { builtinTradesDir, validateTradePack } from '@ai-worker/agent-runtime'
import type { TradePack } from '@ai-worker/shared'
import { projectTradesDir } from './company.js'
import type { ProjectProfile } from './project-scan.js'

export interface TeamAgentInput {
  key: string; name: string; emoji?: string; role: string; tier?: 'reasoning' | 'fast'; reviewer?: boolean
  instructions?: string; skills?: string[]; model?: string | null
  from?: string[]; sendBackTo?: string | null
}

/** A project-relative path: no spaces, no "..", no leading slash. */
const REL = '[A-Za-z0-9_@][A-Za-z0-9._@-]*(?:/[A-Za-z0-9_@][A-Za-z0-9._@-]*)*'
/** A script-name piece that exits. Watch, UI, report, headed, debug, and docker modes stay off. */
const SEG = '(?!(?:watch|ui|report|headed|debug|docker)\\b)[A-Za-z0-9_-]+'
/** An extra argument that cannot climb out with "..". */
const ARG = '(?:(?!.*\\.\\.)[^\\s"\']+)'

/**
 * Commands every team agent may run.
 * Read the project, check syntax, run tests and one project script, and drive the browser runner.
 * Starting a dev server is not here: that process never exits. The browser runner's launch does it and then stops it.
 */
export const TEAM_SHELL_ALLOW = [
  `node \\{pack\\}/tools/peek\\.mjs (?:tree|read|grep|log|runs|run)(?: (?:[^\\s"']+|"[^"]*"|'[^']*')){0,4}`,
  'node \\{pack\\}/tools/browser-run\\.mjs find',
  'node \\{pack\\}/tools/browser-run\\.mjs run [^ ]+( [^ ]+)?',
  'php -l [^ ]+',
  'node --check [^ ]+',
  `git(?: -C ${REL})? (?:status|diff)(?: (?:[^\\s"']+|"[^"]*"|'[^']*')){0,3}`,
  `(?:pnpm|npm)(?: --(?:dir|prefix) ${REL})? run (?:(?:test|qa|i18n)(?::${SEG})*|lint|typecheck|build)(?: ${ARG}){0,4}`,
  `node --test(?: ${REL}\\.(?:mjs|cjs|js|ts)){1,6}`,
  `node ${REL}\\.(?:mjs|cjs|js)(?: [^\\s"']+){0,4}`,
]

const COLORS = ['#00ccff', '#00ff88', '#c084fc', '#ff9500', '#f472b6', '#facc15', '#34d399', '#0088ff']

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'a$1').slice(0, 30)

/** Write the team workflow. Returns its id and the agent ids by input key. */
export function writeTeamWorkflow(configDir: string, input: { id?: string; name: string; description: string; agents: TeamAgentInput[]; starterTasks?: string[] }): { id: string; ids: Record<string, string> } {
  if (!input.agents.length) throw new Error('The team needs at least one agent')
  let id = input.id ?? 'team'
  for (let n = 2; existsSync(join(projectTradesDir(configDir), id)); n++) id = `${input.id ?? 'team'}-${n}`
  const ids: Record<string, string> = {}
  const taken = new Set<string>()
  for (const a of input.agents) {
    let x = slug(a.name) || 'agent'
    if (!/^[a-z]/.test(x)) x = `a-${x}`
    for (let n = 2; taken.has(x); n++) x = `${slug(a.name) || 'agent'}-${n}`
    taken.add(x)
    ids[a.key] = x
  }
  const order = input.agents.map((a) => ids[a.key])
  const agents = input.agents.map((a, i) => {
    const before = order.slice(0, i)
    const from = (a.from ?? []).map((k) => ids[k]).filter((x) => x && before.includes(x))
    const back = a.reviewer && a.sendBackTo ? ids[a.sendBackTo] : undefined
    return {
      id: ids[a.key], name: a.name.slice(0, 60), emoji: a.emoji || '🤖', role: a.role.slice(0, 300), tier: a.tier === 'fast' ? 'fast' as const : 'reasoning' as const,
      tools: [], hands: ['text', 'shell'], color: COLORS[i % COLORS.length],
      ...(a.reviewer ? { receivesChecks: true } : {}),
      ...(from.length ? { from } : {}),
      ...(back && before.includes(back) ? { sendBackTo: back } : {}),
    }
  })
  const pack: TradePack = {
    specVersion: '1.0', id, company: 'company.project', name: input.name, name_vi: input.name,
    description: input.description || 'The project\'s own team', description_vi: input.description || "The project's own team",
    status: 'ready', deliverable: 'Changed project files and a short report', missingHands: [],
    agents, pipeline: order, checks: [], humanGates: ['Apply files to the project', 'Deploy'], businessRules: [],
    starterTasks: (input.starterTasks ?? []).slice(0, 8), maxRevisions: 2,
    shell: { cwd: '.', allow: TEAM_SHELL_ALLOW, timeoutSec: 180, maxTurns: 6 },
  }
  const errs = validateTradePack(pack)
  if (errs.length) throw new Error(errs.join('; '))
  const dir = join(projectTradesDir(configDir), id)
  mkdirSync(join(dir, 'agents'), { recursive: true })
  mkdirSync(join(dir, 'tools'), { recursive: true })
  writeFileSync(join(dir, 'trade.json'), JSON.stringify(pack, null, 2) + '\n')
  input.agents.forEach((a) => writeFileSync(join(dir, 'agents', `${ids[a.key]}.md`), (a.instructions?.trim() || `# ${a.name}\n\n${a.role}`) + '\n'))
  // The read-only project viewer (same one the PO uses)
  const peek = builtinTradesDir() && join(builtinTradesDir()!, 'po', 'tools', 'peek.mjs')
  if (peek && existsSync(peek)) copyFileSync(peek, join(dir, 'tools', 'peek.mjs'))
  const browser = builtinTradesDir() && join(builtinTradesDir()!, 'software', 'tools', 'browser-run.mjs')
  if (browser && existsSync(browser)) copyFileSync(browser, join(dir, 'tools', 'browser-run.mjs'))
  return { id, ids }
}

export function readProfile(configDir: string): ProjectProfile | undefined {
  try { return JSON.parse(readFileSync(join(configDir, 'profile.json'), 'utf8')) as ProjectProfile } catch { return undefined }
}

export function writeProfile(configDir: string, p: Partial<ProjectProfile>): ProjectProfile {
  const cur = readProfile(configDir) ?? ({} as ProjectProfile)
  const next = { ...cur, ...p } as ProjectProfile
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, 'profile.json'), JSON.stringify(next, null, 2) + '\n')
  return next
}

/** Add patterns to .ai-worker/private.json (files agents never see). */
export function addPrivate(configDir: string, patterns: string[]): string[] {
  const f = join(configDir, 'private.json')
  let cur: string[] = []
  try { cur = JSON.parse(readFileSync(f, 'utf8')) } catch { /* none yet */ }
  const next = [...new Set([...cur, ...patterns.map((s) => s.trim()).filter(Boolean)])]
  mkdirSync(configDir, { recursive: true })
  writeFileSync(f, JSON.stringify(next, null, 2) + '\n')
  return next
}
