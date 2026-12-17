import type { ChildProcess } from 'child_process'

let killActive: (() => void) | null = null

/** The model process for the agent that is working. One agent runs at a time. */
export function trackModelProcess(child: ChildProcess): void {
  const kill = () => {
    if (child.exitCode !== null || child.killed) return
    child.kill('SIGTERM')
  }
  killActive = kill
  const clear = () => { if (killActive === kill) killActive = null }
  child.on('close', clear)
  child.on('error', clear)
}

/** End the model process when the user skips or stops that agent. */
export function stopModelProcess(): void {
  const kill = killActive
  killActive = null
  kill?.()
}
