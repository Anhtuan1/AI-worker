import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'

export interface GlobalSettings {
  /** Runs at the same time, across projects (one per project) */
  maxParallel: number
  /** Master switch for every project's always-on mode */
  autopilot: boolean
}

const DEFAULTS: GlobalSettings = { maxParallel: 2, autopilot: true }

export class SettingsStore {
  constructor(private file: string) {}

  get(): GlobalSettings {
    try { return { ...DEFAULTS, ...(JSON.parse(readFileSync(this.file, 'utf8')) as Partial<GlobalSettings>) } } catch { return { ...DEFAULTS } }
  }

  set(patch: Partial<GlobalSettings>): GlobalSettings {
    const next = { ...this.get() }
    if (patch.maxParallel !== undefined) {
      const n = Math.round(Number(patch.maxParallel))
      if (!(n >= 1 && n <= 8)) throw new Error('Parallel tasks must be between 1 and 8')
      next.maxParallel = n
    }
    if (patch.autopilot !== undefined) next.autopilot = patch.autopilot === true
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(next, null, 2))
    return next
  }
}
