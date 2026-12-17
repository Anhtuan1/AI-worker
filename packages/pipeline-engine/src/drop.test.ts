import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ArtifactSet, extractDrops } from './trade-run.js'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

describe('withdrawing a delivered file', () => {
  it('parses safe paths only', () => {
    expect(extractDrops('```drop\nscenarios/a.json\n# note\n../x\nC:\\\\y\n/abs\n```')).toEqual(['scenarios/a.json'])
  })

  it('removes the file from the delivery and the deliverables folder, never from the project', () => {
    dir = mkdtempSync(join(tmpdir(), 'aiw-drop-'))
    mkdirSync(join(dir, 'proj'))
    writeFileSync(join(dir, 'proj', 'keep.txt'), 'project file')
    const set = new ArtifactSet(join(dir, 'out'))
    set.add('```file:a.txt\none\n```\n```file:b.txt\ntwo\n```')
    expect(set.all().map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt'])
    set.add('Withdrawing the probe.\n```drop\nb.txt\nkeep.txt\n```')
    expect(set.all().map((f) => f.path)).toEqual(['a.txt'])
    expect(existsSync(join(dir, 'out', 'deliverables', 'b.txt'))).toBe(false)
    expect(existsSync(join(dir, 'out', 'deliverables', 'a.txt'))).toBe(true)
    expect(existsSync(join(dir, 'proj', 'keep.txt'))).toBe(true)
  })
})
