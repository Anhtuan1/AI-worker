// packages/dashboard-server/src/webhooks.ts
import { createHmac, timingSafeEqual } from 'crypto'
import type { TeamNotification } from '@ai-worker/shared'

export type NotificationDraft = Omit<TeamNotification, 'id' | 'createdAt' | 'readAt'>

/** Verify an `X-Hub-Signature-256: sha256=<hex>` header (GitHub; Jira uses the same scheme). */
export function verifyHubSignature(secret: string, rawBody: Buffer | string, header: string | undefined): boolean {
  if (!header?.startsWith('sha256=')) return false
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'))
  const got = Buffer.from(header)
  return got.length === expected.length && timingSafeEqual(got, expected)
}

const short = (sha?: string) => (sha ?? '').slice(0, 7)
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** Turn a GitHub webhook event into a notification. Returns null for events we do not surface. */
export function parseGithubEvent(event: string, p: any): NotificationDraft | null {
  const repo = p?.repository?.full_name ?? 'unknown repo'
  switch (event) {
    case 'push': {
      if (p.deleted) return null
      const branch = String(p.ref ?? '').replace('refs/heads/', '')
      const commits: any[] = p.commits ?? []
      const files = new Set<string>()
      for (const c of commits) for (const f of [...(c.added ?? []), ...(c.modified ?? []), ...(c.removed ?? [])]) files.add(f)
      const actor = p.pusher?.name ?? p.sender?.login
      return {
        source: 'github', event: 'push', actor,
        title: `${actor ?? 'Someone'} pushed to ${repo}:${branch}`,
        detail: `${plural(commits.length, 'commit')}, ${plural(files.size, 'file')} changed` +
          (p.head_commit?.message ? ` — ${String(p.head_commit.message).split('\n')[0]}` : ''),
        url: p.compare ?? p.head_commit?.url,
      }
    }
    case 'pull_request': {
      const pr = p.pull_request ?? {}
      if (!['opened', 'reopened', 'closed', 'ready_for_review', 'review_requested'].includes(p.action)) return null
      const action = p.action === 'closed' ? (pr.merged ? 'merged' : 'closed') : p.action.replace(/_/g, ' ')
      return {
        source: 'github', event: `pull_request.${action}`, actor: p.sender?.login,
        title: `PR #${pr.number} ${action} in ${repo}`,
        detail: `${pr.title ?? ''} (${pr.head?.ref ?? '?'} → ${pr.base?.ref ?? '?'})`,
        url: pr.html_url,
      }
    }
    case 'pull_request_review': {
      if (p.action !== 'submitted') return null
      const state = String(p.review?.state ?? '').toLowerCase().replace(/_/g, ' ')
      return {
        source: 'github', event: 'pull_request_review', actor: p.sender?.login,
        title: `PR #${p.pull_request?.number} ${state} by ${p.sender?.login ?? 'reviewer'}`,
        detail: p.pull_request?.title ?? '',
        url: p.review?.html_url,
      }
    }
    case 'issues': {
      if (!['opened', 'closed', 'reopened'].includes(p.action)) return null
      return {
        source: 'github', event: `issues.${p.action}`, actor: p.sender?.login,
        title: `Issue #${p.issue?.number} ${p.action} in ${repo}`,
        detail: p.issue?.title ?? '',
        url: p.issue?.html_url,
      }
    }
    case 'workflow_run': {
      if (p.action !== 'completed' || p.workflow_run?.conclusion === 'success') return null
      const run = p.workflow_run
      return {
        source: 'github', event: 'workflow_run.failed', actor: run?.actor?.login,
        title: `CI ${run?.conclusion} in ${repo}: ${run?.name}`,
        detail: `${run?.head_branch} @ ${short(run?.head_sha)}`,
        url: run?.html_url,
      }
    }
    default:
      return null
  }
}

/** Jira Cloud webhook (jira:issue_created / jira:issue_updated / comment_created). */
export function parseJiraEvent(p: any, baseUrl?: string): NotificationDraft | null {
  const issue = p?.issue
  const key = issue?.key
  const url = key && baseUrl ? `${baseUrl.replace(/\/+$/, '')}/browse/${key}` : undefined
  const actor = p?.user?.displayName ?? p?.comment?.author?.displayName
  switch (p?.webhookEvent) {
    case 'jira:issue_created':
      return { source: 'jira', event: 'issue_created', actor, title: `${key} created`, detail: issue?.fields?.summary ?? '', url }
    case 'jira:issue_updated': {
      const items: any[] = p.changelog?.items ?? []
      const changes = items.map((i) => (i.field === 'status' ? `status ${i.fromString} → ${i.toString}` : i.field)).join(', ')
      return {
        source: 'jira', event: 'issue_updated', actor,
        title: `${key} updated`,
        detail: `${issue?.fields?.summary ?? ''}${changes ? ` — ${changes}` : ''}`,
        url,
      }
    }
    case 'comment_created':
      return {
        source: 'jira', event: 'comment_created', actor,
        title: `New comment on ${key ?? 'an issue'}`,
        detail: String(typeof p.comment?.body === 'string' ? p.comment.body : '').slice(0, 200),
        url,
      }
    default:
      return null
  }
}

/** Figma webhook v2 (FILE_UPDATE, FILE_VERSION_UPDATE, FILE_COMMENT, LIBRARY_PUBLISH). */
export function parseFigmaEvent(p: any): NotificationDraft | null {
  const url = p?.file_key ? `https://www.figma.com/design/${p.file_key}` : undefined
  const file = p?.file_name ?? p?.file_key ?? 'a file'
  const actor = p?.triggered_by?.handle
  switch (p?.event_type) {
    case 'FILE_UPDATE':
      return { source: 'figma', event: 'file_update', actor, title: `Figma file changed: ${file}`, detail: 'Design edited — planner may need to re-read it', url }
    case 'FILE_VERSION_UPDATE':
      return { source: 'figma', event: 'file_version_update', actor, title: `New Figma version: ${file}`, detail: p.label ?? p.description ?? '', url }
    case 'FILE_COMMENT': {
      const text = (p.comment ?? []).map((c: any) => c.text ?? '').join('')
      return { source: 'figma', event: 'file_comment', actor, title: `Comment on ${file}`, detail: text.slice(0, 200), url }
    }
    case 'LIBRARY_PUBLISH':
      return { source: 'figma', event: 'library_publish', actor, title: `Library published: ${file}`, detail: p.description ?? '', url }
    default:
      return null
  }
}
