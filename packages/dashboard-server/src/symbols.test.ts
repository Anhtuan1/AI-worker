import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { symbolsOf, searchSymbols } from './symbols.js'

describe('symbols', () => {
  it('finds definitions per language', () => {
    const ts = symbolsOf('a.ts', [
      'export class Shell {', '  private render(): void {', '  }', '}',
      'export interface Route { a: 1 }', 'type Mode = "a" | "b"', 'export async function load(x) {}',
      'const go = async (p: string) => {}', '  if (x) {', 'enum Color { A }',
    ].join('\n'))
    expect(ts.map((s) => `${s.kind}:${s.name}:${s.line}`)).toEqual(['class:Shell:1', 'method:render:2', 'interface:Route:5', 'type:Mode:6', 'fn:load:7', 'fn:go:8', 'enum:Color:10'])
    expect(symbolsOf('x.php', 'class Home {\n  public function index() {}\n}\nfunction helper() {}').map((s) => `${s.kind}:${s.name}`)).toEqual(['class:Home', 'method:index', 'fn:helper'])
    expect(symbolsOf('x.py', 'class A:\n    def run(self):\n        pass\ndef main():\n').map((s) => `${s.kind}:${s.name}`)).toEqual(['class:A', 'method:run', 'fn:main'])
    expect(symbolsOf('r.md', '# Title\n## Setup ##\ntext').map((s) => s.name)).toEqual(['Title', 'Setup'])
  })

  it('searches a project: best match first, skips node_modules', () => {
    const root = mkdtempSync(join(tmpdir(), 'aiw-sym-'))
    try {
      mkdirSync(join(root, 'src')); mkdirSync(join(root, 'node_modules', 'x'), { recursive: true })
      writeFileSync(join(root, 'src', 'a.ts'), 'export function loadTimeline() {}\nexport function load() {}\nclass Loader {}\n')
      writeFileSync(join(root, 'node_modules', 'x', 'i.js'), 'function load() {}')
      const r = searchSymbols(root, 'load')
      expect(r.map((s) => `${s.name}@${s.path}:${s.line}`)).toEqual(['load@src/a.ts:2', 'Loader@src/a.ts:3', 'loadTimeline@src/a.ts:1'])
      expect(searchSymbols(root, 'ldtl').map((s) => s.name)).toEqual(['loadTimeline']) // fuzzy
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})
