import { Command } from 'commander'
import chalk from 'chalk'
import { NotificationStore, integrationStatus } from '@ai-worker/mcp-server'
import type { TeamNotification } from '@ai-worker/shared'

const ICON: Record<string, string> = { github: '🐙', jira: '📌', figma: '🎨', slack: '💬' }

export function notificationsCommand(): Command {
  return new Command('notifications')
    .description('Show team notifications (GitHub pushes/PRs, Jira updates, Figma changes)')
    .option('-a, --all', 'Include notifications already read')
    .option('-n, --limit <n>', 'How many to show', '20')
    .option('--read', 'Mark everything shown as read')
    .option('--status', 'Show which integrations are configured')
    .action((opts: { all?: boolean; limit: string; read?: boolean; status?: boolean }) => {
      if (opts.status) {
        console.log(chalk.bold('\n Integrations:\n'))
        for (const i of integrationStatus()) {
          const api = i.connected ? chalk.green('API ✓') : chalk.gray(`API ✗ (missing ${i.missing.join(', ')})`)
          const hook = i.id === 'slack' ? '' : i.webhookSecured ? chalk.green('  webhook ✓') : chalk.gray('  webhook ✗')
          console.log(`  ${ICON[i.id]} ${i.name.padEnd(7)} ${api}${hook}`)
        }
        console.log()
        return
      }

      const store = new NotificationStore()
      const items = store.list({ unreadOnly: !opts.all, limit: parseInt(opts.limit) || 20 })
      if (!items.length) {
        console.log(chalk.gray(opts.all
          ? 'No notifications yet. Point a GitHub/Jira/Figma webhook at http://<host>:4000/webhooks/<service> (see docs/collaboration.md).'
          : 'No unread notifications. Use --all to see older ones.'))
        return
      }
      console.log()
      for (const n of items) printNotification(n)
      if (opts.read) {
        for (const n of items) store.markRead(n.id)
        console.log(chalk.gray(`Marked ${items.length} as read.`))
      }
    })
}

function printNotification(n: TeamNotification): void {
  const when = new Date(n.createdAt).toLocaleString()
  const title = n.readAt ? chalk.white(n.title) : chalk.bold.cyan(n.title)
  console.log(` ${ICON[n.source] ?? '•'} ${title}  ${chalk.gray(when)}`)
  if (n.detail) console.log(`    ${n.detail}`)
  if (n.url) console.log(chalk.gray(`    ${n.url}`))
  console.log()
}
