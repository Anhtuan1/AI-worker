import { describe, it, expect } from 'vitest'
import { splitFileRefs } from './filerefs.js'

const refs = (t: string, root = 'C:/work/site') => splitFileRefs(t, root).filter((p) => p.path).map((p) => [p.path, p.line ?? null])

describe('splitFileRefs', () => {
  it('finds relative, tsc-style and absolute paths inside the project', () => {
    expect(refs('src/a.ts:12:3 - error TS2322')).toEqual([['src/a.ts', 12]])
    expect(refs('src\\b.ts(40,7): error')).toEqual([['src/b.ts', 40]])
    expect(refs('PHP Parse error in C:\\work\\site\\public\\index.php on line 3')).toEqual([['public/index.php', null]])
    expect(refs('see ./lib/util.py and util.py:9')).toEqual([['lib/util.py', null], ['util.py', 9]])
  })
  it('leaves URLs, versions, words and outside paths alone', () => {
    expect(refs('open https://example.com/a/b.html now')).toEqual([])
    expect(refs('version 1.2.3, e.g. README.md')).toEqual([])
    expect(refs('D:\\other\\x.ts:3 and ../up/y.ts')).toEqual([])
  })
  it('keeps the text intact', () => {
    const t = 'x src/a.ts:1 y'
    expect(splitFileRefs(t, '').map((p) => p.text).join('')).toBe(t)
  })
})
