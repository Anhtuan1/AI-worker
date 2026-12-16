// Lessons: when a reviewer rejects work, the points it raised are kept per project, and the producer is
// reminded of them in later runs so the same mistake is not made twice. The owner can delete a lesson or
// turn it into a rule (dashboard → Project settings → Rules).
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { randomUUID } from 'crypto'

export interface Lesson {
  id: string
  at: number
  trade: string
  /** The agent that made the mistake (the producer sent back) */
  agent: string
  /** The reviewer that caught it */
  reviewer: string
  text: string
  run?: string
  /** How often the same point came up */
  hits: number
}

const KEEP = 150
const file = (configDir: string) => join(configDir, 'lessons.json')
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/**
 * The model says this turn has no shell, run block, or browser runner.
 * The shell hand was there. Keep this phrase out of lessons, and use it to ask for a run block.
 */
export const RUNNER_EXCUSE = /shell hand|shell runner|browser[- ]run(?:ner)?|không được cung cấp|không có công cụ|không có giao diện|không khả dụng|not provided as (?:a |an )?(?:current )?(?:execution )?tool|runner is not available|không thể chạy|chưa thể chạy|không tìm thấy project|no [`']?run[`']? tool|(?:cannot|can't) run/i
export const usableLesson = (text: string) => !RUNNER_EXCUSE.test(text)

export function readLessons(configDir: string): Lesson[] {
  try { return JSON.parse(readFileSync(file(configDir), 'utf8')) as Lesson[] } catch { return [] }
}

export function writeLessons(configDir: string, all: Lesson[]): void {
  mkdirSync(dirname(file(configDir)), { recursive: true })
  writeFileSync(file(configDir), JSON.stringify(all.slice(-KEEP), null, 2))
}

/** The concrete points of a rejection: bullet or numbered lines of the reviewer's final turn. */
export function extractLessons(review: string, max = 5): string[] {
  const last = review.split('<!-- shell -->').pop() ?? review
  const body = last.replace(/```[\s\S]*?```/g, '')
  const clean = (s: string) => s.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim()
  const points = body.split('\n')
    .map((l) => /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(l)?.[1])
    .filter((l): l is string => !!l)
    .map(clean)
    .filter((l) => l.length >= 15 && !/VERDICT\s*:/i.test(l) && !/^(ok|pass|đạt|✅)/i.test(l) && usableLesson(l))
  const picked = points.length ? points : body.split(/(?<=[.!?])\s+/).map(clean).filter((l) => l.length >= 25 && !/VERDICT\s*:/i.test(l) && usableLesson(l)).slice(0, 1)
  return [...new Set(picked)].slice(0, max).map((l) => (l.length > 240 ? l.slice(0, 237) + '…' : l))
}

export function addLessons(configDir: string, x: { trade: string; agent: string; reviewer: string; run?: string; texts: string[] }): Lesson[] {
  if (!x.texts.length) return []
  const all = readLessons(configDir)
  const added: Lesson[] = []
  for (const text of x.texts) {
    const same = all.find((l) => l.trade === x.trade && l.agent === x.agent && norm(l.text) === norm(text))
    if (same) { same.hits++; same.at = Date.now(); continue }
    const l: Lesson = { id: randomUUID().slice(0, 8), at: Date.now(), trade: x.trade, agent: x.agent, reviewer: x.reviewer, text, run: x.run, hits: 1 }
    all.push(l)
    added.push(l)
  }
  writeLessons(configDir, all.sort((a, b) => a.at - b.at))
  return added
}

/** Lessons to remind an agent of: the most repeated, then the newest. */
export function lessonsFor(configDir: string, trade: string, agent: string, n = 8): string[] {
  return readLessons(configDir)
    .filter((l) => l.trade === trade && l.agent === agent && usableLesson(l.text))
    .sort((a, b) => b.hits - a.hits || b.at - a.at)
    .slice(0, n)
    .map((l) => l.text)
}

export function removeLesson(configDir: string, id: string): Lesson {
  const all = readLessons(configDir)
  const l = all.find((x) => x.id === id)
  if (!l) throw new Error('Lesson not found')
  writeLessons(configDir, all.filter((x) => x.id !== id))
  return l
}
