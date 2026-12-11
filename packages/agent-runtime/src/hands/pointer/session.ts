import { existsSync, mkdirSync, readFileSync, appendFileSync } from 'fs'
import { join } from 'path'
import { DB_PATH } from '@ai-worker/shared'
import type { PointerDriver, ShotInfo, WindowInfo } from './driver.js'
import type { AppProfile } from './apps.js'

export type PointerAction =
  | { type: 'click' | 'double_click' | 'right_click'; x: number; y: number }
  | { type: 'drag'; x: number; y: number; x2: number; y2: number }
  | { type: 'scroll'; x: number; y: number; dy: number }
  | { type: 'type'; text: string }
  | { type: 'key'; keys: string }
  | { type: 'wait'; ms?: number }

export class PointerStopped extends Error {
  constructor(public readonly reason: 'human_takeover' | 'stop_file' | 'max_actions' | 'window_lost', msg: string) {
    super(msg)
    this.name = 'PointerStopped'
  }
}

export interface Observation {
  shot: ShotInfo
  png: Buffer
  window: WindowInfo
}

/** Title bar strip where minimise/maximise/close live: never clicked. */
const TITLE_BAR = 36, CONTROL_BOX = 170

/**
 * One bound window. Every action is checked (inside the window, not on the close box,
 * not a blocked key), the person can take over by moving the mouse, a STOP file
 * (~/.ai-worker/STOP) halts at the next action, and every action is logged.
 */
export class PointerSession {
  private window!: WindowInfo
  private lastShot?: ShotInfo
  private lastSet?: { x: number; y: number }
  actions = 0

  constructor(
    private readonly driver: PointerDriver,
    readonly app: AppProfile,
    private readonly opts: { dir: string; maxActions: number; maxWidth?: number; windowTitle?: RegExp; stopFile?: string; takeoverPx?: number }
  ) {
    mkdirSync(join(opts.dir, 'shots'), { recursive: true })
  }

  get stopFile() { return this.opts.stopFile ?? join(DB_PATH, 'STOP') }

  /** Find the app's window (largest match), restore and focus it. */
  async bind(): Promise<WindowInfo> {
    const re = this.opts.windowTitle ?? this.app.match
    const wins = (await this.driver.listWindows()).filter((w) => re.test(w.title) || re.test(w.process))
    if (!wins.length) throw new Error(`No open window matches ${re}. Open ${this.app.name} first, or pass --window "<title>".`)
    const target = wins.sort((a, b) => b.w * b.h - a.w * a.h)[0]
    this.window = await this.driver.focus(target.hwnd)
    return this.window
  }

  /** Screenshot the bound window. */
  async observe(tag: string): Promise<Observation> {
    this.window = await this.driver.focus(this.window.hwnd)
    if (this.window.w < 50 || this.window.h < 50) throw new PointerStopped('window_lost', 'The window was closed or minimised')
    const file = join(this.opts.dir, 'shots', `${tag}.png`)
    const shot = await this.driver.screenshot(this.window, file, this.opts.maxWidth ?? 1280)
    this.lastShot = shot
    return { shot, png: readFileSync(file), window: this.window }
  }

  /** Screenshot coordinates → absolute screen coordinates, with bounds checks. */
  toScreen(x: number, y: number): { x: number; y: number } {
    const s = this.lastShot
    if (!s) throw new Error('observe() before acting')
    if (!(x >= 0 && y >= 0 && x < s.w && y < s.h)) throw new Error(`(${x},${y}) is outside the screenshot ${s.w}x${s.h}`)
    const rx = Math.round(x / s.scale), ry = Math.round(y / s.scale)
    if (ry < TITLE_BAR && rx > this.window.w - CONTROL_BOX) throw new Error(`(${x},${y}) is on the window's close/minimise buttons`)
    return { x: this.window.x + rx, y: this.window.y + ry }
  }

  async act(a: PointerAction): Promise<string> {
    await this.guard()
    if (this.actions >= this.opts.maxActions) throw new PointerStopped('max_actions', `Reached the limit of ${this.opts.maxActions} actions`)
    const done = await this.perform(a) // throws before touching anything when a check fails
    this.actions++
    return done
  }

  private async perform(a: PointerAction): Promise<string> {
    const d = this.driver
    switch (a.type) {
      case 'click': case 'double_click': case 'right_click': {
        const p = this.toScreen(a.x, a.y)
        await d.click(p.x, p.y, a.type === 'right_click' ? 'right' : 'left', a.type === 'double_click' ? 2 : 1)
        this.lastSet = p
        return `${a.type} at (${a.x},${a.y}) → screen (${p.x},${p.y})`
      }
      case 'drag': {
        const p = this.toScreen(a.x, a.y), q = this.toScreen(a.x2, a.y2)
        await d.drag(p.x, p.y, q.x, q.y)
        this.lastSet = q
        return `drag (${a.x},${a.y}) → (${a.x2},${a.y2})`
      }
      case 'scroll': {
        const p = this.toScreen(a.x, a.y)
        await d.scroll(p.x, p.y, Math.max(-2400, Math.min(2400, Math.round(a.dy))))
        this.lastSet = p
        return `scroll ${a.dy} at (${a.x},${a.y})`
      }
      case 'type':
        if (a.text.length > 2000) throw new Error('text longer than 2000 characters')
        if (this.app.typeAllow && !this.app.typeAllow.test(a.text.trim())) {
          throw new Error(`"${a.text.slice(0, 80)}" is not on the ${this.app.name} allowlist`)
        }
        await d.type(a.text)
        return `type ${JSON.stringify(a.text.length > 60 ? a.text.slice(0, 60) + '…' : a.text)}`
      case 'key': {
        const norm = a.keys.toLowerCase().replace(/\s+/g, '')
        if (this.app.blockedKeys.includes(norm)) throw new Error(`key ${a.keys} is blocked for ${this.app.name}`)
        await d.key(a.keys)
        return `key ${a.keys}`
      }
      case 'wait':
        await new Promise((r) => setTimeout(r, Math.min(a.ms ?? 1000, 10000)))
        return `wait ${a.ms ?? 1000} ms`
    }
  }

  /** Stop if the person moved the mouse since our last action, or created the STOP file. */
  private async guard(): Promise<void> {
    if (existsSync(this.stopFile)) throw new PointerStopped('stop_file', `Stopped: ${this.stopFile} exists`)
    if (this.lastSet) {
      const c = await this.driver.cursor()
      const px = this.opts.takeoverPx ?? 12
      if (Math.abs(c.x - this.lastSet.x) > px || Math.abs(c.y - this.lastSet.y) > px) {
        throw new PointerStopped('human_takeover', 'You moved the mouse — the agent stopped and handed control back')
      }
    }
  }

  log(entry: Record<string, unknown>): void {
    appendFileSync(join(this.opts.dir, 'actions.jsonl'), JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n')
  }
}
