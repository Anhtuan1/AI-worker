import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { QUESTIONS_DB, DB_PATH } from '@ai-worker/shared'
import type { PendingQuestion, QuestionPriority, AgentId } from '@ai-worker/shared'
import { randomUUID } from 'crypto'

function getDb(): Database.Database {
  mkdirSync(DB_PATH, { recursive: true })
  const db = new Database(QUESTIONS_DB)
  db.exec(`
    CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      agentId TEXT NOT NULL,
      question TEXT NOT NULL,
      context TEXT NOT NULL,
      priority TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      answeredAt INTEGER,
      answer TEXT
    )
  `)
  return db
}

export function handleQuestionAsk(params: {
  agentId: AgentId
  question: string
  context: string
  priority: QuestionPriority
}): PendingQuestion {
  const db = getDb()
  const q: PendingQuestion = {
    id: randomUUID(),
    agentId: params.agentId,
    question: params.question,
    context: params.context,
    priority: params.priority,
    createdAt: Date.now(),
  }
  db.prepare(
    `INSERT INTO questions (id, agentId, question, context, priority, createdAt)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(q.id, q.agentId, q.question, q.context, q.priority, q.createdAt)
  db.close()
  return q
}

export function listPendingQuestions(): PendingQuestion[] {
  const db = getDb()
  const rows = db.prepare(
    `SELECT * FROM questions WHERE answeredAt IS NULL ORDER BY createdAt ASC`
  ).all() as PendingQuestion[]
  db.close()
  return rows
}

export function answerQuestion(id: string, answer: string): void {
  const db = getDb()
  db.prepare(
    `UPDATE questions SET answer = ?, answeredAt = ? WHERE id = ?`
  ).run(answer, Date.now(), id)
  db.close()
}
