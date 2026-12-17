import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import type { AddressInfo } from 'net'
import { EventEmitter } from 'events'
import { NotificationStore, ApprovalStore } from '@ai-worker/mcp-server'
import { createDashboardServer, type DashboardServer } from './server.js'

const RUN = '202612120100-software-abc'

describe('dashboard control API', () => {
  let dir: string, server: DashboardServer, base: string, busy: boolean
  let started: unknown[]
  let asked: unknown[]
  let pending: Array<(verdict: string, out?: string, notes?: string[]) => void>
  const finishRun = (verdict: string, out?: string, notes?: string[]) => pending.shift()!(verdict, out, notes)
  const failRun = (message: string) => pending.shift()!('__fail__', message)

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ai-worker-ctl-'))
    const del = join(dir, 'site', '.ai-worker', 'output', RUN, 'deliverables')
    mkdirSync(del, { recursive: true })
    writeFileSync(join(del, 'a.php'), 'new')
    writeFileSync(join(del, '.env'), 'x')
    writeFileSync(join(del, '..', 'run.json'), JSON.stringify({ task: 'T', status: 'running', startedAt: 5 }))
    writeFileSync(join(dir, 'site', 'a.php'), 'old')
    writeFileSync(join(dir, 'secret.txt'), 'secret')
    busy = false
    started = []
    asked = []
    pending = []
    mkdirSync(join(dir, 'site2'), { recursive: true })
    const engine = Object.assign(new EventEmitter(), { getState: () => null, isBusy: () => busy, pause() {}, resume() {}, stop() {} })
    const runDir = join(dir, 'site', '.ai-worker', 'output', RUN)
    const project = (name: string) => ({ name, path: join(dir, name), defaultTrade: 'software', trades: [] })
    server = createDashboardServer(engine as any, 0, undefined, {
      notifications: new NotificationStore(join(dir, 'n.db')),
      approvals: new ApprovalStore(join(dir, 'a.db')),
      queueFile: join(dir, 'queue.json'),
      settingsFile: join(dir, 'settings.json'),
      control: {
        projects: () => [project('site'), project('site2')],
        start: (r) => {
          started.push(r)
          busy = true
          return new Promise((done, reject) => pending.push((verdict, out = runDir, notes) => {
            busy = pending.length > 0
            if (verdict === '__fail__') { reject(new Error(out)); return }
            done({ outputDir: out, verdict, ...(notes ? { rejectionNotes: notes } : {}) })
          }))
        },
        askDirect: async (project: string, prompt: string, model: string, history?: unknown) => {
          asked.push({ project, prompt, model, history })
          if (model === 'nope') throw new Error('Unknown model: nope')
          return 'Direct answer'
        },
      },
    })
    await new Promise((r) => server.httpServer.once('listening', r))
    base = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`
  })
  afterEach(() => { server.close(); rmSync(dir, { recursive: true, force: true }) })

  const post = (path: string, body: unknown, headers = {}) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const run = `/api/runs/site/${RUN}`

  const queue = async () => (await (await fetch(base + '/api/queue')).json()) as Array<Record<string, any>>
  const until = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 50 && !(await fn()); i++) await new Promise((r) => setTimeout(r, 40)) }
  const deployTo = (target: string) => {
    // A fake deploy command: copies the listed files to target/ and reports
    mkdirSync(join(dir, 'site', '.ai-worker'), { recursive: true })
    writeFileSync(join(dir, 'site', '.ai-worker', 'deploy.json'), JSON.stringify({ label: 'test', command: process.execPath, args: ['-e',
      `const fs=require('fs'),p=require('path');const files=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));for(const f of files){fs.mkdirSync(p.dirname(p.join(${JSON.stringify(target)},f)),{recursive:true});fs.copyFileSync(f,p.join(${JSON.stringify(target)},f))}console.log('uploaded '+files.join(','))`,
      '{files}'] }))
  }

  it('queues tasks given while the team is busy and runs them in order', async () => {
    const req = { project: 'site', trade: 'software', task: 'first' }
    expect((await post('/api/runs', req)).status).toBe(200)
    expect((await post('/api/runs', { ...req, task: 'second' })).status).toBe(200)
    expect((await post('/api/runs', { ...req, task: ' ' })).status).toBe(400)
    expect(started).toHaveLength(1)
    expect((await queue()).map((q) => q.status)).toEqual(['running', 'queued'])
    finishRun('approved')
    await until(async () => started.length === 2)
    expect(started).toMatchObject([{ task: 'first' }, { task: 'second' }])
    expect((await queue())[0]).toMatchObject({ status: 'done', verdict: 'approved', runId: RUN })
  })

  it('asks one model and does not queue a team run', async () => {
    const ok = await post('/api/ask', {
      project: 'site', model: 'grok-cli/grok-4.7', prompt: '  What is 2+2? ',
      history: [{ role: 'user', content: ' earlier ' }, { role: 'nope', content: 'drop me' }, { role: 'assistant', content: '  four ' }, { content: 'missing role' }],
    })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ text: 'Direct answer' })
    expect(asked).toEqual([{
      project: 'site', prompt: 'What is 2+2?', model: 'grok-cli/grok-4.7',
      history: [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'four' }],
    }])
    expect(started).toHaveLength(0)
    expect(await queue()).toEqual([])
    expect((await post('/api/ask', { project: 'site', model: 'grok-cli/grok-4.7', prompt: ' ' })).status).toBe(400)
    expect((await post('/api/ask', { project: 'missing', model: 'grok-cli/grok-4.7', prompt: 'hi' })).status).toBe(400)
    expect((await post('/api/ask', { project: 'site', model: 'nope', prompt: 'hi' })).status).toBe(400)
    expect(started).toHaveLength(0)
  })

  it('queues the next rounds with every earlier reason, then stops when the count is used', async () => {
    await post('/api/runs', { project: 'site', trade: 'software', task: 'Keep the preferences button on the page.', rounds: 3 })
    expect((await queue())[0]).toMatchObject({ rounds: 3, redoRound: 1, note: 'Round 1 of 3' })
    finishRun('rejected', undefined, ['The button is still missing after refresh.'])
    await until(async () => started.length === 2)
    const follow = (started as Array<Record<string, unknown>>)[1]
    expect(follow.route).toBe(false)
    expect(follow.agent).toBeUndefined()
    expect(follow.maxRevisions).toBe(0)
    expect(follow.continuous).toBeUndefined()
    expect(follow.task).toContain('Round 2 of 3.')
    expect(follow.task).toContain('Keep the preferences button on the page.')
    expect(follow.task).toContain('- The button is still missing after refresh.')
    expect(follow.task).toContain('Analyze the request and the feedback, then do the work again.')
    finishRun('rejected', undefined, ['The saved color does not match the choice.'])
    await until(async () => started.length === 3)
    const third = String((started as Array<Record<string, unknown>>)[2].task)
    expect(third).toContain('Round 3 of 3.')
    expect(third).toContain('- The button is still missing after refresh.')
    expect(third).toContain('- The saved color does not match the choice.')
    expect(third.match(/# Request/g)).toHaveLength(1)
    finishRun('rejected', undefined, ['The label is clipped on a narrow screen.'])
    await until(async () => (await queue())[2]?.status === 'done')
    await new Promise((r) => setTimeout(r, 400))
    expect(started).toHaveLength(3)
  })

  it('does not queue another round when the reviewer accepts', async () => {
    await post('/api/runs', { project: 'site', trade: 'software', task: 'Keep the button.', rounds: 4 })
    finishRun('approved')
    await until(async () => (await queue())[0]?.status === 'done')
    await new Promise((r) => setTimeout(r, 400))
    expect(started).toHaveLength(1)
  })

  it('keeps passing work after a rejection or an acceptance until the owner stops it', async () => {
    await post('/api/runs', { project: 'site', trade: 'software', task: 'Keep optimizing the preferences screen.', continuous: true })
    expect((await queue())[0]).toMatchObject({ continuous: true, redoRound: 1, note: 'Keeps going until you stop' })
    expect((await queue())[0].rounds).toBeUndefined()
    finishRun('rejected', undefined, ['The button is still missing after refresh.'])
    await until(async () => started.length === 2)
    const follow = (started as Array<Record<string, unknown>>)[1]
    expect(follow.route).toBe(false)
    expect(follow.maxRevisions).toBe(0)
    expect(follow.continuous).toBeUndefined()
    expect(follow.task).toContain('until the owner stops it')
    expect(follow.task).toContain('- The button is still missing after refresh.')
    expect((await queue())[1]).toMatchObject({ continuous: true, redoRound: 2, status: 'running' })
    finishRun('approved')
    await until(async () => started.length === 3)
    const next = String((started as Array<Record<string, unknown>>)[2].task)
    expect(next).toContain('Add one more improvement or a new idea.')
    expect(next).toContain('- The button is still missing after refresh.')
    expect(next).toContain('# Request\nKeep optimizing the preferences screen.')
    expect((await queue())[2]).toMatchObject({ continuous: true, redoRound: 3, status: 'running' })
  })

  it('treats the old redo flag as four rounds', async () => {
    await post('/api/runs', { project: 'site', trade: 'software', task: 'Keep the button.', redoOnReject: true })
    expect((await queue())[0]).toMatchObject({ rounds: 4, redoRound: 1 })
    expect((await queue())[0].continuous).toBeUndefined()
  })

  it('deploys after an approved task once the owner approves, and skips after a rejection', async () => {
    const live = join(dir, 'live')
    deployTo(live)
    const req = { project: 'site', trade: 'software', task: 'fix', deploy: true }
    await post('/api/runs', req)
    finishRun('approved')
    await until(async () => (await queue())[1]?.status === 'waiting')
    expect(existsSync(join(live, 'a.php'))).toBe(false)
    await post(`/api/queue/${(await queue())[1].id}/approve`, {})
    await until(async () => (await queue())[1]?.status === 'done')
    expect(readFileSync(join(dir, 'site', 'a.php'), 'utf8')).toBe('new') // applied to the project first
    expect(readFileSync(join(live, 'a.php'), 'utf8')).toBe('new')
    expect(existsSync(join(live, '.env'))).toBe(false)

    await post('/api/runs', { ...req, autoApprove: true })
    finishRun('rejected')
    await until(async () => (await queue())[3]?.status === 'skipped')
    expect((await queue())[3].note).toMatch(/did not approve/)
  })

  it('refuses a deploy step when the project has no deploy.json, and cancels queued work', async () => {
    expect((await post('/api/runs', { project: 'site', trade: 'software', task: 'x', deploy: true })).status).toBe(400)
    await post('/api/runs', { project: 'site', trade: 'software', task: 'a' })
    await post('/api/runs', { project: 'site', trade: 'software', task: 'b' })
    const q = await queue()
    expect((await post(`/api/queue/${q[1].id}/cancel`, {})).status).toBe(200)
    finishRun('approved')
    await new Promise((r) => setTimeout(r, 400))
    expect(started).toHaveLength(1)
    expect((await queue())[1].status).toBe('cancelled')
  })

  it('refuses pages of other sites', async () => {
    const r = await post('/api/runs', { project: 'site', trade: 'software', task: 'x' }, { origin: 'https://evil.example' })
    expect((await fetch(base + '/api/queue', { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect(r.status).toBe(403)
    expect(started).toHaveLength(0)
  })

  it('lists runs and marks a dead run as interrupted', async () => {
    expect(await (await fetch(base + '/api/runs')).json()).toMatchObject([{ id: RUN, task: 'T', status: 'interrupted' }])
  })

  it('shows files with their state and the present version', async () => {
    const d = await (await fetch(base + run)).json()
    expect(d.files).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'a.php', state: 'changed', added: 1, removed: 1 }), expect.objectContaining({ path: '.env', state: 'locked' }),
    ]))
    expect(await (await fetch(`${base}${run}/file?path=deliverables/a.php`)).json()).toMatchObject({ content: 'new', current: 'old' })
  })

  it('names the project folder of each change and serves the run screenshots', async () => {
    const runDir = join(dir, 'site', '.ai-worker', 'output', RUN)
    mkdirSync(join(runDir, 'deliverables', 'src'), { recursive: true })
    writeFileSync(join(runDir, 'deliverables', 'src', 'home.php'), '<?php\n')
    mkdirSync(join(runDir, 'browser'), { recursive: true })
    writeFileSync(join(runDir, 'browser', '01.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const report = join(dir, 'site', 'reports', 'ui', 'home', 'latest')
    mkdirSync(report, { recursive: true })
    writeFileSync(join(report, '02.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    writeFileSync(join(runDir, 'browser', 'report.txt'), 'report: reports/ui/home/latest\nRESULT: PASS\n')
    mkdirSync(join(runDir, 'steps'))
    writeFileSync(join(runDir, 'steps', '01-tester.md'), 'The button stays visible.')
    const d = await (await fetch(base + run)).json()
    expect(d.files).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'src/home.php', state: 'new', added: 2, removed: 0 })]))
    expect(d.shots).toEqual(['browser/01.png'])
    expect(d.uiReport).toBe('reports/ui/home/latest')
    expect(d.uiShots).toEqual(['reports/ui/home/latest/02.png'])
    expect(d.chat).toEqual([expect.objectContaining({ agentId: 'tester', name: 'tester', text: 'The button stays visible.' })])
    const img = await fetch(`${base}${run}/raw?path=${encodeURIComponent('browser/01.png')}`)
    expect(img.status).toBe(200)
    expect(img.headers.get('content-type')).toMatch(/png/)
    expect((await fetch(`${base}${run}/raw?path=${encodeURIComponent('../../../../secret.txt')}`)).status).toBe(400)
    expect((await fetch(`${base}${run}/raw?path=${encodeURIComponent('deliverables/a.php')}`)).status).toBe(400)
  })

  it('does not read outside the run folder', async () => {
    for (const p of ['../../../../secret.txt', join(dir, 'secret.txt')]) {
      expect((await fetch(`${base}${run}/file?path=${encodeURIComponent(p)}`)).status).toBe(400)
    }
  })

  it('applies files and keeps the replaced version; refuses protected paths', async () => {
    expect((await post(run + '/apply', { paths: ['a.php', '.env'] })).status).toBe(400)
    expect(readFileSync(join(dir, 'site', 'a.php'), 'utf8')).toBe('old')
    const r = await (await post(run + '/apply', { paths: ['a.php'] })).json()
    expect(readFileSync(join(dir, 'site', 'a.php'), 'utf8')).toBe('new')
    expect(readFileSync(join(r.backup, 'a.php'), 'utf8')).toBe('old')
    expect(existsSync(join(dir, 'site', '.env'))).toBe(false)
  })

  it('runs different projects at the same time, one run per project, within the parallel limit', async () => {
    for (const [project, task] of [['site', 'a1'], ['site', 'a2'], ['site2', 'b1']]) await post('/api/runs', { project, trade: 'software', task })
    expect(started.map((r: any) => r.task)).toEqual(['a1', 'b1'])
    expect((await queue()).map((q) => q.status)).toEqual(['running', 'queued', 'running'])
    finishRun('approved')
    await until(async () => started.length === 3)
    expect((started[2] as any).task).toBe('a2')

    expect((await post('/api/settings', { maxParallel: 0 })).status).toBe(400)
    expect(await (await post('/api/settings', { maxParallel: 1 })).json()).toMatchObject({ maxParallel: 1 })
    await post('/api/runs', { project: 'site2', trade: 'software', task: 'b2' })
    finishRun('approved') // b1 ends; a2 still runs, so b2 waits for the single slot
    await new Promise((r) => setTimeout(r, 300))
    expect(started).toHaveLength(3)
    finishRun('approved')
    await until(async () => started.length === 4)
  })

  it('always-on: PO proposals land in the backlog; building one marks it done', async () => {
    const poRun = join(dir, 'site2', '.ai-worker', 'output', '202612120200-po-x')
    mkdirSync(join(poRun, 'deliverables'), { recursive: true })
    writeFileSync(join(poRun, 'run.json'), JSON.stringify({ trade: 'po', task: 'po', status: 'done', startedAt: 1 }))
    writeFileSync(join(poRun, 'deliverables', 'proposals.json'), JSON.stringify([
      { title: 'Fix login', task: 'Do it', why: 'broken', impact: 5, effort: 1, risk: 'low' },
      { title: 'Fix  LOGIN', task: 'duplicate' },
      { title: 'Rewrite DB', task: 'big', impact: 4, effort: 5, risk: 'high' },
    ]))
    expect((await post('/api/projects/site2/autopilot', { deploy: 'auto' })).status).toBe(400) // no deploy.json
    expect(await (await post('/api/projects/site2/autopilot', { enabled: true, mode: 'build', minGapMinutes: 0 })).json()).toMatchObject({ enabled: true, mode: 'build' })
    // Empty backlog: always-on asks the PO
    await until(async () => started.length === 1)
    expect(started[0]).toMatchObject({ project: 'site2', trade: 'po' })
    expect((started[0] as any).task).toMatch(/Current backlog/)
    finishRun('approved', poRun)
    // Build mode: the low-risk proposal is approved and built; the high-risk one waits; the duplicate is dropped
    await until(async () => started.length === 2)
    expect(started[1]).toMatchObject({ project: 'site2', trade: 'software' })
    expect((started[1] as any).task).toMatch(/^Fix login/)
    let b = (await (await fetch(base + '/api/projects/site2/backlog')).json()).items
    expect(b.map((x: any) => [x.title, x.status])).toEqual([['Fix login', 'queued'], ['Rewrite DB', 'proposed']])
    finishRun('approved')
    await until(async () => (await (await fetch(base + '/api/projects/site2/backlog')).json()).items[0].status === 'done')
    // The owner rejects the other one; turning always-on off stops new work
    b = (await (await fetch(base + '/api/projects/site2/backlog')).json()).items
    expect((await post(`/api/projects/site2/backlog/${b[1].id}/reject`, {})).status).toBe(200)
    await post('/api/projects/site2/autopilot', { enabled: false })
    const n = started.length
    await new Promise((r) => setTimeout(r, 400))
    expect(started.length).toBe(n)
  })

  it('owner ideas: "run" queues them now even with always-on off', async () => {
    const idea = await (await post('/api/projects/site/backlog', { title: 'Add sitemap', task: 'Create sitemap.xml' })).json()
    expect(idea).toMatchObject({ status: 'approved', source: 'owner' })
    await post(`/api/projects/site/backlog/${idea.id}/run`, {})
    await until(async () => started.length === 1)
    expect((started[0] as any).task).toMatch(/Add sitemap/)
  })

  it('rules: edits business rules and step limits; keeps other pipeline rules', async () => {
    mkdirSync(join(dir, 'site', '.ai-worker', 'rules'), { recursive: true })
    writeFileSync(join(dir, 'site', '.ai-worker', 'rules', 'pipeline.json'), JSON.stringify({ rules: [{ id: 'dep', type: 'dependency', agent: 'b', waitFor: 'a' }] }))
    expect(await (await fetch(base + '/api/projects/site/rules')).json()).toEqual({ business: [], timeoutSec: 300, retries: 3 })
    const r = await (await post('/api/projects/site/rules', {
      business: [{ description: 'No secrets' }, { description: 'Off one', enabled: false, trade: 'software' }, { description: '  ' }], timeoutSec: 900, retries: 9,
    })).json()
    expect(r.business).toMatchObject([{ description: 'No secrets', enabled: true, trade: null }, { description: 'Off one', enabled: false, trade: 'software' }])
    expect(r).toMatchObject({ timeoutSec: 900, retries: 5 })
    const pipe = JSON.parse(readFileSync(join(dir, 'site', '.ai-worker', 'rules', 'pipeline.json'), 'utf8')).rules
    expect(pipe.map((x: any) => x.type)).toEqual(['dependency', 'timeout', 'retry'])
  })
  it('reorders waiting work; a follow-up deploy moves with its task', async () => {
    deployTo(join(dir, 'server'))
    const req = { project: 'site', trade: 'software' }
    await post('/api/runs', { ...req, task: 'A' })
    await post('/api/runs', { ...req, task: 'B', deploy: true })
    await post('/api/runs', { ...req, task: 'C' })
    const tasks = async () => (await queue()).map((q) => q.kind === 'deploy' ? 'deploy' : q.task).join(' ')
    expect(await tasks()).toBe('A B deploy C')
    const c = (await queue()).find((q) => q.task === 'C')!
    expect((await post(`/api/queue/${c.id}/move`, { to: 'top' })).status).toBe(200)
    expect(await tasks()).toBe('A C B deploy')
    const b = (await queue()).find((q) => q.task === 'B')!
    await post(`/api/queue/${b.id}/move`, { to: 'up' })
    expect(await tasks()).toBe('A B deploy C')
    await post(`/api/queue/${b.id}/move`, { to: 'down' })
    expect(await tasks()).toBe('A C B deploy')
    // The running item cannot move
    const a = (await queue()).find((q) => q.task === 'A')!
    expect((await post(`/api/queue/${a.id}/move`, { to: 'down' })).status).toBe(400)
    finishRun('approved')
    await until(async () => started.length === 2)
    expect(started).toMatchObject([{ task: 'A' }, { task: 'C' }])
  })

  it('audit log: records changes with their result, not chat', async () => {
    await post('/api/settings', { maxParallel: 3 })
    await post('/api/settings', { maxParallel: 99 })
    await post('/api/projects/site/rules', { business: [{ description: 'No secrets' }] })
    await post('/api/runs', { project: 'site', trade: 'software', task: 'Fix the form' })
    const log = (await (await fetch(base + '/api/audit')).json()) as Array<Record<string, any>>
    expect(log.map((e) => [e.action, e.ok])).toEqual([
      ['Gave task', true], ['Edited rules', true], ['Changed settings', false], ['Changed settings', true],
    ])
    expect(log[0]).toMatchObject({ by: 'owner', project: 'site', detail: 'software: Fix the form' })
    expect((await (await fetch(base + '/api/audit?project=site')).json())).toHaveLength(2)
  })

  it('lessons: lists, removes and turns one into a rule', async () => {
    const cfg = join(dir, 'site', '.ai-worker')
    const { addLessons } = await import('@ai-worker/pipeline-engine')
    const [l1, l2] = addLessons(cfg, { trade: 'software', agent: 'coder', reviewer: 'qa', texts: ['Validate the phone number on the server too', 'Escape output in admin tables'] })
    const list = async () => (await (await fetch(base + '/api/projects/site/lessons')).json()) as Array<Record<string, any>>
    expect((await list()).map((l) => l.text)).toEqual(['Escape output in admin tables', 'Validate the phone number on the server too'])
    const r = await (await post(`/api/projects/site/lessons/${l1.id}/promote`, {})).json()
    expect(r.rules.business).toEqual([{ id: `lesson-${l1.id}`, description: 'Validate the phone number on the server too', trade: 'software', enabled: true }])
    await post(`/api/projects/site/lessons/${l2.id}/remove`, {})
    expect(await list()).toEqual([])
  })
  it('deploy never puts an older run file over a newer project file', async () => {
    const live = join(dir, 'live')
    deployTo(live)
    const runDir = join(dir, 'site', '.ai-worker', 'output', RUN)
    writeFileSync(join(runDir, 'run.json'), JSON.stringify({ task: 'T', status: 'done', startedAt: 5, finishedAt: Date.now() - 60_000 }))
    writeFileSync(join(dir, 'site', 'a.php'), 'newer local work')
    await post(`/api/runs/site/${RUN}/deploy`, { approved: true })
    await until(async () => (await queue())[0]?.status === 'done')
    expect(readFileSync(join(dir, 'site', 'a.php'), 'utf8')).toBe('newer local work')
    expect(readFileSync(join(live, 'a.php'), 'utf8')).toBe('newer local work')
    const out = (await queue())[0].runId
    expect(readFileSync(join(dir, 'site', '.ai-worker', 'output', out, 'SUMMARY.md'), 'utf8')).toContain('a.php (a newer version is in the project)')
  })

  it('AI usage limit: the task goes back in line and waits for the reset', async () => {
    const { limitResetAt } = await import('./queue.js')
    const now = Date.UTC(2026, 11, 11, 13, 0) // 20:00 at UTC+7
    expect(new Date(limitResetAt("claude CLI: You've hit your 5-hour limit · resets 6:10am (Etc/GMT-7) (HTTP 429)", now)!).toISOString()).toBe('2026-12-11T23:11:00.000Z')
    expect(limitResetAt('fetch failed', now)).toBeUndefined()
    expect(limitResetAt('HTTP 429 Too Many Requests', now)).toBe(now + 30 * 60_000)
    const saigon = Date.UTC(2026, 11, 17, 9, 54)
    expect(new Date(limitResetAt("claude CLI: You've hit your limit · resets 7:30pm (Asia/Saigon)", saigon)!).toISOString()).toBe('2026-12-17T12:31:00.000Z')
  })

  it('a usage limit parks that task and still starts the next one', async () => {
    await post('/api/runs', { project: 'site', trade: 'software', task: 'first' })
    await post('/api/runs', { project: 'site', trade: 'software', task: 'second' })
    expect(started).toHaveLength(1)
    failRun('HTTP 429 Too Many Requests')
    await until(async () => started.length === 2)
    const q = await queue()
    expect(q[0]).toMatchObject({ status: 'queued', task: 'first' })
    expect(q[0].retryAt).toBeGreaterThan(Date.now())
    expect(q[0].note).toMatch(/usage limit/)
    expect(q[1]).toMatchObject({ status: 'running', task: 'second' })
    expect((started as Array<Record<string, unknown>>)[1].task).toBe('second')
  })
  it('a task for one agent carries the agent to the run and shows what it learned', async () => {
    await post('/api/runs', { project: 'site', trade: 'software', task: 'Fix the form', agent: 'coder' })
    expect(started[0]).toMatchObject({ project: 'site', task: 'Fix the form', agent: 'coder' })
    expect((await queue())[0]).toMatchObject({ agent: 'coder' })
  })
})

