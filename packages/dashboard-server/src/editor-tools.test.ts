import { describe, it, expect, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { detectTasks, extractCode } from './editor-tools.js'

describe('editor tools', () => {
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('finds npm, composer, make and own tasks', () => {
    dir = mkdtempSync(join(tmpdir(), 'aiw-tasks-'))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest', build: 'tsc' } }))
    writeFileSync(join(dir, 'pnpm-lock.yaml'), '')
    writeFileSync(join(dir, 'composer.json'), JSON.stringify({ scripts: { lint: 'phpcs' } }))
    writeFileSync(join(dir, 'Makefile'), 'all: build\nbuild:\n\techo hi\nX := 1\n')
    mkdirSync(join(dir, '.ai-worker'))
    writeFileSync(join(dir, '.ai-worker', 'tasks.json'), JSON.stringify({ tasks: [{ label: 'Lint PHP', command: 'php -l index.php' }, { label: 'broken' }] }))
    const t = detectTasks(dir)
    expect(t.map((x) => x.command)).toEqual(['php -l index.php', 'pnpm test', 'pnpm run build', 'composer lint', 'make all', 'make build'])
  })

  it('takes the code out of an AI reply', () => {
    expect(extractCode('Here you go:\n```ts\nconst a = 1\n```\nDone')).toBe('const a = 1')
    expect(extractCode('```\nx\n```\n```js\nlonger code\n```')).toBe('longer code')
    expect(extractCode('  plain  ')).toBe('plain')
  })
})
