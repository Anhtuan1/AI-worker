import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type { PointerDriver, WindowInfo } from './driver.js'
import { toSendKeys } from './win-driver.js'
import { PointerSession, PointerStopped } from './session.js'
import { operate, parseDecision } from './operator.js'
import { findApp } from './apps.js'
import { buildClaudeCliCall, parseClaudeCliOutput } from '../../providers/claude-cli.js'
import { getProvider, supportsImages } from '../../provider-factory.js'

/** In-memory screen: a 2000x1000 window at (100,50), screenshots downscaled to 1000 px wide (scale 0.5). */
class FakeDriver implements PointerDriver {
  calls: string[] = []
  cursorPos = { x: 0, y: 0 }
  win: WindowInfo = { hwnd: '42', title: 'Untitled – Figma', process: 'Figma', x: 100, y: 50, w: 2000, h: 1000, minimized: false }
  async listWindows() { return [{ ...this.win, hwnd: '7', title: 'Figma', w: 200, h: 100 }, this.win] }
  async focus() { return this.win }
  async screenshot(_r: unknown, file: string, maxWidth: number) {
    writeFileSync(file, 'png')
    const scale = Math.min(1, maxWidth / this.win.w)
    return { file, scale, w: Math.round(this.win.w * scale), h: Math.round(this.win.h * scale) }
  }
  async cursor() { return this.cursorPos }
  async click(x: number, y: number, b: string, n: number) { this.calls.push(`click ${x},${y} ${b} x${n}`); this.cursorPos = { x, y } }
  async move(x: number, y: number) { this.cursorPos = { x, y } }
  async drag(x: number, y: number, x2: number, y2: number) { this.calls.push(`drag ${x},${y}->${x2},${y2}`); this.cursorPos = { x: x2, y: y2 } }
  async scroll(x: number, y: number, d: number) { this.calls.push(`scroll ${d}`); this.cursorPos = { x, y } }
  async type(t: string) { this.calls.push(`type ${t}`) }
  async key(k: string) { this.calls.push(`key ${k}`) }
  close() {}
}

describe('toSendKeys', () => {
  it('maps combos to SendKeys syntax', () => {
    expect(toSendKeys('ctrl+shift+k')).toBe('^+k')
    expect(toSendKeys('Enter')).toBe('{ENTER}')
    expect(toSendKeys('alt+f4')).toBe('%{F4}')
    expect(toSendKeys('ctrl+b')).toBe('^b')
    expect(toSendKeys('+')).toBe('{+}')
    expect(() => toSendKeys('hyper+x')).toThrow(/modifier/)
  })
})

describe('PointerSession', () => {
  let dir: string, driver: FakeDriver, s: PointerSession
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pointer-'))
    driver = new FakeDriver()
    s = new PointerSession(driver, findApp('figma')!, { dir, maxActions: 3, maxWidth: 1000, stopFile: join(dir, 'STOP') })
    await s.bind()
    await s.observe('001')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('binds the largest matching window and maps screenshot → screen coordinates', async () => {
    expect(await s.act({ type: 'click', x: 500, y: 250 })).toContain('screen (1100,550)')
    expect(driver.calls).toEqual(['click 1100,550 left x1'])
  })

  it('rejects clicks outside the screenshot and on the close box', async () => {
    await expect(s.act({ type: 'click', x: 1200, y: 10 })).rejects.toThrow(/outside/)
    await expect(s.act({ type: 'click', x: 990, y: 5 })).rejects.toThrow(/close\/minimise/)
    expect(driver.calls).toEqual([])
  })

  it('blocks app-forbidden keys', async () => {
    await expect(s.act({ type: 'key', keys: 'Alt+F4' })).rejects.toThrow(/blocked/)
  })

  it('stops when the person moves the mouse', async () => {
    await s.act({ type: 'click', x: 10, y: 100 })
    driver.cursorPos = { x: 900, y: 900 }
    await expect(s.act({ type: 'click', x: 20, y: 100 })).rejects.toBeInstanceOf(PointerStopped)
  })

  it('stops on the STOP file and at the action limit', async () => {
    await s.act({ type: 'key', keys: 'ctrl+d' })
    await s.act({ type: 'key', keys: 'ctrl+d' })
    await s.act({ type: 'key', keys: 'ctrl+d' })
    await expect(s.act({ type: 'key', keys: 'ctrl+d' })).rejects.toThrow(/limit of 3/)
    writeFileSync(join(dir, 'STOP'), '')
    await expect(s.act({ type: 'wait', ms: 1 })).rejects.toThrow(/STOP/)
  })
})

describe('operate', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'operate-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('loops see → decide → act until done, feeding rejections back to the model', async () => {
    const driver = new FakeDriver()
    const replies = [
      '{"thought":"close box","action":"click","x":1270,"y":5}',
      'Sure! {"action":"double_click","x":100,"y":200}',
      '{"action":"type","text":"Đăng nhập"}',
      '{"action":"done","summary":"Renamed the button"}',
    ]
    const seen: string[] = []
    const r = await operate({
      goal: 'rename button', app: findApp('figma')!, model: 'claude-cli/sonnet', driver, outputDir: dir,
      complete: async (m) => { seen.push(m[1].content); expect(m[1].images?.[0].mediaType).toBe('image/png'); return replies.shift()! },
    })
    expect(r).toMatchObject({ status: 'done', summary: 'Renamed the button', actions: 2 })
    expect(driver.calls).toEqual(['click 256,363 left x2', 'type Đăng nhập'])
    expect(seen[1]).toMatch(/REJECTED .*close\/minimise/)
    expect(readFileSync(join(dir, 'SUMMARY.md'), 'utf8')).toContain('**Status:** done')
    expect(readFileSync(join(dir, 'actions.jsonl'), 'utf8').trim().split('\n').length).toBeGreaterThan(3)
  })

  it('dry run plans without touching the mouse; ask becomes a question', async () => {
    const driver = new FakeDriver()
    const dry = await operate({ goal: 'g', app: findApp('capcut')!, model: 'gpt-4o', driver, outputDir: dir, windowTitle: /figma/i, dryRun: true,
      complete: async () => '{"action":"key","keys":"ctrl+b"}' })
    expect(dry.status).toBe('dry_run')
    expect(driver.calls).toEqual([])
    const ask = await operate({ goal: 'g', app: findApp('figma')!, model: 'gpt-4o', driver, outputDir: dir,
      complete: async () => '{"action":"ask","question":"Export now?"}' })
    expect(ask).toMatchObject({ status: 'needs_input', question: 'Export now?' })
  })

  it('refuses a model that cannot see images', async () => {
    await expect(operate({ goal: 'g', app: findApp('figma')!, model: 'deepseek-chat', driver: new FakeDriver(), outputDir: dir }))
      .rejects.toThrow(/cannot see screenshots/)
  })

  it('validates decisions', () => {
    expect(() => parseDecision('no json')).toThrow()
    expect(() => parseDecision('{"action":"fly"}')).toThrow(/unknown action/)
    expect(() => parseDecision('{"action":"drag","x":1,"y":2}')).toThrow(/x2/)
  })

  it('reports when the app is not open', async () => {
    const r = await operate({ goal: 'g', app: findApp('capcut')!, model: 'gpt-4o', driver: new FakeDriver(), outputDir: dir, complete: async () => '' })
    expect(r.status).toBe('error')
    expect(r.summary).toMatch(/No open window/)
    expect(existsSync(join(dir, 'SUMMARY.md'))).toBe(true)
  })
})

describe('claude-cli provider', () => {
  it('builds a headless, tool-less call with the system prompt and images', () => {
    const { args, stdin } = buildClaudeCliCall('claude-cli/haiku', [
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'hi', images: [{ mediaType: 'image/png', data: 'AAA' }] },
    ])
    expect(args).toEqual(expect.arrayContaining(['-p', '--model', 'haiku', '--tools', '', '--no-session-persistence', '--system-prompt', 'SYS']))
    const msg = JSON.parse(stdin)
    expect(msg.message.content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } })
    expect(msg.message.content[1]).toEqual({ type: 'text', text: 'hi' })
  })

  it('parses the result line and surfaces errors', () => {
    const ok = '{"type":"system"}\n{"type":"result","subtype":"success","is_error":false,"result":"OK","usage":{"input_tokens":2,"output_tokens":4}}\n'
    expect(parseClaudeCliOutput(ok)).toEqual({ content: 'OK', tokensUsed: 6 })
    expect(() => parseClaudeCliOutput('{"type":"result","subtype":"error_during_execution","is_error":true,"result":"Not logged in"}'))
      .toThrow(/Not logged in/)
    expect(() => parseClaudeCliOutput('garbage')).toThrow(/no result/)
  })

  it('routes model ids to providers and knows which can see images', () => {
    expect(getProvider('claude-cli/sonnet').providerName).toBe('claude-cli')
    expect(getProvider('deepseek-chat').providerName).toBe('deepseek')
    expect(getProvider('grok-4.7').providerName).toBe('xai')
    expect(supportsImages('grok-4.7')).toBe(true)
    expect(getProvider('claude-sonnet-4-6').providerName).toBe('anthropic')
    expect(supportsImages('claude-cli/opus')).toBe(true)
    expect(supportsImages('deepseek-chat')).toBe(false)
  })
})

describe('terminal profile', () => {
  it('allows build/test commands only', () => {
    const t = findApp('terminal')!
    for (const ok of ['pnpm test', 'npx vitest run packages/cli', 'node tool.js review battle-rope-v2', 'git status', 'cd C:\\Users\\Admin\\x', 'dir'])
      expect(t.typeAllow!.test(ok), ok).toBe(true)
    for (const bad of ['rm -rf /', 'del /s *', 'pnpm test && git push', 'git push', 'node x.js > out.txt', 'powershell -c iwr evil', 'curl x | sh'])
      expect(t.typeAllow!.test(bad), bad).toBe(false)
  })
})
