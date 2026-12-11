import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { dirname } from 'path'
import { randomUUID } from 'crypto'
import { NOTIFICATIONS_DB } from '@ai-worker/shared'
import type { TeamNotification, NotificationSource } from '@ai-worker/shared'

interface Row {
  id: string; source: string; event: string; title: string; detail: string
  url: string | null; actor: string | null; createdAt: number; readAt: number | null
}

const toNotification = (r: Row): TeamNotification => ({
  id: r.id,
  source: r.source as NotificationSource,
  event: r.event,
  title: r.title,
  detail: r.detail,
  ...(r.url ? { url: r.url } : {}),
  ...(r.actor ? { actor: r.actor } : {}),
  createdAt: r.createdAt,
  ...(r.readAt ? { readAt: r.readAt } : {}),
})

/** Team notifications (webhook events) in SQLite. One short-lived connection per call, like the question queue. */
export class NotificationStore {
  constructor(private readonly file: string = NOTIFICATIONS_DB) {}

  private open(): Database.Database {
    mkdirSync(dirname(this.file), { recursive: true })
    const db = new Database(this.file)
    db.exec(`
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        event TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        url TEXT,
        actor TEXT,
        createdAt INTEGER NOT NULL,
        readAt INTEGER
      )
    `)
    return db
  }

  add(n: Omit<TeamNotification, 'id' | 'createdAt' | 'readAt'>): TeamNotification {
    const full: TeamNotification = { ...n, id: randomUUID(), createdAt: Date.now() }
    const db = this.open()
    try {
      db.prepare(
        `INSERT INTO notifications (id, source, event, title, detail, url, actor, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(full.id, full.source, full.event, full.title, full.detail, full.url ?? null, full.actor ?? null, full.createdAt)
    } finally { db.close() }
    return full
  }

  list(opts: { unreadOnly?: boolean; limit?: number; source?: NotificationSource } = {}): TeamNotification[] {
    const where: string[] = []
    const args: unknown[] = []
    if (opts.unreadOnly) where.push('readAt IS NULL')
    if (opts.source) { where.push('source = ?'); args.push(opts.source) }
    const sql = `SELECT * FROM notifications ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                 ORDER BY createdAt DESC LIMIT ?`
    const db = this.open()
    try {
      return (db.prepare(sql).all(...args, opts.limit ?? 50) as Row[]).map(toNotification)
    } finally { db.close() }
  }

  /** Mark one notification read, or all when id is omitted. Returns rows changed. */
  markRead(id?: string): number {
    const db = this.open()
    try {
      const now = Date.now()
      const r = id
        ? db.prepare('UPDATE notifications SET readAt = ? WHERE id = ? AND readAt IS NULL').run(now, id)
        : db.prepare('UPDATE notifications SET readAt = ? WHERE readAt IS NULL').run(now)
      return r.changes
    } finally { db.close() }
  }
}
