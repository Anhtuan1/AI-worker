// Start the dashboard (and so always-on) when the owner logs in to Windows: a small hidden launcher in
// the user's Startup folder. No admin rights, no scheduled task; removing the file turns it off.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { homedir } from 'os'
import { fileURLToPath } from 'url'
import { DB_PATH } from '@ai-worker/shared'

export interface AutostartState { supported: boolean; enabled: boolean; port: number; file?: string; log?: string }

const startupDir = () => join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
const launcher = () => join(startupDir(), 'AI-Worker.vbs')
const script = () => join(DB_PATH, 'autostart.cmd')
const logFile = () => join(DB_PATH, 'server.log')

/** The CLI entry this process runs from (dist/index.js). */
function cliEntry(): string {
  const arg = process.argv[1]
  if (arg && /index\.(c?js|mjs)$/.test(arg) && existsSync(arg)) return resolve(arg)
  return join(dirname(fileURLToPath(import.meta.url)), 'index.js')
}

export function autostartState(): AutostartState {
  if (process.platform !== 'win32') return { supported: false, enabled: false, port: 4000 }
  const enabled = existsSync(launcher())
  let port = 4000
  try { port = Number(/--port (\d+)/.exec(readFileSync(script(), 'utf8'))?.[1]) || 4000 } catch { /* not set up */ }
  return { supported: true, enabled, port, file: launcher(), log: logFile() }
}

export function setAutostart(on: boolean, port = 4000): AutostartState {
  if (process.platform !== 'win32') throw new Error('Start-with-system is only supported on Windows for now')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port')
  if (on) {
    mkdirSync(DB_PATH, { recursive: true })
    writeFileSync(script(), [
      '@echo off',
      'cd /d "%USERPROFILE%"',
      `"${process.execPath}" "${cliEntry()}" ui --port ${port} >> "${logFile()}" 2>&1`,
      '',
    ].join('\r\n'))
    mkdirSync(startupDir(), { recursive: true })
    // Window style 0 = hidden; do not wait
    writeFileSync(launcher(), `CreateObject("WScript.Shell").Run """${script()}""", 0, False\r\n`)
  } else if (existsSync(launcher())) {
    // Keep the old launcher next to the script rather than deleting it
    renameSync(launcher(), join(DB_PATH, 'AI-Worker.vbs.off'))
  }
  return autostartState()
}
