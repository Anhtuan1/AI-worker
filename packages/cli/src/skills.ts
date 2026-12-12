// Skill library: reusable know-how (markdown) the owner attaches to agents.
// Built-in skills live in <repo>/skills, the owner's own in ~/.ai-worker/skills,
// a project's in <project>/.ai-worker/skills (later ones win on the same id).
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { builtinTradesDir } from '@ai-worker/agent-runtime'
import { DB_PATH } from '@ai-worker/shared'

export interface Skill { id: string; name: string; description: string; tags: string[]; body: string; scope: 'built-in' | 'user' | 'project' }

export const userSkillsDir = () => join(DB_PATH, 'skills')
export const builtinSkillsDir = () => { const t = builtinTradesDir(); return t ? join(dirname(t), 'skills') : undefined }

const ID = /^[a-z0-9][a-z0-9-]{1,48}$/

export function parseSkill(id: string, text: string, scope: Skill['scope']): Skill {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  const meta: Record<string, string> = {}
  if (m) for (const line of m[1].split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim() }
  return {
    id, scope, name: meta.name || id, description: meta.description || '',
    tags: (meta.tags || '').split(',').map((s) => s.trim()).filter(Boolean),
    body: (m ? m[2] : text).trim(),
  }
}

export function listSkills(configDir?: string): Skill[] {
  const byId = new Map<string, Skill>()
  const roots: Array<[string | undefined, Skill['scope']]> = [[builtinSkillsDir(), 'built-in'], [userSkillsDir(), 'user'], [configDir && join(configDir, 'skills'), 'project']]
  for (const [dir, scope] of roots) {
    if (!dir || !existsSync(dir)) continue
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.md')) continue
      const id = f.slice(0, -3)
      byId.set(id, parseSkill(id, readFileSync(join(dir, f), 'utf8'), scope))
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Text appended to an agent's instructions for its skills (unknown ids are skipped). */
export function skillsText(ids: string[] | undefined, configDir?: string): string | undefined {
  if (!ids?.length) return undefined
  const all = listSkills(configDir)
  const parts = ids.map((id) => all.find((s) => s.id === id)).filter((s): s is Skill => !!s).map((s) => `## ${s.name}\n${s.body}`)
  return parts.length ? parts.join('\n\n') : undefined
}

/** Save one of the owner's skills (a built-in id makes an own copy that replaces it). */
export function saveSkill(s: { id: string; name: string; description?: string; tags?: string[]; body: string }): Skill {
  if (!ID.test(s.id)) throw new Error('Skill id: lowercase letters, digits and dashes (2–49 characters)')
  if (!s.name?.trim() || !s.body?.trim()) throw new Error('A name and content are required')
  const oneLine = (v: string) => v.replace(/[\r\n]+/g, ' ').trim()
  const text = `---\nname: ${oneLine(s.name)}\ndescription: ${oneLine(s.description ?? '')}\ntags: ${(s.tags ?? []).map(oneLine).join(', ')}\n---\n\n${s.body.trim().slice(0, 30_000)}\n`
  mkdirSync(userSkillsDir(), { recursive: true })
  writeFileSync(join(userSkillsDir(), `${s.id}.md`), text)
  return parseSkill(s.id, text, 'user')
}

/** Remove one of the owner's skills (kept in skills/.trash). Built-in skills cannot be removed. */
export function removeSkill(id: string): void {
  const f = join(userSkillsDir(), `${id}.md`)
  if (!ID.test(id) || !existsSync(f)) throw new Error('Only skills you created can be deleted')
  mkdirSync(join(userSkillsDir(), '.trash'), { recursive: true })
  renameSync(f, join(userSkillsDir(), '.trash', `${id}-${Date.now()}.md`))
}
