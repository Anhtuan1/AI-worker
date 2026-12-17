import { describe, expect, it, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { assignWorkItem, attachWorkFiles, beginWork, commentWorkItem, finishWork, listWorkItems, openWorkItem, releaseWorkItem, threadText, wakeBrief } from './work-items.js'

describe('work items', () => {
  let dir: string
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('keeps a thread and does not store a secret from the request', () => {
    dir = mkdtempSync(join(tmpdir(), 'aiw-work-'))
    const item = openWorkItem(dir, 'Account list\npassword: P@ss-word9\n')
    expect(item.title).toBe('(request kept private)')
    commentWorkItem(dir, item.id, { authorId: 'coder', authorName: 'Coder', text: 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.sig and email a@b.co' })
    attachWorkFiles(dir, item.id, ['notes/a.md', '../.env', '/etc/passwd', 'id_rsa'])
    const saved = readFileSync(join(dir, 'work-items.json'), 'utf8')
    expect(saved).not.toContain('P@ss-word9')
    expect(saved).not.toContain('eyJ')
    expect(saved).not.toContain('a@b.co')
    expect(saved).not.toContain('.env')
    expect(saved).toContain('notes/a.md')
    const again = assignWorkItem(dir, item.id, 'tester')
    expect(again.assignee).toBe('tester')
    expect(assignWorkItem(dir, item.id, 'coder').assignee).toBe('coder')
    const released = releaseWorkItem(dir, item.id, 'open')!
    expect(released.assignee).toBeUndefined()
    expect(released.status).toBe('open')
    const text = threadText(released)
    expect(text).toContain('(request kept private)')
    expect(text).toContain('notes/a.md')
    expect(text).not.toContain('password')
    expect(wakeBrief(released)).not.toContain('P@ss-word9')
  })

  it('continues the same item across a run and releases it', () => {
    dir = mkdtempSync(join(tmpdir(), 'aiw-work-'))
    const first = beginWork(dir, 'Fix the member screen')!
    const second = beginWork(dir, 'ignored', 'coder', first.id)!
    expect(second.id).toBe(first.id)
    expect(second.text).toContain('Assignee: coder')
    finishWork(dir, second.id, { outputDir: join(dir, 'output', '202612170101-team-aaaa'), verdict: 'rejected', agentId: 'coder' })
    const [item] = listWorkItems(dir)
    expect(item.status).toBe('open')
    expect(item.assignee).toBeUndefined()
    expect(item.runs[0]).toMatchObject({ runId: '202612170101-team-aaaa', verdict: 'rejected', agentId: 'coder' })
    finishWork(dir, item.id, { outputDir: join(dir, 'out', '202612170102-team-bbbb'), verdict: 'approved' })
    expect(listWorkItems(dir)[0].status).toBe('done')
  })
})
