import { spawnSync } from 'child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'

const peek = join(import.meta.dirname, '../../../trades/po/tools/peek.mjs')

function run(cwd: string, args: string[]): string {
  const r = spawnSync(process.execPath, [peek, ...args], { cwd, encoding: 'utf8' })
  return `${r.stdout ?? ''}${r.stderr ?? ''}`
}

describe('peek tree on a missing folder', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('names the nearest folder and a folder with the same name', () => {
    dir = mkdtempSync(join(tmpdir(), 'peek-'))
    mkdirSync(join(dir, 'app', 'src', 'modules', 'auth'), { recursive: true })
    writeFileSync(join(dir, 'app', 'src', 'modules', 'auth', 'login.ts'), 'export {}\n')
    mkdirSync(join(dir, 'app', 'src', 'common'))
    const out = run(dir, ['tree', 'app/src/auth'])
    expect(out).toContain('error: no such folder: app/src/auth')
    expect(out).toContain('nearest folder: app/src/')
    expect(out).toContain('app/src/modules/')
    expect(out).toContain('same name:')
    expect(out).toContain('app/src/modules/auth/')
  })

  it('lists a folder that exists', () => {
    dir = mkdtempSync(join(tmpdir(), 'peek-'))
    mkdirSync(join(dir, 'app', 'src'), { recursive: true })
    const out = run(dir, ['tree', 'app'])
    expect(out).toContain('app/src/')
    expect(out).not.toContain('no such folder')
  })
})
