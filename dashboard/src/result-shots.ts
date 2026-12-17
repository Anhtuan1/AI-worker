// Pictures on the Results screen. A png opened as text looks like code.

const IMAGE = /\.(png|jpe?g|gif|webp)$/i

export function isImagePath(path: string): boolean {
  return IMAGE.test(path.split(/[?#]/)[0])
}

export interface ShotRef { src: string; label: string }

export interface ShotRun {
  project: string
  id: string
  shots?: string[]
  uiShots?: string[]
  files?: Array<{ path: string }>
}

/** Run screenshots, UI-report shots, and images delivered into the run folder. */
export function resultShots(run: ShotRun, apiBase: string): ShotRef[] {
  const runRaw = (rel: string) =>
    `${apiBase}/api/runs/${encodeURIComponent(run.project)}/${encodeURIComponent(run.id)}/raw?path=${encodeURIComponent(rel)}`
  const projectRaw = (rel: string) =>
    `${apiBase}/api/projects/${encodeURIComponent(run.project)}/raw?path=${encodeURIComponent(rel)}`
  const seen = new Set<string>()
  const out: ShotRef[] = []
  const add = (src: string, label: string) => {
    if (seen.has(label)) return
    seen.add(label)
    out.push({ src, label })
  }
  for (const path of run.shots ?? []) if (isImagePath(path)) add(runRaw(path), path)
  for (const path of run.uiShots ?? []) if (isImagePath(path)) add(projectRaw(path), path)
  for (const file of run.files ?? []) {
    if (isImagePath(file.path)) add(runRaw(`deliverables/${file.path}`), file.path)
  }
  return out
}
