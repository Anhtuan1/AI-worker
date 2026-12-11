import { Command } from 'commander'
import chalk from 'chalk'
import Database from 'better-sqlite3'
import { HISTORY_DB, DB_PATH } from '@ai-worker/shared'
import { mkdirSync, existsSync } from 'fs'

export function historyCommand(): Command {
  return new Command('history')
    .description('Show pipeline run history')
    .option('-n, --limit <n>', 'Number of runs to show', '10')
    .action((opts: { limit: string }) => {
      mkdirSync(DB_PATH, { recursive: true })
      if (!existsSync(HISTORY_DB)) {
        console.log(chalk.gray('No history yet.'))
        return
      }
      const db = new Database(HISTORY_DB)
      // Create table if not exists (may be first access)
      db.exec(`CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        preset TEXT NOT NULL,
        task TEXT NOT NULL,
        status TEXT NOT NULL,
        startedAt INTEGER NOT NULL
      )`)
      const rows = db
        .prepare('SELECT * FROM runs ORDER BY startedAt DESC LIMIT ?')
        .all(parseInt(opts.limit)) as Array<{
          id: string; preset: string; task: string; status: string; startedAt: number
        }>
      db.close()

      if (rows.length === 0) {
        console.log(chalk.gray('No history yet.'))
        return
      }

      for (const row of rows) {
        const icon = row.status === 'done' ? chalk.green('✓') : row.status === 'error' ? chalk.red('✗') : chalk.yellow('◐')
        const date = new Date(row.startedAt).toLocaleString()
        console.log(`${icon} [${row.preset}] ${row.task.slice(0, 60)} — ${chalk.gray(date)}`)
      }
    })
}
