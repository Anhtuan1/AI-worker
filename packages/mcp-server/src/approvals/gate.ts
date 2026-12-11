import { EXTERNAL_WRITE_TOOLS } from '@ai-worker/shared'
import type { ApprovalRequest } from '@ai-worker/shared'
import { ApprovalStore } from './store.js'
import { handleGithubPush, handleGithubPr } from '../tools/github.js'
import { handleJiraCreate } from '../tools/jira.js'
import { handleSlackSend } from '../tools/slack.js'

export type ExternalWriteTool = (typeof EXTERNAL_WRITE_TOOLS)[number]

interface ToolSpec<P> {
  summary(p: P): string
  exec(p: P): Promise<string>
}

const clip = (s: string, n = 80) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

type PushP = Parameters<typeof handleGithubPush>[0]
type PrP = Parameters<typeof handleGithubPr>[0]
type JiraP = Parameters<typeof handleJiraCreate>[0]
type SlackP = Parameters<typeof handleSlackSend>[0]

export const EXTERNAL_TOOLS: { [K in ExternalWriteTool]: ToolSpec<any> } = {
  github_push: {
    summary: (p: PushP) => `Push ${p.files.length} file(s) to ${p.repo}:${p.branch} — "${clip(p.message)}"`,
    exec: async (p: PushP) => {
      const r = await handleGithubPush(p)
      return `Pushed ${r.sha.slice(0, 7)} to ${p.branch}${r.createdBranch ? ' (new branch)' : ''}: ${r.url}`
    },
  },
  github_pr: {
    summary: (p: PrP) => `Open PR in ${p.repo}: ${p.head} → ${p.base} — "${clip(p.title)}"`,
    exec: async (p: PrP) => {
      const r = await handleGithubPr(p)
      return `PR #${r.number}: ${r.url}`
    },
  },
  jira_create: {
    summary: (p: JiraP) => `Create ${p.issueType ?? 'Task'} in Jira ${p.projectKey} — "${clip(p.title)}"`,
    exec: async (p: JiraP) => {
      const r = await handleJiraCreate(p)
      return `Created: ${r.id} — ${r.url}`
    },
  },
  slack_send: {
    summary: (p: SlackP) => `Post to Slack ${p.channel}: "${clip(p.text)}"`,
    exec: async (p: SlackP) => {
      const r = await handleSlackSend(p)
      return `Sent to ${r.channel} (ts ${r.ts})`
    },
  },
}

/**
 * Tools that skip approval. AI_WORKER_AUTO_APPROVE: comma list of tool names, or "*".
 * Default: none — every external write waits for a person.
 */
export function autoApproved(tool: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const list = (env.AI_WORKER_AUTO_APPROVE ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return list.includes('*') || list.includes(tool)
}

export interface GateResult {
  executed: boolean
  text: string
  approval?: ApprovalRequest
}

/** Run an external write now if auto-approved, else queue it and tell the caller it is waiting. */
export async function gatedCall(
  tool: ExternalWriteTool,
  params: Record<string, unknown>,
  opts: { store?: ApprovalStore; env?: NodeJS.ProcessEnv; requestedBy?: string } = {}
): Promise<GateResult> {
  const spec = EXTERNAL_TOOLS[tool]
  if (autoApproved(tool, opts.env)) {
    return { executed: true, text: await spec.exec(params) }
  }
  const store = opts.store ?? new ApprovalStore()
  const approval = store.create({ tool, params, summary: spec.summary(params), requestedBy: opts.requestedBy })
  return {
    executed: false,
    approval,
    text:
      `Not executed yet — waiting for human approval (id ${approval.id.slice(0, 8)}): ${approval.summary}. ` +
      `Check later with approval_status. Do not retry the same call.`,
  }
}

/** Approve and execute. Throws if the request is unknown or already decided. */
export async function approveAndRun(id: string, store = new ApprovalStore()): Promise<ApprovalRequest> {
  const req = store.get(id)
  if (!req) throw new Error(`No approval request matches "${id}"`)
  if (!store.transition(req.id, 'pending', 'approved')) throw new Error(`Request ${req.id.slice(0, 8)} is already ${req.status}`)
  const spec = EXTERNAL_TOOLS[req.tool as ExternalWriteTool]
  if (!spec) {
    store.transition(req.id, 'approved', 'failed', `Unknown tool ${req.tool}`)
  } else {
    try {
      store.transition(req.id, 'approved', 'executed', await spec.exec(req.params))
    } catch (e) {
      store.transition(req.id, 'approved', 'failed', (e as Error).message)
    }
  }
  return store.get(req.id)!
}

export function reject(id: string, reason = 'Rejected by user', store = new ApprovalStore()): ApprovalRequest {
  const req = store.get(id)
  if (!req) throw new Error(`No approval request matches "${id}"`)
  if (!store.transition(req.id, 'pending', 'rejected', reason)) throw new Error(`Request ${req.id.slice(0, 8)} is already ${req.status}`)
  return store.get(req.id)!
}
