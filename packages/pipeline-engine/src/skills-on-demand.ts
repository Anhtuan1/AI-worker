// Standing prompts keep a one-line routing brief. The full skill body is added
// only when this task matches that brief or a path the skill already names.
import type { SkillCard } from '@ai-worker/shared'

const STOP = new Set([
  'the', 'and', 'for', 'you', 'your', 'with', 'this', 'that', 'from', 'when', 'task', 'need', 'needs',
  'dont', 'does', 'into', 'only', 'than', 'they', 'them', 'have', 'been', 'will', 'work', 'code', 'file',
  'files', 'check', 'tests', 'about', 'using', 'use', 'not', 'are', 'was', 'were', 'its', 'own', 'can',
  'may', 'must', 'each', 'more', 'such', 'any', 'all', 'out', 'off', 'per', 'via', 'but', 'nor', 'yet',
  'agent', 'project', 'data', 'app', 'web',
])

const GENERIC_SEG = new Set(['src', 'app', 'test', 'dist', 'node', 'main', 'index', 'json', 'file', 'path', 'lib', 'spec', 'apps'])

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)

/** One line the agent always sees: when to use the skill, and when not to. */
export function skillBrief(skill: { id: string; name: string; description?: string }): string {
  const d = (skill.description ?? '').replace(/\s+/g, ' ').trim()
  // A skill file that already says when to use it (including a saved last result) is the routing line.
  if (/use when/i.test(d)) return clip(d, 240)
  if (skill.id === 'project-knowledge') {
    return "Use when the task names a path, folder, screen, or localhost port in this project. Don't use when the task has no project path and does not continue earlier work."
  }
  if (skill.id.startsWith('exp-')) {
    return "Use when this agent continues its own earlier work on this project. Don't use when the task is unrelated to that work."
  }
  if (d) return clip(`Use when the task needs ${skill.name}: ${d}. Don't use when that does not apply.`, 240)
  return `Use when the task needs ${skill.name}. Don't use when it does not.`
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOP.has(t))
}

function hasToken(hay: string, token: string): boolean {
  const looseHay = hay.toLowerCase().replace(/[-_]+/g, ' ')
  const loose = token.toLowerCase().replace(/[-_]+/g, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^a-z0-9])${loose}(?:[^a-z0-9]|$)`).test(looseHay)
}

function taskLooksLikeProjectWork(task: string): boolean {
  return /localhost|:\d{2,5}|[\\/]/i.test(task) || /\b(folder|path|module|backend|frontend|screen|page|route)\b/i.test(task)
}

function matchRank(card: SkillCard, task: string): number {
  if (!card.body.trim()) return 0
  const hay = task.toLowerCase()
  const paths = (card.body.match(/[A-Za-z0-9_@][A-Za-z0-9_@./-]{0,80}\/[A-Za-z0-9_@./-]+/g) ?? []).slice(0, 40)
  for (const path of paths) {
    if (hasToken(hay, path) || hay.includes(path.toLowerCase())) return 2
    const segs = path.toLowerCase().split('/').filter((s) => s.length >= 4 && !GENERIC_SEG.has(s))
    if (segs.some((s) => hasToken(hay, s))) return 2
  }
  const brief = card.brief.split(/don'?t use when/i)[0]
  const tokens = [...words(brief), ...words(card.name).filter((t) => t.length >= 5)]
  if (tokens.some((w) => hasToken(hay, w))) return 1
  if ((card.id === 'project-knowledge' || card.id.startsWith('exp-')) && taskLooksLikeProjectWork(task)) return 1
  return 0
}

function clipBody(body: string): string {
  const lines = body.split('\n').slice(0, 60).join('\n')
  return lines.length <= 4000 ? lines : `${lines.slice(0, 4000)}\n…`
}

/** Full bodies for at most two skills this task actually needs. */
export function skillsForTask(cards: SkillCard[] | undefined, task: string): string {
  if (!cards?.length || !task.trim()) return ''
  const ranked = cards
    .map((card, i) => ({ card, i, rank: matchRank(card, task) }))
    .filter((x) => x.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.i - b.i)
    .slice(0, 2)
  if (!ranked.length) return ''
  return ranked.map(({ card }) => `## ${card.name}\n${clipBody(card.body)}`).join('\n\n')
}
