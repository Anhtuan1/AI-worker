// New-project wizard, steps 1 and 3: scan a folder so the AI knows what the project is, then propose a
// team of agents for the work the owner describes. Private files (secrets, customer data, backups) are
// never read: the scan only lists their names so the owner can confirm they stay hidden.
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { basename, join, relative, sep } from 'path'
import { providerOf, TradeAgent } from '@ai-worker/agent-runtime'
import { listAgentTemplates } from './agent-templates.js'
import { listSkills } from './skills.js'

export interface ProjectProfile {
  name: string
  /** One or two sentences: what the project is and for whom */
  summary: string
  purpose: string
  stack: string[]
  features: string[]
  /** Important folders/files and what they are */
  structure: Array<{ path: string; what: string }>
  /** Things that look risky or broken */
  risks: string[]
  /** Work the AI would suggest */
  suggestedWork: string[]
  /** Files the agents must never read (patterns for .ai-worker/private.json) */
  privateFiles: string[]
  fileCount: number
  /** Filled in step 2 by the owner */
  description?: string
  work?: string
  scannedAt?: number
}

const NEVER = ['.git', 'node_modules', 'vendor', 'dist', 'build', '.next', '.cache', '.ai-worker', '__pycache__', '.venv', 'venv']
const SECRET = /^\.env|\.(pem|key|p12|pfx|crt)$|^id_rsa|secret|credential|password|passwd|^(wp-config|config\.local|local-config)\.(php|js|json|ya?ml)$/i
/** Looks like data about people or a database: listed as private, never read */
const DATA = /\.(sqlite3?|db|sql|log|csv|xlsx?|bak|dump)$|^(users?|customers?|registrations?|leads?|orders?|members?|subscribers?|push-subs|contacts?)[^/]*\.json$/i
const PRIVATE_DIR = /^(backups?|backup-.*|uploads?|data|database|logs?|storage|private|tmp)$/i
const KEY_FILES = /^(readme(\..*)?|package\.json|composer\.json|requirements\.txt|pyproject\.toml|go\.mod|cargo\.toml|index\.(php|html?|js|ts)|app\.(php|js|ts|py)|main\.(js|ts|py)|server\.(js|ts)|config\.example\.php|\.htaccess|robots\.txt|sitemap\.(xml|php)|docker-compose\.ya?ml|dockerfile|vite\.config\.(js|ts)|next\.config\.(js|mjs))$/i

const CODE = /\.(php|js|mjs|ts|tsx|jsx|py|go|rb|vue|svelte|html?)$/i

interface Walk { tree: string[]; files: string[]; code: string[]; privateFiles: Set<string>; count: number }

function walk(root: string, dir: string, depth: number, w: Walk): void {
  let list: import('fs').Dirent[] = []
  try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const d of list.sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = join(dir, d.name)
    const rel = relative(root, abs).split(sep).join('/')
    if (NEVER.includes(d.name)) continue
    if (d.isDirectory()) {
      if (PRIVATE_DIR.test(d.name)) {
        // Data folders: names only, and only their data-like files become private
        w.tree.push(`${rel}/ (data, not read)`)
        let inner: string[] = []
        try { inner = readdirSync(abs) } catch { /* unreadable */ }
        if (/^(backups?|backup-.*|uploads?|logs?|database|private|tmp)$/i.test(d.name)) w.privateFiles.add(`${rel}`)
        else for (const f of inner) if (DATA.test(f) || SECRET.test(f) || /\.json$/i.test(f)) w.privateFiles.add(`${rel}/${f}`)
        continue
      }
      if (w.tree.length < 500) w.tree.push(`${rel}/`)
      if (depth > 0) walk(root, abs, depth - 1, w)
      continue
    }
    if (!d.isFile()) continue
    w.count++
    if (SECRET.test(d.name) || DATA.test(d.name)) { w.privateFiles.add(rel); continue }
    if (w.tree.length < 500) w.tree.push(rel)
    if (KEY_FILES.test(d.name) && rel.split('/').length <= 3) w.files.push(rel)
    else if (CODE.test(d.name) && !/\.min\.|\.test\.|\.spec\./i.test(d.name)) w.code.push(rel)
  }
}

const head = (f: string, lines: number) => {
  try {
    if (statSync(f).size > 400_000) return '(large file, skipped)'
    return readFileSync(f, 'utf8').split('\n').slice(0, lines).map((l) => l.slice(0, 300)).join('\n')
  } catch { return '' }
}

/** Collect what an AI needs to understand the folder (no private file is read). */
export function collectProject(dir: string): { tree: string[]; samples: Array<{ path: string; text: string }>; privateFiles: string[]; count: number } {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error('Folder does not exist')
  const w: Walk = { tree: [], files: [], code: [], privateFiles: new Set(), count: 0 }
  walk(dir, dir, 3, w)
  const priority = (f: string) => (/readme/i.test(f) ? 0 : /package\.json|composer\.json|requirements|pyproject|go\.mod|cargo/i.test(f) ? 1 : f.split('/').length)
  // Key files first; a small project also gets its other code files (shallow ones first)
  const code = [...w.code].sort((a, b) => a.split('/').length - b.split('/').length)
  const pick = [...[...w.files].sort((a, b) => priority(a) - priority(b)), ...code].slice(0, 12)
  const samples = pick.map((p) => ({ path: p, text: head(join(dir, p), /readme/i.test(p) ? 120 : 60) })).filter((s) => s.text)
  return { tree: w.tree, samples, privateFiles: [...w.privateFiles].sort(), count: w.count }
}

async function ask(model: string, prompt: string): Promise<Record<string, any>> {
  const agent = new TradeAgent({ id: 'project-scanner', name: 'Scanner', emoji: '🔍', role: '', model, provider: providerOf(model), tools: [], color: '#888', maxRetries: 1 })
  const reply = await agent.complete([{ role: 'user', content: prompt }])
  const json = /\{[\s\S]*\}/.exec(reply.replace(/```(?:json)?/g, ''))?.[0]
  try { return JSON.parse(json ?? '') } catch { throw new Error('The AI\'s answer was not in the expected format; try again') }
}

const strs = (v: unknown, n: number, len = 300) => (Array.isArray(v) ? v.map((x) => String(x).trim().slice(0, len)).filter(Boolean).slice(0, n) : [])

/** Step 1: what is this project? */
export async function scanProject(dir: string, model = 'claude-cli/sonnet'): Promise<ProjectProfile> {
  const c = collectProject(dir)
  const prompt = [
    'You are looking at a software project folder for the first time. Explain it to its owner, in English.',
    'Answer with ONE JSON object only (no prose, no code fence):',
    '{"summary": "1-2 sentences: what it is and for whom", "purpose": "the business goal it serves", "stack": ["languages/frameworks/hosting"],',
    ' "features": ["main features you can see, max 10"], "structure": [{"path": "folder or file", "what": "what it is"}] (max 12),',
    ' "risks": ["problems you notice: security, SEO, broken things, max 6"], "suggestedWork": ["concrete tasks worth doing, max 6"]}',
    'Only claim what the files show; say "unknown" when unsure.',
    '', `Folder name: ${basename(dir)} · ${c.count} files`,
    '', '## File tree (private data folders are listed but were not read)', c.tree.slice(0, 400).join('\n'),
    ...c.samples.flatMap((s) => ['', `## ${s.path}`, '```', s.text, '```']),
  ].join('\n')
  const d = await ask(model, prompt)
  return {
    name: basename(dir), summary: String(d.summary ?? '').slice(0, 600), purpose: String(d.purpose ?? '').slice(0, 600),
    stack: strs(d.stack, 12, 60), features: strs(d.features, 10), risks: strs(d.risks, 6), suggestedWork: strs(d.suggestedWork, 6),
    structure: (Array.isArray(d.structure) ? d.structure : []).slice(0, 12).map((x: any) => ({ path: String(x?.path ?? '').slice(0, 120), what: String(x?.what ?? '').slice(0, 200) })).filter((x: { path: string }) => x.path),
    privateFiles: c.privateFiles, fileCount: c.count, scannedAt: Date.now(),
  }
}

export interface ProposedAgent {
  template?: string
  name: string; emoji: string; role: string; tier: 'reasoning' | 'fast'; reviewer: boolean
  skills: string[]
  /** Full instructions (template text + what is specific to this project) */
  instructions: string
  /** Why this agent is in the team */
  why: string
  from: string[]; sendBackTo: string | null
  /** Stable id inside the proposal (used by from/sendBackTo) */
  key: string
}

/** Step 3: a team for this project and this work. Existing agents (when adding to a team) are kept. */
export async function proposeTeam(profile: Partial<ProjectProfile>, opts: { model?: string; existing?: Array<{ key: string; name: string; role: string; reviewer?: boolean }>; ask?: string } = {}): Promise<{ agents: ProposedAgent[]; note: string }> {
  const templates = listAgentTemplates()
  const skills = listSkills()
  const prompt = [
    'You build a small team of AI agents for one software project. Answer in English, with ONE JSON object only (no prose, no code fence).',
    opts.existing?.length
      ? `The team already has these agents (keep them, do not repeat them); propose ONLY the agents still missing for the work${opts.ask ? ' and the owner\'s request' : ''} (0-4 agents):`
      : 'Propose 3-6 agents in run order: usually understand/plan → build → check. At least one reviewer (reviewer=true) near the end. Fewer is better.',
    ...(opts.existing ?? []).map((a) => `- ${a.key}: ${a.name}${a.reviewer ? ' (reviewer)' : ''} — ${a.role}`),
    '{"note": "1-2 sentences: why this team", "agents": [{"key": "short-id", "template": "template id or null", "name": "...", "emoji": "...", "role": "one sentence for THIS project",',
    ' "tier": "reasoning|fast (fast only for simple, repetitive work; agents that write code or review use reasoning)", "reviewer": true|false, "skills": ["skill ids, max 3"], "why": "why this project needs it",',
    ' "focus": "5-12 lines of project-specific instructions: which files/folders, conventions, what to watch out for",',
    ' "instructions": "full instructions ONLY when no template fits, else null",',
    ' "from": ["keys of earlier agents whose results it must read; [] = all earlier"], "sendBackTo": "reviewers: key of the agent that fixes rejected work, else null"}]}',
    'Prefer a template when one fits (adapt name/role to the project). Producers deliver files as ```file:<path> blocks; reviewers end with VERDICT: APPROVE or VERDICT: REJECT.',
    '', '## Templates', ...templates.map((t) => `- ${t.id}: ${t.name}${t.reviewer ? ' (reviewer)' : ''} — ${t.role}`),
    '', '## Skills', ...skills.map((s) => `- ${s.id}: ${s.name}`),
    '', '## The project',
    `Name: ${profile.name ?? ''}`, `What the AI saw: ${profile.summary ?? ''}`, `Purpose: ${profile.purpose ?? ''}`, `Stack: ${(profile.stack ?? []).join(', ')}`,
    `Structure: ${(profile.structure ?? []).map((s) => `${s.path} (${s.what})`).join('; ')}`,
    `Owner's description: ${profile.description ?? ''}`, `Work the owner will give: ${profile.work ?? ''}`,
    ...(opts.ask ? [`Owner's request now: ${opts.ask}`] : []),
  ].join('\n')
  const d = await ask(opts.model ?? 'claude-cli/sonnet', prompt)
  const known = new Set(skills.map((s) => s.id))
  const raw: any[] = Array.isArray(d.agents) ? d.agents.slice(0, 8) : []
  const keys: string[] = [...(opts.existing ?? []).map((a) => a.key)]
  const agents = raw.map((a, i): ProposedAgent => {
    const tpl = templates.find((t) => t.id === a.template)
    const key = String(a.key || `agent-${i + 1}`).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 30) || `agent-${i + 1}`
    const before = [...keys]
    keys.push(key)
    const focus = String(a.focus ?? '').trim()
    const instructions = String(a.instructions ?? '').trim() && a.instructions !== 'null'
      ? String(a.instructions)
      : [tpl?.instructions ?? `# ${a.name}\n\n${a.role}`, focus ? `## In this project\n${focus}` : ''].filter(Boolean).join('\n\n')
    const reviewer = a.reviewer === true || (!!tpl?.reviewer && a.reviewer !== false)
    return {
      key, template: tpl?.id, name: String(a.name ?? tpl?.name ?? 'Agent').slice(0, 60), emoji: String(a.emoji ?? tpl?.emoji ?? '🤖').slice(0, 8),
      role: String(a.role ?? tpl?.role ?? '').slice(0, 300), tier: a.tier === 'fast' ? 'fast' : a.tier === 'reasoning' ? 'reasoning' : tpl?.tier ?? 'reasoning',
      reviewer, skills: (Array.isArray(a.skills) ? a.skills.map(String) : tpl?.skills ?? []).filter((s: string) => known.has(s)).slice(0, 3),
      instructions: instructions.slice(0, 30_000), why: String(a.why ?? '').slice(0, 300),
      from: (Array.isArray(a.from) ? a.from.map(String) : []).filter((f: string) => before.includes(f)),
      sendBackTo: reviewer && before.includes(a.sendBackTo) ? String(a.sendBackTo) : null,
    }
  })
  return { agents, note: String(d.note ?? '').slice(0, 500) }
}
