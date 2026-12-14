// Save GitHub, Jira, Figma and Slack credentials into .env, after the service accepts them.
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { delimiter, join } from 'path'
import { writeEnvVars } from './provider-connect.js'

const SAMPLE = /^your_|yourorg\.|you@example\.com/

export interface ConnectInput {
  id: string
  /** GitHub only: take the token from `gh auth token` instead of a pasted value. */
  useCli?: boolean
  values?: Record<string, string>
}

interface FieldSpec {
  required: string[]
  optional: string[]
  verify: (values: Record<string, string>, fetchFn: typeof fetch) => Promise<string>
}

const SPEC: Record<string, FieldSpec> = {
  github: { required: ['GITHUB_TOKEN'], optional: ['GITHUB_WEBHOOK_SECRET'], verify: verifyGithub },
  jira: { required: ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN'], optional: ['JIRA_WEBHOOK_SECRET'], verify: verifyJira },
  figma: { required: ['FIGMA_API_TOKEN'], optional: ['FIGMA_WEBHOOK_PASSCODE'], verify: verifyFigma },
  slack: { required: ['SLACK_BOT_TOKEN'], optional: [], verify: verifySlack },
}

const ALLOWED = new Set(Object.values(SPEC).flatMap((s) => [...s.required, ...s.optional]))

export function githubCliInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  return (env.PATH ?? env.Path ?? '').split(delimiter).some((d) => d && exts.some((e) => existsSync(join(d, 'gh' + e))))
}

function ghToken(): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('gh', ['auth', 'token'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e) => reject(new Error(
      (e as NodeJS.ErrnoException).code === 'ENOENT'
        ? 'GitHub CLI is not installed. Install gh, or paste a token.'
        : 'GitHub CLI could not start.',
    )))
    child.on('close', (code) => {
      const token = out.trim()
      if (code === 0 && token && !SAMPLE.test(token)) resolve(token)
      else reject(new Error('GitHub CLI is not signed in. Run "gh auth login" in a terminal, or paste a token.'))
      void err
    })
  })
}

function existing(name: string): string {
  const v = process.env[name]?.trim() ?? ''
  return v && !SAMPLE.test(v) ? v : ''
}

/** Check the credentials, then store them. The returned text never contains a secret. `file` overrides `.env` in tests. */
export async function connectIntegration(input: ConnectInput, deps: { fetch?: typeof fetch; ghToken?: () => Promise<string>; file?: string } = {}): Promise<{ message: string }> {
  const spec = SPEC[input.id]
  if (!spec) throw new Error('Unknown integration')
  const fetchFn = deps.fetch ?? fetch
  const posted = input.values ?? {}
  for (const name of Object.keys(posted)) {
    if (!spec.required.includes(name) && !spec.optional.includes(name)) throw new Error('This value cannot be saved')
  }
  const values: Record<string, string> = {}
  if (input.useCli) {
    if (input.id !== 'github') throw new Error('Only GitHub can use a CLI login')
    values.GITHUB_TOKEN = await (deps.ghToken ?? ghToken)()
  }
  for (const name of spec.required) {
    const v = (posted[name] ?? '').trim() || values[name] || existing(name)
    if (!v) throw new Error(`Paste ${name} first`)
    if (SAMPLE.test(v)) throw new Error(`${name} is still the sample from .env.example`)
    values[name] = v
  }
  for (const name of spec.optional) {
    const v = (posted[name] ?? '').trim()
    if (!v) continue
    if (SAMPLE.test(v)) throw new Error(`${name} is still the sample from .env.example`)
    values[name] = v
  }
  const message = await spec.verify(values, fetchFn)
  const toSave: Record<string, string> = {}
  for (const name of [...spec.required, ...spec.optional]) {
    if (input.useCli && name === 'GITHUB_TOKEN') toSave[name] = values[name]
    else if ((posted[name] ?? '').trim()) toSave[name] = values[name]
  }
  if (Object.keys(toSave).length) writeEnvVars(toSave, ALLOWED, deps.file)
  return { message }
}

async function verifyGithub(values: Record<string, string>, fetchFn: typeof fetch): Promise<string> {
  const res = await fetchFn('https://api.github.com/user', {
    headers: { Authorization: `Bearer ${values.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'ai-worker' },
  })
  const body = await readBody(res)
  if (!res.ok) throw new Error(`GitHub refused the token (${res.status})`)
  const login = typeof body.login === 'string' ? body.login : 'your account'
  return `GitHub connected as ${login}.`
}

async function verifyJira(values: Record<string, string>, fetchFn: typeof fetch): Promise<string> {
  let url: URL
  try { url = new URL(values.JIRA_BASE_URL) } catch { throw new Error('Jira address must be an https URL, like https://your-site.atlassian.net') }
  if (url.protocol !== 'https:') throw new Error('Jira address must start with https://')
  const auth = Buffer.from(`${values.JIRA_EMAIL}:${values.JIRA_API_TOKEN}`).toString('base64')
  const res = await fetchFn(`${url.origin}/rest/api/3/myself`, { headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' } })
  const body = await readBody(res)
  if (!res.ok) throw new Error(`Jira refused the login (${res.status}). Check the site, email and API token.`)
  const who = typeof body.displayName === 'string' ? body.displayName : values.JIRA_EMAIL
  return `Jira connected as ${who}.`
}

async function verifyFigma(values: Record<string, string>, fetchFn: typeof fetch): Promise<string> {
  const res = await fetchFn('https://api.figma.com/v1/me', { headers: { 'X-Figma-Token': values.FIGMA_API_TOKEN } })
  const body = await readBody(res)
  if (!res.ok) throw new Error(`Figma refused the token (${res.status})`)
  const who = typeof body.handle === 'string' ? body.handle : typeof body.email === 'string' ? body.email : 'your account'
  return `Figma connected as ${who}.`
}

async function verifySlack(values: Record<string, string>, fetchFn: typeof fetch): Promise<string> {
  const res = await fetchFn('https://slack.com/api/auth.test', {
    method: 'POST',
    headers: { Authorization: `Bearer ${values.SLACK_BOT_TOKEN}` },
  })
  const body = await readBody(res)
  if (!res.ok || body.ok === false) throw new Error(`Slack refused the token${typeof body.error === 'string' ? ` (${body.error})` : ''}`)
  const who = typeof body.user === 'string' ? body.user : 'the bot'
  const team = typeof body.team === 'string' ? ` in ${body.team}` : ''
  return `Slack connected as ${who}${team}.`
}

async function readBody(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text()
  try { return text ? JSON.parse(text) as Record<string, unknown> : {} } catch { return {} }
}
