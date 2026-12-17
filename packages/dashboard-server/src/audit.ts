// Audit log: one line per change made through the dashboard (settings, projects, workflows, rules,
// applied files) and per deploy, so the owner can see who changed what and when.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'fs'
import { dirname } from 'path'

export interface AuditEntry {
  at: number
  /** owner = through the dashboard; autopilot = always-on; queue = deploys */
  by: 'owner' | 'autopilot' | 'queue'
  action: string
  project?: string
  detail?: string
  ok: boolean
}

const MAX_BYTES = 2_000_000

export class AuditLog {
  constructor(private file: string) {}

  add(e: Omit<AuditEntry, 'at'>): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      // Rotate once it grows: keep one old file
      if (existsSync(this.file) && statSync(this.file).size > MAX_BYTES) renameSync(this.file, this.file + '.1')
      appendFileSync(this.file, JSON.stringify({ at: Date.now(), ...e, detail: e.detail?.slice(0, 500) }) + '\n')
    } catch { /* the log must never break the action */ }
  }

  list(opts: { limit?: number; project?: string } = {}): AuditEntry[] {
    let lines: string[] = []
    try { lines = readFileSync(this.file, 'utf8').trim().split('\n') } catch { return [] }
    const all = lines.flatMap((l) => { try { return [JSON.parse(l) as AuditEntry] } catch { return [] } })
    return all.filter((e) => !opts.project || e.project === opts.project).reverse().slice(0, Math.min(500, opts.limit ?? 200))
  }
}

/** A short, readable label for a change request (what was asked, without long text). */
export function describeChange(path: string, body: Record<string, unknown>): { action: string; project?: string; detail?: string } | null {
  const m = (re: RegExp) => re.exec(path)
  const dec = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
  const short = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
  let x: RegExpExecArray | null
  if (path === '/api/settings') return { action: 'Changed settings', detail: JSON.stringify(body) }
  if (path === '/api/settings/secret') return { action: 'Saved an AI key', detail: short(body.provider) }
  if (path === '/api/settings/login') return { action: 'Started AI sign-in', detail: short(body.provider) }
  if (path === '/api/integrations/connect') return { action: 'Connected an integration', detail: short(body.id) }
  if (path === '/api/settings/autostart') return { action: body.enabled ? 'Turned on start with Windows' : 'Turned off start with Windows' }
  if (path === '/api/projects') return { action: 'Add project', detail: short(body.path) }
  if (path === '/api/runs') return { action: 'Gave task', project: short(body.project), detail: `${short(body.trade)}: ${short(body.task)}${body.deploy ? ' (+ deploy)' : ''}` }
  if (path === '/api/ask') return { action: 'Asked one AI', project: short(body.project), detail: short(body.model) }
  if (path === '/api/skills') return { action: 'Save skill', detail: short(body.id) }
  if ((x = m(/^\/api\/skills\/([^/]+)\/remove$/))) return { action: 'Delete skill', detail: dec(x[1]) }
  if (path === '/api/agent-templates/draft') return null // only a draft, nothing saved
  if (path === '/api/agent-templates') return { action: 'Saved agent template', detail: short(body.id) }
  if ((x = m(/^\/api\/agent-templates\/([^/]+)\/remove$/))) return { action: 'Deleted agent template', detail: dec(x[1]) }
  if ((x = m(/^\/api\/queue\/([^/]+)\/(approve|cancel|retry|move)$/))) {
    const names: Record<string, string> = { approve: 'Approved deploy', cancel: 'Cancelled task', retry: 'Re-ran task', move: 'Reordered queue' }
    return { action: names[x[2]], detail: x[1].slice(0, 8) }
  }
  if ((x = m(/^\/api\/runs\/([^/]+)\/([^/]+)\/(apply|deploy)$/))) {
    return x[3] === 'apply'
      ? { action: 'Apply files to the project', project: dec(x[1]), detail: `${x[2]}: ${(body.paths as string[] | undefined)?.join(', ') ?? ''}` }
      : { action: body.approved ? 'Deploy (approved)' : 'Queued deploy', project: dec(x[1]), detail: x[2] }
  }
  if (path === '/api/runs/stop') return { action: 'Stopped all work' }
  if ((x = m(/^\/api\/projects\/([^/]+)(\/.*)?$/))) {
    const project = dec(x[1])
    const rest = x[2] ?? ''
    if (/^\/chat\/[^/]+\/[^/]+$/.test(rest)) return null // talking is not a change
    const table: Array<[RegExp, string]> = [
      [/^$/, 'Changed project settings'],
      [/^\/remove$/, 'Removed project from list'],
      [/^\/team\/([^/]+)$/, 'Edited agent'],
      [/^\/workflows$/, 'Created workflow'],
      [/^\/workflows\/([^/]+)\/remove$/, 'Delete workflow'],
      [/^\/workflows\/([^/]+)\/agents$/, 'Added agent to workflow'],
      [/^\/workflows\/([^/]+)$/, 'Edited workflow'],
      [/^\/rules$/, 'Edited rules'],
      [/^\/lessons\/([^/]+)\/promote$/, 'Turned lesson into rule'],
      [/^\/lessons\/([^/]+)\/remove$/, 'Delete lesson'],
      [/^\/chat\/([^/]+)\/([^/]+)\/clear$/, 'Cleared chat history'],
      [/^\/autopilot$/, 'Changed always-on mode'],
      [/^\/discover$/, 'Asked the PO for improvements'],
      [/^\/backlog$/, 'Added idea'],
      [/^\/backlog\/([^/]+)\/([^/]+)$/, 'Backlog'],
      [/^\/work$/, 'Opened work'],
      [/^\/work\/([^/]+)\/wake$/, 'Woke an agent'],
      [/^\/work\/([^/]+)\/assign$/, 'Assigned work'],
      [/^\/work\/([^/]+)\/comment$/, 'Commented on work'],
      [/^\/work\/([^/]+)\/release$/, 'Released work'],
      [/^\/sessions\/reset$/, 'Reset a CLI session'],
    ]
    for (const [re, action] of table) {
      const k = re.exec(rest)
      if (!k) continue
      const detail = action === 'Backlog' ? `${k[2]} ${k[1]}` : action === 'Added idea' ? short(body.title) : action === 'Changed always-on mode' ? JSON.stringify(body) : k[1] ? dec(k[1]) : undefined
      return { action, project, detail }
    }
    return { action: `POST ${rest}`, project }
  }
  return { action: `POST ${path}` }
}
