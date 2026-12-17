/** Optional continuity for a local CLI model. Absent means a fresh, stateless call. */
export interface CliCall {
  /** Resume this session. A UUID the CLI itself issued, or one we assigned. */
  resumeSessionId?: string
  /** Assign this id when there is nothing to resume. */
  newSessionId?: string
  /**
   * Stable empty folder for this agent in this project.
   * Not the project source tree. Used only so a later resume sees the same directory.
   */
  cwd?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function sessionIdOf(value: unknown): string | undefined {
  const s = String(value ?? '').trim()
  return UUID.test(s) ? s : undefined
}

/** A caller-supplied directory, or nothing when it could escape. */
export function sessionCwd(cwd: string | undefined, fallback: string): string {
  // POSIX /x/y or Windows C:\x\y (either slash); never a relative path or one that climbs with ..
  if (!cwd || !(cwd.startsWith('/') || /^[A-Za-z]:[\\/]/.test(cwd)) || cwd.split(/[\\/]/).includes('..')) return fallback
  return cwd
}
