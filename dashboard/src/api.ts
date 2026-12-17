// Same origin as the page (also https through `tailscale serve`); ?port= points the Vite dev server at the API
const port = new URLSearchParams(window.location.search).get('port')
export const apiBase = port ? `${window.location.protocol}//${window.location.hostname}:${port}` : window.location.origin

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${apiBase}${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  // A phone whose sign-in was removed: reloading shows the login page
  if (r.status === 401 && !location.hostname.match(/^(localhost|127\.0\.0\.1|\[::1\])$/)) { location.reload(); throw new Error('Signed out') }
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }))
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
  return j as T
}

export interface AutopilotStatus {
  enabled: boolean; mode: 'propose' | 'build'; goal: string; maxRunsPerDay: number; minGapMinutes: number
  deploy: 'never' | 'ask' | 'auto'; autoApply: boolean; runsToday: number; lastStart: number | null; master: boolean
}
/** A folder path as typed or pasted (Explorer's "Copy as path" adds quotes). */
export const cleanPath = (s: string): string => s.trim().replace(/^["']+|["']+$/g, '').trim()

export interface ControlProject {
  name: string; path: string; defaultTrade?: string; models?: Record<string, string>; deploy?: string | null
  autopilot?: AutopilotStatus; busy?: boolean
  profile?: { summary?: string; description?: string; work?: string; stack?: string[] }
  trades: Array<{ id: string; name: string; description: string; status: string; agents: string[]; starterTasks: string[] }>
}
export interface RunInfo {
  project: string; id: string; status: string; startedAt: number; finishedAt?: number
  trade: string; task: string; verdict?: string
}
export interface RunDetail extends RunInfo {
  dir: string; summary: string; steps: string[]
  checks: Array<{ id: string; file?: string; status: string; detail: string }>
  files: Array<{ path: string; size: number; state: 'new' | 'changed' | 'same' | 'locked'; deployable: boolean; added?: number; removed?: number }>
  /** PNGs the run saved under its own browser/ folder. */
  shots?: string[]
  /** Project path of the UI report folder, when the tester wrote one. */
  uiReport?: string | null
  /** Images inside uiReport, relative to the project. */
  uiShots?: string[]
  /** What the team said during the run, in order. */
  chat?: Array<{ agentId: string; name: string; emoji?: string; text: string; to?: string; revision: number; at: number }>
}

export interface BacklogItem {
  id: string; title: string; task: string; why?: string; impact: number; effort: number; risk: 'low' | 'medium' | 'high'
  area?: string; status: 'proposed' | 'approved' | 'queued' | 'done' | 'failed' | 'rejected'; source: 'po' | 'owner'
  createdAt: number; updatedAt?: number; queueId?: string; runId?: string; note?: string
}
export interface TeamAgent {
  id: string; name: string; emoji: string; role: string; tier: string; model: string
  modelOverride: boolean; instructions: string; customInstructions: boolean; skills: string[]
}
export interface Skill { id: string; name: string; description: string; tags: string[]; body: string; scope: 'built-in' | 'user' | 'project' }
export interface WorkflowAgent { id: string; name: string; emoji: string; role: string; tier: 'reasoning' | 'fast'; tools: string[]; hands: string[]; color: string; receivesChecks?: boolean; instructions: string; from?: string[]; sendBackTo?: string }
export interface AgentTemplate {
  id: string; name: string; emoji: string; category: string; role: string; tier: 'reasoning' | 'fast'; reviewer: boolean; shell: boolean
  skills: string[]; tags: string[]; inputs: string; outputs: string; instructions: string; scope: 'built-in' | 'user'
}
export interface AgentDraft extends Omit<AgentTemplate, 'id' | 'scope' | 'tags'> { from: string[]; sendBackTo: string | null; after: string | null }
export interface Workflow {
  id: string; name: string; description: string; status: string; source: 'built-in' | 'project'; overridesBuiltIn: boolean
  agents: WorkflowAgent[]; pipeline: string[]; maxRevisions: number; starterTasks: string[]; shellAllow: string[]
  deliverable: string; humanGates: string[]; businessRules: Array<{ id: string; description: string }>
}
export interface ChatMessage { role: 'user' | 'assistant'; content: string; at: number; commands?: Array<{ cmd: string; code: number | null; refused?: string }> }
export interface Rules { business: Array<{ id: string; description: string; trade: string | null; enabled: boolean }>; timeoutSec: number; retries: number }
export interface ProviderInfo {
  id: string; label: string; cost: string; available: boolean; needs: string[]; vision: boolean; models: string[]
  connect?: 'cli' | 'key' | 'local'
  secret?: string | null
}
export interface Pack { id: string; name: string; description: string; status: string; agents: string[] }
export interface Settings { maxParallel: number; autopilot: boolean; providers: ProviderInfo[]; packs: Pack[] }

export interface AuditEntry { at: number; by: 'owner' | 'autopilot' | 'queue'; action: string; project?: string; detail?: string; ok: boolean }
export interface Autostart { supported: boolean; enabled: boolean; port: number; file?: string; log?: string }
export interface Lesson { id: string; at: number; trade: string; agent: string; reviewer: string; text: string; run?: string; hits: number }

export interface QueueItem {
  id: string; kind: 'task' | 'deploy'; project: string; trade?: string; task?: string; after?: string; runs?: string[]
  approved?: boolean; source?: 'owner' | 'autopilot'; backlogId?: string; tokens?: number; status: 'queued' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped' | 'cancelled'
  createdAt: number; startedAt?: number; finishedAt?: number; runId?: string; verdict?: string; note?: string
}

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/** Status chip text + class for a run. */
export function runBadge(r: Pick<RunInfo, 'status' | 'verdict'> & { trade?: string }): { text: string; cls: string } {
  if (r.status === 'running') return { text: '● Running', cls: 'run' }
  if (r.status === 'stopped') return { text: '■ Stopped', cls: 'warn' }
  if (r.status === 'interrupted') return { text: '■ Interrupted', cls: 'warn' }
  if (r.status === 'error') return { text: '✗ Error', cls: 'bad' }
  if (r.trade === 'deploy') return r.verdict === 'approved' ? { text: '✓ Deployed', cls: 'ok' } : { text: '✗ Deploy failed', cls: 'bad' }
  if (r.verdict === 'approved') return { text: '✓ Reviewer approved', cls: 'ok' }
  if (r.verdict === 'rejected') return { text: '✗ Reviewer rejected', cls: 'bad' }
  return { text: '✓ Done', cls: 'ok' }
}
