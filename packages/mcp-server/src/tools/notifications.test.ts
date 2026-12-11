import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { NotificationStore } from './notifications.js'

describe('NotificationStore', () => {
  let dir: string
  let store: NotificationStore

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-worker-notif-'))
    store = new NotificationStore(join(dir, 'n.db'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('adds, lists newest first, and marks read', async () => {
    const a = store.add({ source: 'github', event: 'push', title: 'A', detail: 'd', url: 'https://x' })
    await new Promise((r) => setTimeout(r, 5))
    const b = store.add({ source: 'jira', event: 'issue_updated', title: 'B', detail: '' })

    expect(store.list().map((n) => n.id)).toEqual([b.id, a.id])
    expect(store.list({ source: 'jira' })).toHaveLength(1)
    expect(store.list()[1]).toMatchObject({ url: 'https://x' })

    expect(store.markRead(a.id)).toBe(1)
    expect(store.list({ unreadOnly: true }).map((n) => n.id)).toEqual([b.id])
    expect(store.markRead()).toBe(1)
    expect(store.list({ unreadOnly: true })).toHaveLength(0)
  })
})
