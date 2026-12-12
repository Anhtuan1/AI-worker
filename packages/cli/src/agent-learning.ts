// After a task given to one agent, the agent writes down what it learned about the project: a project
// skill "exp-<agent>" (.ai-worker/skills/exp-<agent>.md) attached to it, so the next task starts smarter.
// The owner can read, edit or delete it in the Skill tab.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { TradeAgent } from '@ai-worker/agent-runtime'
import type { AgentConfig } from '@ai-worker/shared'
import { parseSkill } from './skills.js'

const MAX_LINES = 80

export const expSkillId = (agentId: string) => `exp-${agentId}`.slice(0, 49)

/** Ask the agent to update its experience notes. Returns a short note for the owner, or undefined when nothing changed. */
export async function learnFromRun(configDir: string, cfg: AgentConfig, run: { task: string; verdict: string; output: string; reviews: string[]; outputDir: string }): Promise<string | undefined> {
  const id = expSkillId(cfg.id)
  const file = join(configDir, 'skills', `${id}.md`)
  const old = existsSync(file) ? parseSkill(id, readFileSync(file, 'utf8'), 'project').body : ''
  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '\n…' : s)
  const prompt = [
    `You are ${cfg.name} (${cfg.role}). You just finished a task in this project. Update YOUR experience notes for future tasks in this project.`,
    'Keep what is still true, add what you learned, remove what proved wrong. Write in English, markdown, at most 60 lines, with these sections:',
    '## About the project (files, structure, conventions you confirmed)', '## What works', '## Mistakes to avoid (from the reviewer\'s feedback)',
    'Only facts useful for the next task. NEVER write passwords, keys, personal data (names, phone numbers, emails) or customer records.',
    'If you learned nothing new, answer exactly: NO-CHANGE',
    '', '# Current notes', old || '(none yet)',
    '', '# The task', clip(run.task, 3000),
    '', `# Result: ${run.verdict === 'approved' ? 'the reviewer APPROVED' : run.verdict === 'rejected' ? 'the reviewer REJECTED it in the end' : 'no reviewer'}`,
    '', '# Your final work (clipped)', clip(run.output, 6000),
    ...(run.reviews.length ? ['', '# Reviewer feedback', ...run.reviews.map((r) => clip(r, 2500))] : []),
  ].join('\n')
  const agent = new TradeAgent({ ...cfg, instructions: undefined, id: `${cfg.id}-learning` })
  const reply = (await agent.complete([{ role: 'user', content: prompt }])).trim()
  if (!reply || /^NO-CHANGE/i.test(reply)) return undefined
  const body = reply.replace(/^```(?:markdown|md)?\s*|```\s*$/g, '').split('\n').slice(0, MAX_LINES).join('\n').trim()
  // A last guard: never keep anything that looks like a phone number, email or key
  const clean = body.replace(/\b0\d{9,10}\b|\+84\d{9,10}\b/g, '[hidden]').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[hidden]').replace(/\b(sk|pk|AIza)[-_A-Za-z0-9]{16,}\b/g, '[hidden]')
  mkdirSync(join(configDir, 'skills'), { recursive: true })
  writeFileSync(file, `---\nname: Experience: ${cfg.name}\ndescription: ${cfg.name} records this after each task in this project\ntags: experience, automatic\n---\n\n${clean}\n`)
  writeFileSync(join(run.outputDir, 'skill-update.md'), `# ${cfg.name} updated its experience\n\n## Before\n\n${old || '(none yet)'}\n\n## Sau\n\n${clean}\n`)
  // Attach it to the agent
  const af = join(configDir, 'agents', `${cfg.id}.json`)
  const cur = existsSync(af) ? JSON.parse(readFileSync(af, 'utf8')) as Record<string, unknown> : { id: cfg.id }
  const skills = new Set((cur.skills as string[] | undefined) ?? [])
  if (!skills.has(id)) { skills.add(id); cur.skills = [...skills]; mkdirSync(join(configDir, 'agents'), { recursive: true }); writeFileSync(af, JSON.stringify(cur, null, 2) + '\n') }
  return old ? `${cfg.name} updated its experience skill` : `${cfg.name} created its first experience skill`
}
