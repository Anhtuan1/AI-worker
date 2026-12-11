import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { dirname } from 'path'
import { randomUUID } from 'crypto'
import { APPROVALS_DB } from '@ai-worker/shared'
import type { ApprovalRequest, ApprovalStatus } from '@ai-worker/shared'

interface Row {
  id: string; tool: string; params: string; summary: string; requestedBy: string | null
  status: string; createdAt: number; decidedAt: number | null; result: string | null
}

const toRequest = (r: Row): ApprovalRequest => ({
  id: r.id,
  tool: r.tool,
  params: JSON.parse(r.params),
  summary: r.summary,
  ...(r.requestedBy ? { requestedBy: r.requestedBy } : {}),
  status: r.status as ApprovalStatus,
  createdAt: r.createdAt,
  ...(r.decidedAt ? { decidedAt: r.decidedAt } : {}),
  ...(r.result !== null ? { result: r.result } : {}),
})

/** Pending external writes. Shared by the MCP server process, the CLI and the dashboard server via SQLite. */
export class ApprovalStore {
  constructor(private readonly file: string = APPROVALS_DB) {}

  private open(): Database.Database {
    mkdirSync(dirname(this.file), { recursive: true })
    const db = new Database(this.file)
    db.exec(`
      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        tool TEXT NOT NULL,
        params TEXT NOT NULL,
        summary TEXT NOT NULL,
        requestedBy TEXT,
        status TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        decidedAt INTEGER,
        result TEXT
      )
    `)
    return db
  }

  create(req: { tool: string; params: Record<string, unknown>; summary: string; requestedBy?: string }): ApprovalRequest {
    const full: ApprovalRequest = { ...req, id: randomUUID(), status: 'pending', createdAt: Date.now() }
    const db = this.open()
    try {
      db.prepare(
        `INSERT INTO approvals (id, tool, params, summary, requestedBy, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(full.id, full.tool, JSON.stringify(full.params), full.summary, full.requestedBy ?? null, full.status, full.createdAt)
    } finally { db.close() }
    return full
  }

  get(id: string): ApprovalRequest | undefined {
    const db = this.open()
    try {
      // Accept a unique id prefix, so the CLI can take the short id it prints
      const rows = db.prepare('SELECT * FROM approvals WHERE id LIKE ? LIMIT 2').all(`${id}%`) as Row[]
      return rows.length === 1 ? toRequest(rows[0]) : undefined
    } finally { db.close() }
  }

  list(opts: { status?: ApprovalStatus; limit?: number } = {}): ApprovalRequest[] {
    const db = this.open()
    try {
      const rows = opts.status
        ? db.prepare('SELECT * FROM approvals WHERE status = ? ORDER BY createdAt DESC LIMIT ?').all(opts.status, opts.limit ?? 50)
        : db.prepare('SELECT * FROM approvals ORDER BY createdAt DESC LIMIT ?').all(opts.limit ?? 50)
      return (rows as Row[]).map(toRequest)
    } finally { db.close() }
  }

  /**
   * Move a request from one status to another. Returns false if it was not in `from`
   * (already decided by someone else), so two approvers cannot both execute it.
   */
  transition(id: string, from: ApprovalStatus, to: ApprovalStatus, result?: string): boolean {
    const db = this.open()
    try {
      const r = db.prepare(
        `UPDATE approvals SET status = ?, decidedAt = COALESCE(decidedAt, ?), result = COALESCE(?, result) WHERE id = ? AND status = ?`
      ).run(to, Date.now(), result ?? null, id, from)
      return r.changes === 1
    } finally { db.close() }
  }
}
