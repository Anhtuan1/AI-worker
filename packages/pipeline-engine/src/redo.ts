import { extractLessons } from './lessons.js'
import { rejected } from './trade-run.js'

const NOTE_CAP = 30
const EMPTY_NOTE = 'The reviewer rejected the work and named no specific point.'

/** Points from the last check that still rejected the work. */
export function rejectionNotes(outputs: Record<string, string>): string[] {
  let notes: string[] = []
  for (const text of Object.values(outputs)) {
    if (!rejected(text)) continue
    const found = extractLessons(text)
    if (found.length) notes = found
  }
  return notes.slice(0, 8)
}

/** 1–99. Anything else means the caller did not set a round count. */
export function clampRounds(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const n = Math.round(value)
  if (n < 1) return undefined
  return Math.min(99, n)
}

/** Keep earlier reasons, then add new ones. The same line is not stored twice. */
export function mergeNotes(existing: string[], incoming: string[]): string[] {
  const out: string[] = []
  for (const note of [...existing, ...incoming]) {
    const text = note.replace(/\s+/g, ' ').trim()
    if (!text || text === EMPTY_NOTE) continue
    if (out.some((item) => item.toLowerCase() === text.toLowerCase())) continue
    out.push(text)
  }
  return out.slice(-NOTE_CAP)
}

/** The owner's request, even when this text is already a later round. */
export function originalRequest(task: string): string {
  const marked = task.match(/\n# Request\n([\s\S]*?)\n# Reviewer feedback\n/)
  return (marked ? marked[1] : task).trim()
}

/** Reasons already written into a follow-up task. */
export function notesInTask(task: string): string[] {
  const part = task.split('\n# Reviewer feedback\n')[1]
  if (!part) return []
  return mergeNotes([], part.split('\n').map((line) => line.replace(/^\s*-\s+/, '').trim()))
}

/**
 * The next round. Earlier reasons stay, and the new check adds its own.
 * A continuous run also continues after an approval, so the owner can ask
 * for ongoing optimization or a stream of new ideas.
 */
export function followUpTask(task: string, notes: string[], opts: { round?: number; rounds?: number; continuous?: boolean; approved?: boolean } = {}): string {
  const request = originalRequest(task)
  const feedback = mergeNotes(notesInTask(task), notes)
  const round = opts.round && opts.round > 1 ? opts.round : 2
  const head = opts.continuous
    ? opts.approved
      ? [
          'The last pass was accepted. Add one more improvement or a new idea.',
          'Do not undo work that already passed. You may add detail the last pass did not have.',
          'This continues until the owner stops it.',
        ]
      : [
          `Round ${round}. The reviewer rejected the previous attempt.`,
          'Keep every earlier reason. Add any detail that makes a failed point specific.',
          'Analyze the request and the feedback, then do the work again.',
          'This continues until the owner stops it.',
        ]
    : [
        opts.rounds ? `Round ${round} of ${opts.rounds}.` : `Round ${round}.`,
        'The reviewer rejected the previous attempt.',
        'Keep every earlier reason. Add any detail that makes a failed point specific.',
        'Analyze the request and the feedback, then do the work again.',
      ]
  return [
    ...head,
    'Read the project, make the change, and leave the check to a reviewer.',
    'Stay on the same feature.',
    '',
    '# Request',
    request,
    '',
    '# Reviewer feedback',
    feedback.length ? feedback.map((note) => `- ${note}`).join('\n') : `- ${EMPTY_NOTE}`,
  ].join('\n')
}
