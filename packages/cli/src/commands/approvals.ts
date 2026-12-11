import { Command } from 'commander'
import chalk from 'chalk'
import { ApprovalStore, approveAndRun, rejectApproval } from '@ai-worker/mcp-server'
import type { ApprovalRequest } from '@ai-worker/shared'

const COLOR: Record<string, (s: string) => string> = {
  pending: chalk.yellow, approved: chalk.cyan, executed: chalk.green, rejected: chalk.gray, failed: chalk.red,
}

export function approvalsCommand(): Command {
  const cmd = new Command('approvals').description('Review writes that leave the machine (push, PR, Jira, Slack)')

  cmd
    .command('list', { isDefault: true })
    .description('List approval requests (pending by default)')
    .option('-a, --all', 'Include decided requests')
    .option('--show <id>', 'Print the full parameters of one request')
    .action((opts: { all?: boolean; show?: string }) => {
      const store = new ApprovalStore()
      if (opts.show) {
        const a = store.get(opts.show)
        if (!a) { console.error(chalk.red(`No request matches "${opts.show}"`)); process.exitCode = 1; return }
        print(a)
        console.log(JSON.stringify(a.params, null, 2))
        return
      }
      const items = store.list(opts.all ? {} : { status: 'pending' })
      if (!items.length) {
        console.log(chalk.gray(opts.all ? 'No approval requests yet.' : 'Nothing waiting for approval.'))
        return
      }
      console.log()
      items.forEach(print)
      if (!opts.all) console.log(chalk.gray('Approve: ai-worker approvals approve <id> · Reject: ai-worker approvals reject <id> · Details: --show <id>'))
    })

  cmd
    .command('approve <id>')
    .description('Approve a request and execute it now')
    .action(async (id: string) => {
      try {
        const a = await approveAndRun(id)
        print(a)
        if (a.status === 'failed') process.exitCode = 1
      } catch (e) {
        console.error(chalk.red((e as Error).message)); process.exitCode = 1
      }
    })

  cmd
    .command('reject <id>')
    .description('Reject a request; it will never run')
    .option('-r, --reason <text>', 'Reason, visible to the agent via approval_status')
    .action((id: string, opts: { reason?: string }) => {
      try {
        print(rejectApproval(id, opts.reason))
      } catch (e) {
        console.error(chalk.red((e as Error).message)); process.exitCode = 1
      }
    })

  return cmd
}

function print(a: ApprovalRequest): void {
  const status = (COLOR[a.status] ?? chalk.white)(a.status.padEnd(8))
  console.log(` ${chalk.bold(a.id.slice(0, 8))}  ${status}  ${a.summary}`)
  console.log(chalk.gray(`           ${a.tool}${a.requestedBy ? ` · by ${a.requestedBy}` : ''} · ${new Date(a.createdAt).toLocaleString()}`))
  if (a.result) console.log(`           ${a.status === 'failed' ? chalk.red(a.result) : a.result}`)
  console.log()
}
