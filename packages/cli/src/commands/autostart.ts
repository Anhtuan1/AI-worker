import { Command } from 'commander'
import chalk from 'chalk'
import { autostartState, setAutostart } from '../autostart.js'

/** Start the dashboard (and always-on) when you log in to Windows. */
export function autostartCommand(): Command {
  return new Command('autostart')
    .description('Start the dashboard when you log in to Windows, so always-on keeps working (on | off | status)')
    .argument('[state]', 'on, off or status', 'status')
    .option('--port <port>', 'Port', '4000')
    .action((state: string, opts: { port: string }) => {
      const s = state === 'on' ? setAutostart(true, parseInt(opts.port)) : state === 'off' ? setAutostart(false) : autostartState()
      if (!s.supported) { console.log(chalk.yellow('Only on Windows for now.')); return }
      console.log(s.enabled ? chalk.green(`On: the dashboard starts at log-in on port ${s.port}.`) : chalk.gray('Off.'))
      if (s.enabled) console.log(chalk.gray(`Launcher: ${s.file}\nLog: ${s.log}`))
    })
}
