import { resolve } from 'path'
import { existsSync } from 'fs'
import { fileURLToPath } from 'url'

/** Locate the built dashboard (repo-root/dashboard/dist), whether running from a bundle or from src. */
export function findDashboardDist(): string | undefined {
  const here = fileURLToPath(new URL('.', import.meta.url))
  for (const up of [3, 4]) {
    const dir = resolve(here, ...Array(up).fill('..'), 'dashboard', 'dist')
    if (existsSync(resolve(dir, 'index.html'))) return dir
  }
  return undefined
}
