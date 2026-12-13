import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import express from 'express'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import { mountWorkspace, inside } from './workspace.js'
import { mountPlugins } from './plugins.js'
import { mountEditorTools, usesSemicolons } from './editor-tools.js'
import { execFileSync } from 'child_process'

describe('workspace + plugins API', () => {
  let dir: string, server: Server, base: string
  const get = async (p: string) => { const r = await fetch(base + p); return { status: r.status, body: await r.json() as any } }
  const post = async (p: string, b: unknown) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) as any } }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'aiw-ws-'))
    const site = join(dir, 'site')
    mkdirSync(join(site, 'src'), { recursive: true })
    mkdirSync(join(site, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(site, 'src', 'a.ts'), 'const a = 1 // TODO: fix\n')
    writeFileSync(join(site, 'node_modules', 'x', 'i.js'), 'TODO in deps')
    writeFileSync(join(site, 'img.bin'), Buffer.from([0, 1, 2, 3]))
    writeFileSync(join(dir, 'secret.txt'), 'secret')
    // a bundled plugin catalog
    const cat = join(dir, 'catalog')
    mkdirSync(join(cat, 'hello'), { recursive: true })
    writeFileSync(join(cat, 'registry.json'), '{"plugins":[]}')
    writeFileSync(join(cat, 'hello', 'plugin.json'), JSON.stringify({ id: 'hello', name: 'Hello', version: '1.0.0', main: 'main.js', server: 'server.mjs' }))
    writeFileSync(join(cat, 'hello', 'main.js'), 'export function activate() {}')
    writeFileSync(join(cat, 'hello', 'server.mjs'), "export function activate(ctx) { ctx.router.get('/ping', (req, res) => res.json({ pong: ctx.projects().length })) }")
    mkdirSync(join(cat, 'bad'), { recursive: true })
    writeFileSync(join(cat, 'bad', 'plugin.json'), JSON.stringify({ id: '../evil', name: 'x', version: '1' }))

    const app = express()
    app.use(express.json())
    const projects = () => [{ name: 'site', path: site }]
    mountWorkspace(app, projects, join(dir, 'history'))
    mountEditorTools(app, projects)
    mountPlugins(app, projects, { dir: join(dir, 'home', 'plugins'), bundled: cat })
    server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterEach(() => { server.close(); rmSync(dir, { recursive: true, force: true }) })

  it('keeps paths inside the project', () => {
    expect(() => inside('/p', '../x')).toThrow()
    expect(() => inside('/p', 'a/../../x')).toThrow()
    expect(inside('/p', 'a/b')).toMatch(/a[\\/]b$/)
  })

  it('lists, reads and refuses paths outside', async () => {
    const t = await get('/api/projects/site/tree?dir=')
    expect(t.body.entries.map((e: any) => e.name)).toEqual(['node_modules', 'src', 'img.bin']) // folders first
    expect((await get('/api/projects/site/file?path=src/a.ts')).body.content).toContain('const a')
    expect((await get('/api/projects/site/file?path=img.bin')).body.binary).toBe(true)
    expect((await get('/api/projects/site/file?path=../secret.txt')).status).toBe(400)
    expect((await get('/api/projects/nope/tree')).status).toBe(400)
  })

  it('saves with history and detects a change made meanwhile', async () => {
    const f = await get('/api/projects/site/file?path=src/a.ts')
    const s1 = await post('/api/projects/site/file', { path: 'src/a.ts', content: 'v2', mtime: f.body.mtime })
    expect(s1.status).toBe(200)
    expect(readFileSync(join(dir, 'site', 'src', 'a.ts'), 'utf8')).toBe('v2')
    expect(readdirSync(join(dir, 'history', 'site')).length).toBe(1) // the old version is kept
    // an agent wrote the file after we opened it: the stale save is refused…
    await new Promise((r) => setTimeout(r, 20))
    writeFileSync(join(dir, 'site', 'src', 'a.ts'), 'agent')
    const s2 = await post('/api/projects/site/file', { path: 'src/a.ts', content: 'mine', mtime: s1.body.mtime })
    expect(s2.status).toBe(400)
    expect(readFileSync(join(dir, 'site', 'src', 'a.ts'), 'utf8')).toBe('agent')
    // …unless forced
    expect((await post('/api/projects/site/file', { path: 'src/a.ts', content: 'mine', mtime: s1.body.mtime, force: true })).status).toBe(200)
    expect((await post('/api/projects/site/file', { path: '../evil.txt', content: 'x' })).status).toBe(400)
    expect(existsSync(join(dir, 'evil.txt'))).toBe(false)
  })

  it('creates, renames and deletes to the trash (never really deletes)', async () => {
    expect((await post('/api/projects/site/fs/new-file', { path: 'src/new/b.ts' })).status).toBe(200)
    expect((await post('/api/projects/site/fs/rename', { path: 'src/new/b.ts', to: 'src/c.ts' })).status).toBe(200)
    const d = await post('/api/projects/site/fs/delete', { path: 'src/c.ts' })
    expect(d.status).toBe(200)
    expect(existsSync(join(dir, 'site', 'src', 'c.ts'))).toBe(false)
    expect(existsSync(join(dir, 'site', d.body.trash))).toBe(true)
    expect((await post('/api/projects/site/fs/delete', { path: '' })).status).toBe(400)
  })

  it('searches, skipping dependency folders', async () => {
    const s = await get('/api/projects/site/search?q=TODO')
    expect(s.body.files.map((f: any) => f.path)).toEqual(['src/a.ts'])
    expect(s.body.files[0].matches[0]).toMatchObject({ line: 1 })
    expect((await get('/api/projects/site/search?q=' + encodeURIComponent('todo:') + '&case=1')).body.total).toBe(0)
    expect((await get('/api/projects/site/files')).body.files).toEqual(expect.arrayContaining(['src/a.ts', 'img.bin']))
  })

  it('replaces across files: dry run first, keeps line endings and a backup', async () => {
    writeFileSync(join(dir, 'site', 'src', 'b.ts'), 'let price = 1\r\nprice = price + 1\r\n')
    const dry = await post('/api/projects/site/replace', { q: 'price', replace: 'cost$1', dry: true })
    expect(dry.body).toMatchObject({ total: 3, dry: true })
    expect(readFileSync(join(dir, 'site', 'src', 'b.ts'), 'utf8')).toContain('price') // dry run changed nothing
    const r = await post('/api/projects/site/replace', { q: 'price', replace: 'cost$1', case: true })
    expect(r.body.total).toBe(3)
    expect(readFileSync(join(dir, 'site', 'src', 'b.ts'), 'utf8')).toBe('let cost$1 = 1\r\ncost$1 = cost$1 + 1\r\n') // "$1" literal in text mode, CRLF kept
    expect(existsSync(join(r.body.backup, 'src', 'b.ts'))).toBe(true)
    // regex mode with a capture group, limited to one file; node_modules is never touched
    await post('/api/projects/site/replace', { q: 'cost\\$1 = (\\d)', regex: true, replace: 'total = $1', paths: ['src/b.ts'] })
    expect(readFileSync(join(dir, 'site', 'src', 'b.ts'), 'utf8')).toContain('let total = 1')
    await post('/api/projects/site/replace', { q: 'TODO', replace: 'DONE' })
    expect(readFileSync(join(dir, 'site', 'node_modules', 'x', 'i.js'), 'utf8')).toBe('TODO in deps')
  })

  it('gives the committed version of a file and formats code', async () => {
    const site = join(dir, 'site')
    execFileSync('git', ['init', '-q'], { cwd: site })
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', 'src/a.ts'], { cwd: site })
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x'], { cwd: site })
    writeFileSync(join(site, 'src', 'a.ts'), 'changed')
    expect((await get('/api/projects/site/git-base?path=src/a.ts')).body).toEqual({ tracked: true, content: 'const a = 1 // TODO: fix\n' })
    expect((await get('/api/projects/site/git-base?path=img.bin')).body).toEqual({ tracked: false })
    expect((await get('/api/projects/site/git-base?path=../secret.txt')).status).toBe(400)
    // timeline: the commit plus the version the editor keeps on save
    await post('/api/projects/site/file', { path: 'src/a.ts', content: 'saved again', force: true })
    const tl = (await get('/api/projects/site/timeline?path=src/a.ts')).body.entries
    expect(tl.map((x: any) => x.kind).sort()).toEqual(['git', 'local'])
    const local = tl.find((x: any) => x.kind === 'local')
    expect((await get(`/api/projects/site/version?path=src/a.ts&ref=${encodeURIComponent(local.ref)}`)).body.content).toBe('changed')
    expect((await get('/api/projects/site/version?path=src/a.ts&ref=HEAD')).body.content).toBe('const a = 1 // TODO: fix\n')
    expect((await get('/api/projects/site/version?path=src/a.ts&ref=HEAD;rm')).status).toBe(400)
    expect((await get('/api/projects/site/version?path=src/a.ts&ref=local:..%2F..')).status).toBe(400)
    const f = await post('/api/format', { path: 'x.ts', content: 'const  a={b:1,c:"d"}' })
    expect(f.body.content).toBe('const a = { b: 1, c: "d" }\n') // double quotes kept, no semicolons added to a file without them
    expect((await post('/api/format', { path: 'x.php', content: '<?php' })).status).toBe(400)
    expect(usesSemicolons('const a = 1;\nconst b = 2;\n')).toBe(true)
    expect(usesSemicolons('const a = 1\nconst b = 2\n')).toBe(false)
  })

  it('runs a command in the project folder', async () => {
    const r = await fetch(base + '/api/projects/site/exec', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd: 'echo hello-term' }) })
    const text = await r.text()
    expect(text).toContain('hello-term')
    expect(text).toContain('\u0000exit:0')
  })

  it('installs, serves, disables and uninstalls a plugin', async () => {
    const cat = await get('/api/plugins/catalog')
    expect(cat.body.map((p: any) => p.id)).toEqual(['hello']) // the broken manifest is skipped
    const i = await post('/api/plugins/install', { source: 'bundled:hello' })
    expect(i.body).toMatchObject({ id: 'hello', enabled: true, serverActive: true })
    expect((await get('/api/plugins/hello/x/ping')).body).toEqual({ pong: 1 })
    expect((await fetch(base + '/plugins/hello/main.js')).status).toBe(200)
    expect((await fetch(base + '/plugins/hello/../../secret.txt')).status).not.toBe(200)
    await post('/api/plugins/hello/disable', {})
    expect((await get('/api/plugins/hello/x/ping')).status).toBe(404)
    expect((await get('/api/plugins')).body[0].enabled).toBe(false)
    await post('/api/plugins/hello/uninstall', {})
    expect((await get('/api/plugins')).body).toEqual([])
    expect((await post('/api/plugins/install', { source: 'bundled:../x' })).status).toBe(400)
    expect((await post('/api/plugins/install', { source: join(dir, 'catalog', 'bad') })).status).toBe(400)
  })
})
