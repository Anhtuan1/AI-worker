import { Command } from 'commander'
import chalk from 'chalk'

export function notificationsCommand(): Command {
  return new Command('notifications')
    .description('Show team notifications (GitHub pushes, Jira updates)')
    .action(() => {
      console.log(chalk.gray('No notifications yet. Set up GitHub webhook in Plan 3.'))
    })
}
