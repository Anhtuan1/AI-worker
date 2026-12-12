// Agent templates: ready-made agents (role, AI tier, reviewer or not, skills, instructions, and how they
// connect: what they take in and hand over). Built-in ones live in <repo>/agent-templates, the owner's own
// in ~/.ai-worker/agent-templates (same id replaces the built-in). A template is copied into a workflow.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { builtinTradesDir, providerOf, TradeAgent } from '@ai-worker/agent-runtime'
import { DB_PATH } from '@ai-worker/shared'
import { readCompany } from './company.js'
import { listSkills } from './skills.js'

export interface AgentTemplate {
  id: string; name: string; emoji: string; category: string; role: string
  tier: 'reasoning' | 'fast'; reviewer: boolean; shell: boolean; skills: string[]; tags: string[]
  /** What it needs from earlier agents, and what it hands over (shown as its connections) */
  inputs: string; outputs: string
  instructions: string
  scope: 'built-in' | 'user'
}

export const userTemplatesDir = () => join(DB_PATH, 'agent-templates')
export const builtinTemplatesDir = () => { const t = builtinTradesDir(); return t ? join(dirname(t), 'agent-templates') : undefined }

const ID = /^[a-z][a-z0-9-]{1,40}$/
const one = (v: unknown) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim()
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean)

export function parseTemplate(id: string, text: string, scope: AgentTemplate['scope']): AgentTemplate {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  const meta: Record<string, string> = {}
  if (m) for (const line of m[1].split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim() }
  const yes = (v?: string) => /^(yes|true|1|available)$/i.test(v ?? '')
  return {
    id, scope, name: meta.name || id, emoji: meta.emoji || '🤖', category: meta.category || 'Other', role: meta.role || '',
    tier: meta.tier === 'fast' ? 'fast' : 'reasoning', reviewer: yes(meta.reviewer), shell: yes(meta.shell),
    skills: list(meta.skills), tags: list(meta.tags), inputs: meta.inputs || '', outputs: meta.outputs || '',
    instructions: (m ? m[2] : text).trim(),
  }
}

function render(t: Omit<AgentTemplate, 'scope' | 'id'>): string {
  return [
    '---',
    `name: ${one(t.name)}`, `emoji: ${one(t.emoji)}`, `category: ${one(t.category)}`, `role: ${one(t.role)}`,
    `tier: ${t.tier}`, `reviewer: ${t.reviewer ? 'yes' : 'no'}`, `shell: ${t.shell ? 'yes' : 'no'}`,
    `skills: ${t.skills.map(one).join(', ')}`, `tags: ${t.tags.map(one).join(', ')}`,
    `inputs: ${one(t.inputs)}`, `outputs: ${one(t.outputs)}`,
    '---', '', t.instructions.trim().slice(0, 40_000), '',
  ].join('\n')
}

export function listAgentTemplates(): AgentTemplate[] {
  const byId = new Map<string, AgentTemplate>()
  for (const [dir, scope] of [[builtinTemplatesDir(), 'built-in'], [userTemplatesDir(), 'user']] as const) {
    if (!dir || !existsSync(dir)) continue
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.md')) continue
      const id = f.slice(0, -3)
      byId.set(id, parseTemplate(id, readFileSync(join(dir, f), 'utf8'), scope))
    }
  }
  return [...byId.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
}

/** Save one of the owner's templates (a built-in id makes an own copy that replaces it). */
export function saveAgentTemplate(t: Partial<AgentTemplate> & { id: string }): AgentTemplate {
  if (!ID.test(t.id)) throw new Error('Template id: lowercase letters, digits and dashes, starting with a letter')
  if (!one(t.name) || !one(t.role)) throw new Error('A name and a role are required')
  const known = new Set(listSkills().map((s) => s.id))
  const tpl = {
    name: one(t.name).slice(0, 60), emoji: one(t.emoji).slice(0, 8) || '🤖', category: one(t.category).slice(0, 40) || 'Mine',
    role: one(t.role).slice(0, 300), tier: t.tier === 'fast' ? 'fast' as const : 'reasoning' as const,
    reviewer: !!t.reviewer, shell: !!t.shell, skills: (t.skills ?? []).filter((s) => known.has(s)), tags: (t.tags ?? []).slice(0, 10),
    inputs: one(t.inputs).slice(0, 300), outputs: one(t.outputs).slice(0, 300),
    instructions: String(t.instructions ?? '').trim() || `# ${one(t.name)}\n\n${one(t.role)}`,
  }
  mkdirSync(userTemplatesDir(), { recursive: true })
  const text = render(tpl)
  writeFileSync(join(userTemplatesDir(), `${t.id}.md`), text)
  return parseTemplate(t.id, text, 'user')
}

/** Remove one of the owner's templates (kept in .trash). Built-in templates cannot be removed. */
export function removeAgentTemplate(id: string): void {
  const f = join(userTemplatesDir(), `${id}.md`)
  if (!ID.test(id) || !existsSync(f)) throw new Error('Only templates you created can be deleted (built-in ones cannot)')
  mkdirSync(join(userTemplatesDir(), '.trash'), { recursive: true })
  renameSync(f, join(userTemplatesDir(), '.trash', `${id}-${Date.now()}.md`))
}

export interface AgentDraft extends Omit<AgentTemplate, 'id' | 'scope' | 'tags'> {
  /** Connections inside the workflow it is drafted for */
  from: string[]; sendBackTo: string | null; after: string | null
}

/**
 * Turn a plain description into an agent, connected to the workflow's agents when one is given.
 * Uses the project's reasoning AI (or the default).
 */
export async function draftAgent(description: string, opts: {
  configDir?: string
  workflow?: { name: string; agents: Array<{ id: string; name: string; role: string; receivesChecks?: boolean }>; pipeline: string[] }
} = {}): Promise<AgentDraft> {
  if (description.trim().length < 8) throw new Error('Describe the agent in a bit more detail (what it does, takes in and delivers)')
  const model = (opts.configDir && readCompany(opts.configDir)?.models?.reasoning) || 'claude-cli/sonnet'
  const skills = listSkills(opts.configDir).map((s) => `${s.id}: ${s.name} — ${s.description}`)
  const wf = opts.workflow
  const prompt = [
    'You design one AI agent for a multi-agent workflow tool. Answer with ONE JSON object only, no prose, no code fence.',
    'Fields: name (short, English), emoji, category (English, e.g. Development, Testing, Content & SEO, Management, Data, Design, Business), role (one English sentence),',
    'tier ("reasoning" for thinking/writing code, "fast" for simple checks), reviewer (true only if it judges others\' work and must end with "VERDICT: APPROVE" or "VERDICT: REJECT"),',
    'shell (true only if it must run commands to read/test the project), skills (ids from the list, max 3), inputs (what it needs, English), outputs (what it hands over, English),',
    'instructions (English markdown system prompt, 15-40 lines: goal, steps, what to deliver; producers deliver files as ```file:<path> blocks; reviewers list concrete problems as bullets then the VERDICT line),',
    wf ? 'from (ids of earlier agents in the workflow whose results it must read; [] = all earlier), after (id of the agent it runs right after; null = first), sendBackTo (reviewers: id of the agent that fixes rejected work; else null).' : 'from: [], after: null, sendBackTo: null.',
    '', `Skills available:\n${skills.join('\n') || '(none)'}`,
    ...(wf ? ['', `Workflow "${wf.name}", agents in run order:`, ...wf.pipeline.map((id, i) => { const a = wf.agents.find((x) => x.id === id); return `${i + 1}. ${id} — ${a?.name}${a?.receivesChecks ? ' (reviewer)' : ''}: ${a?.role ?? ''}` })] : []),
    '', `The owner's description of the agent:\n${description.trim().slice(0, 4000)}`,
  ].join('\n')
  const agent = new TradeAgent({ id: 'agent-designer', name: 'Agent designer', emoji: '🧩', role: 'Designs agents', model, provider: providerOf(model), tools: [], color: '#888', maxRetries: 1 })
  const reply = await agent.complete([{ role: 'user', content: prompt }])
  const json = /\{[\s\S]*\}/.exec(reply.replace(/```(?:json)?/g, ''))?.[0]
  let d: Record<string, any>
  try { d = JSON.parse(json ?? '') } catch { throw new Error('The AI did not return a valid agent; try a clearer description') }
  const ids = wf?.pipeline ?? []
  const known = new Set(listSkills(opts.configDir).map((s) => s.id))
  const after = ids.includes(d.after) ? String(d.after) : null
  const before = after ? ids.slice(0, ids.indexOf(after) + 1) : []
  return {
    name: one(d.name).slice(0, 60) || 'New agent', emoji: one(d.emoji).slice(0, 8) || '🤖', category: one(d.category) || 'Mine',
    role: one(d.role).slice(0, 300), tier: d.tier === 'fast' ? 'fast' : 'reasoning', reviewer: d.reviewer === true, shell: d.shell === true,
    skills: (Array.isArray(d.skills) ? d.skills.map(String) : []).filter((s: string) => known.has(s)).slice(0, 3),
    inputs: one(d.inputs).slice(0, 300), outputs: one(d.outputs).slice(0, 300), instructions: String(d.instructions ?? '').trim().slice(0, 20_000),
    after,
    from: (Array.isArray(d.from) ? d.from.map(String) : []).filter((f: string) => before.includes(f)),
    sendBackTo: d.reviewer === true && before.includes(d.sendBackTo) ? String(d.sendBackTo) : null,
  }
}
