import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { buildPreview, deliveredDiff, lineDiff } from './preview.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

function project() {
  dir = mkdtempSync(join(tmpdir(), 'aiw-preview-'))
  const root = join(dir, 'proj')
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true })
  mkdirSync(join(root, '.git'), { recursive: true })
  writeFileSync(join(root, 'src', 'price.js'), 'export const f = () => 1\n')
  writeFileSync(join(root, 'src', 'price.test.js'), 'test\n')
  writeFileSync(join(root, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n')
  writeFileSync(join(root, '.env'), 'SECRET=1\n')
  writeFileSync(join(root, '.git', 'HEAD'), 'ref\n')
  const deliv = join(dir, 'deliverables')
  mkdirSync(join(deliv, 'src'), { recursive: true })
  writeFileSync(join(deliv, 'src', 'price.js'), 'export const f = () => 2\n')
  writeFileSync(join(deliv, 'src', 'new.js'), 'x\n')
  return { root, deliv, out: join(dir, 'preview') }
}

describe('preview copy for checkers', () => {
  it('writes the delivered files over a copy of the project and never touches the project', () => {
    const { root, deliv, out } = project()
    const p = buildPreview(root, deliv, out)
    expect(p.ok).toBe(true)
    expect(readFileSync(join(out, 'src', 'price.js'), 'utf8')).toContain('=> 2')
    expect(readFileSync(join(out, 'src', 'new.js'), 'utf8')).toBe('x\n')
    expect(readFileSync(join(out, 'src', 'price.test.js'), 'utf8')).toBe('test\n')
    expect(readFileSync(join(root, 'src', 'price.js'), 'utf8')).toContain('=> 1')
    // installed packages are reachable, secrets and git internals are not copied
    expect(existsSync(join(out, 'node_modules', 'dep', 'index.js'))).toBe(true)
    expect(existsSync(join(out, '.env'))).toBe(false)
    expect(existsSync(join(out, '.git'))).toBe(false)
  })

  it('gives up on a project too large to copy', () => {
    const { root, deliv, out } = project()
    const p = buildPreview(root, deliv, out, { maxFiles: 1, maxBytes: 1e9 })
    expect(p.ok).toBe(false)
    expect(existsSync(out)).toBe(false)
  })

  it('shows what each delivered file changes', () => {
    const { root, deliv } = project()
    const d = deliveredDiff(root, deliv)
    expect(d).toContain('--- src/price.js')
    expect(d).toContain('-export const f = () => 1')
    expect(d).toContain('+export const f = () => 2')
    expect(d).toContain('--- src/new.js (new file)')
  })

  it('diffs lines with context and reports no change as empty', () => {
    expect(lineDiff('a\nb\nc', 'a\nb\nc')).toEqual([])
    expect(lineDiff('a\nb\nc', 'a\nB\nc')).toEqual([' a', '-b', '+B', ' c'])
  })
})
