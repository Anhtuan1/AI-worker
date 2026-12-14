import { existsSync } from 'fs'
import { delimiter, join } from 'path'
import type { IntegrationStatus, IntegrationId } from '@ai-worker/shared'

function githubCliOnPath(env: NodeJS.ProcessEnv): boolean {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  return (env.PATH ?? env.Path ?? '').split(delimiter).some((d) => d && exts.some((e) => existsSync(join(d, 'gh' + e))))
}

const SPEC: Array<{ id: IntegrationId; name: string; api: string[]; webhook?: string }> = [
  { id: 'github', name: 'GitHub', api: ['GITHUB_TOKEN'], webhook: 'GITHUB_WEBHOOK_SECRET' },
  { id: 'jira', name: 'Jira', api: ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN'], webhook: 'JIRA_WEBHOOK_SECRET' },
  { id: 'figma', name: 'Figma', api: ['FIGMA_API_TOKEN'], webhook: 'FIGMA_WEBHOOK_PASSCODE' },
  { id: 'slack', name: 'Slack', api: ['SLACK_BOT_TOKEN'] },
]

/** Which integrations are configured, from env vars only (never returns the values). */
export function integrationStatus(env: NodeJS.ProcessEnv = process.env): IntegrationStatus[] {
  return SPEC.map((s) => {
    const missing = s.api.filter((k) => isPlaceholder(env[k]))
    return {
      id: s.id,
      name: s.name,
      connected: missing.length === 0,
      webhookSecured: !!s.webhook && !isPlaceholder(env[s.webhook]),
      missing,
      ...(s.id === 'github' ? { cli: githubCliOnPath(env) } : {}),
    }
  })
}

/** Unset, or still the sample value copied from .env.example */
function isPlaceholder(v?: string): boolean {
  return !v || /^your_|yourorg\.|you@example\.com/.test(v)
}
