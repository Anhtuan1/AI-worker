import { writeFileSync } from 'fs'
import { join } from 'path'
import type { LLMMessage } from '@ai-worker/shared'
import { getProvider, supportsImages } from '../../provider-factory.js'
import type { PointerDriver } from './driver.js'
import type { AppProfile } from './apps.js'
import { PointerSession, PointerStopped, type PointerAction } from './session.js'

export interface OperateOptions {
  goal: string
  app: AppProfile
  model: string
  driver: PointerDriver
  outputDir: string
  maxActions?: number
  windowTitle?: RegExp
  /** Plan each step without touching mouse/keyboard */
  dryRun?: boolean
  /** Called before each action; return false to skip it and stop */
  confirm?: (summary: string) => Promise<boolean>
  onLog?: (line: string) => void
  /** Injected for tests */
  complete?: (messages: LLMMessage[]) => Promise<string>
}

export interface OperateResult {
  status: 'done' | 'needs_input' | 'stopped' | 'dry_run' | 'error'
  summary: string
  actions: number
  outputDir: string
  question?: string
}

interface Decision {
  thought?: string
  action: 'click' | 'double_click' | 'right_click' | 'drag' | 'scroll' | 'type' | 'key' | 'wait' | 'done' | 'ask'
  x?: number; y?: number; x2?: number; y2?: number; dy?: number
  text?: string; keys?: string; ms?: number
  summary?: string; question?: string
}

export function systemPrompt(app: AppProfile, goal: string, maxActions: number): string {
  return [
    `You operate ${app.name} on a Windows PC by looking at screenshots and choosing ONE action at a time.`,
    `Goal: ${goal}`,
    '',
    'Reply with ONE JSON object and nothing else:',
    '{"thought":"what I see and why","action":"click|double_click|right_click|drag|scroll|type|key|wait|done|ask",',
    ' "x":0,"y":0,"x2":0,"y2":0,"dy":-480,"text":"…","keys":"ctrl+d","ms":1000,"summary":"…","question":"…"}',
    '- Coordinates are pixels in the screenshot you were given (top-left is 0,0).',
    '- type pastes text into the focused field; click the field first. key takes combos like ctrl+shift+k, enter, esc, f2.',
    '- scroll: dy negative scrolls down (-120 per notch). wait: when the app is loading.',
    '- done: the goal is visibly complete; put what you did in "summary".',
    `- ask: you need the person (missing info, a login, or a step that needs approval: ${app.gated.join('; ')}). Put the question in "question".`,
    '- If the last action did not change the screen, try a different approach; do not repeat it more than twice.',
    `- You have at most ${maxActions} actions.`,
    '',
    `About ${app.name}:`,
    app.notes,
  ].join('\n')
}

export function parseDecision(text: string): Decision {
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error(`model did not return JSON: ${text.slice(0, 200)}`)
  const d = JSON.parse(text.slice(start, end + 1)) as Decision
  const valid = ['click', 'double_click', 'right_click', 'drag', 'scroll', 'type', 'key', 'wait', 'done', 'ask']
  if (!valid.includes(d.action)) throw new Error(`unknown action "${d.action}"`)
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  if (['click', 'double_click', 'right_click', 'scroll', 'drag'].includes(d.action) && !(num(d.x) && num(d.y))) throw new Error(`${d.action} needs x and y`)
  if (d.action === 'drag' && !(num(d.x2) && num(d.y2))) throw new Error('drag needs x2 and y2')
  if (d.action === 'type' && typeof d.text !== 'string') throw new Error('type needs text')
  if (d.action === 'key' && typeof d.keys !== 'string') throw new Error('key needs keys')
  return d
}

function toAction(d: Decision): PointerAction {
  switch (d.action) {
    case 'drag': return { type: 'drag', x: d.x!, y: d.y!, x2: d.x2!, y2: d.y2! }
    case 'scroll': return { type: 'scroll', x: d.x!, y: d.y!, dy: d.dy ?? -360 }
    case 'type': return { type: 'type', text: d.text! }
    case 'key': return { type: 'key', keys: d.keys! }
    case 'wait': return { type: 'wait', ms: d.ms }
    default: return { type: d.action as 'click', x: d.x!, y: d.y! }
  }
}

/**
 * See → decide → act loop on one window. Every step saves before/after screenshots and a
 * line in actions.jsonl; SUMMARY.md is written at the end whatever happened.
 */
export async function operate(o: OperateOptions): Promise<OperateResult> {
  const maxActions = o.maxActions ?? 30
  if (!supportsImages(o.model)) {
    throw new Error(`${o.model} cannot see screenshots. Use a vision model: claude-cli/sonnet, codex-cli/gpt-6-luna, claude-*, grok-*, gpt-4o or gemini-*.`)
  }
  const complete = o.complete ?? (async (m: LLMMessage[]) => (await getProvider(o.model).complete(o.model, m)).content)
  const session = new PointerSession(o.driver, o.app, { dir: o.outputDir, maxActions, windowTitle: o.windowTitle })
  const log = (s: string) => o.onLog?.(s)
  const history: string[] = []
  let result: OperateResult = { status: 'error', summary: '', actions: 0, outputDir: o.outputDir }
  const system = systemPrompt(o.app, o.goal, maxActions)

  try {
    const win = await session.bind()
    log(`bound to "${win.title}" (${win.w}x${win.h})`)
    for (let step = 1; ; step++) {
      const obs = await session.observe(`${String(step).padStart(3, '0')}-before`)
      const reply = await complete([
        { role: 'system', content: system },
        {
          role: 'user',
          content: [
            `Step ${step}. Actions used: ${session.actions}/${maxActions}. Screenshot: ${obs.shot.w}x${obs.shot.h}.`,
            history.length ? `Your last actions:\n${history.slice(-8).join('\n')}` : 'No actions yet.',
            'Choose the next action.',
          ].join('\n\n'),
          images: [{ mediaType: 'image/png', data: obs.png.toString('base64') }],
        },
      ])
      let d: Decision
      try { d = parseDecision(reply) } catch (e) {
        history.push(`${step}. (invalid reply: ${(e as Error).message})`)
        session.log({ step, error: (e as Error).message, reply: reply.slice(0, 500) })
        if (history.filter((h) => h.includes('invalid reply')).length >= 3) throw e
        continue
      }
      session.log({ step, decision: d })
      if (d.thought) log(`💭 ${d.thought}`)

      if (d.action === 'done') { result = { status: 'done', summary: d.summary ?? 'Goal reached', actions: session.actions, outputDir: o.outputDir }; break }
      if (d.action === 'ask') { result = { status: 'needs_input', summary: d.summary ?? '', question: d.question ?? 'The agent needs your help', actions: session.actions, outputDir: o.outputDir }; break }

      const action = toAction(d)
      if (o.dryRun) {
        result = { status: 'dry_run', summary: `Would do: ${JSON.stringify(action)}`, actions: 0, outputDir: o.outputDir }
        log(`(dry run) ${JSON.stringify(action)}`)
        break
      }
      if (o.confirm && !(await o.confirm(JSON.stringify(action)))) {
        result = { status: 'stopped', summary: 'You declined an action', actions: session.actions, outputDir: o.outputDir }
        break
      }
      try {
        const done = await session.act(action)
        history.push(`${step}. ${done}`)
        log(`🖱️ ${done}`)
        session.log({ step, did: done })
      } catch (e) {
        if (e instanceof PointerStopped) throw e
        // Rejected by a safety check: tell the model and let it choose again
        history.push(`${step}. REJECTED ${JSON.stringify(action)}: ${(e as Error).message}`)
        log(`⛔ ${(e as Error).message}`)
        session.log({ step, rejected: (e as Error).message })
        continue
      }
      await new Promise((r) => setTimeout(r, 400))
    }
  } catch (e) {
    result = e instanceof PointerStopped
      ? { status: 'stopped', summary: e.message, actions: session.actions, outputDir: o.outputDir }
      : { status: 'error', summary: (e as Error).message, actions: session.actions, outputDir: o.outputDir }
  }

  writeFileSync(join(o.outputDir, 'SUMMARY.md'), [
    `# Screen operation — ${o.app.name}`,
    '',
    `**Goal:** ${o.goal}`,
    `**Status:** ${result.status}`,
    `**Actions:** ${result.actions}/${maxActions}`,
    `**Model:** ${o.model}`,
    '',
    result.summary,
    ...(result.question ? ['', `**Question for you:** ${result.question}`] : []),
    '',
    'Every step: `shots/NNN-before.png` and `actions.jsonl`. This was a low-trust (pointer) run — check the result in the app.',
    '',
  ].join('\n'))
  return result
}
