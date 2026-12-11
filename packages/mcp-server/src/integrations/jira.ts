import { requestJson, requireEnv, type FetchLike } from './http.js'

export interface JiraIssue {
  id: string
  title: string
  description: string
  status: string
  assignee?: string
  url: string
}

/** Jira Cloud REST v3 client (basic auth: email + API token). */
export class JiraClient {
  private readonly base: string

  constructor(
    baseUrl: string,
    private readonly email: string,
    private readonly token: string,
    private readonly fetchFn: FetchLike = fetch
  ) {
    this.base = baseUrl.replace(/\/+$/, '')
  }

  static fromEnv(fetchFn?: FetchLike): JiraClient {
    const [base, email, token] = requireEnv('jira', 'JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN')
    return new JiraClient(base, email, token, fetchFn)
  }

  private req<T>(path: string, opts: Parameters<typeof requestJson>[3] = {}) {
    const auth = Buffer.from(`${this.email}:${this.token}`).toString('base64')
    return requestJson<T>('jira', this.fetchFn, `${this.base}/rest/api/3${path}`, {
      ...opts,
      headers: { Authorization: `Basic ${auth}`, ...opts.headers },
    })
  }

  async read(ticketId: string): Promise<JiraIssue> {
    const issue = await this.req<{
      key: string
      fields: { summary: string; description: unknown; status?: { name: string }; assignee?: { displayName: string } | null }
    }>(`/issue/${encodeURIComponent(ticketId)}?fields=summary,description,status,assignee`)
    return {
      id: issue!.key,
      title: issue!.fields.summary,
      description: adfToText(issue!.fields.description).trim(),
      status: issue!.fields.status?.name ?? 'Unknown',
      assignee: issue!.fields.assignee?.displayName,
      url: `${this.base}/browse/${issue!.key}`,
    }
  }

  async create(params: { projectKey: string; title: string; description: string; issueType?: string }): Promise<{ id: string; url: string }> {
    const res = await this.req<{ key: string }>('/issue', {
      method: 'POST',
      body: {
        fields: {
          project: { key: params.projectKey },
          summary: params.title,
          description: textToAdf(params.description),
          issuetype: { name: params.issueType ?? 'Task' },
        },
      },
    })
    return { id: res!.key, url: `${this.base}/browse/${res!.key}` }
  }
}

/** Flatten an Atlassian Document Format node to plain text. */
export function adfToText(node: unknown): string {
  if (node == null) return ''
  if (typeof node === 'string') return node
  const n = node as { type?: string; text?: string; content?: unknown[] }
  if (n.type === 'text') return n.text ?? ''
  if (n.type === 'hardBreak') return '\n'
  const inner = (n.content ?? []).map(adfToText).join('')
  const block = ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote']
  return n.type && block.includes(n.type) ? inner + '\n' : inner
}

/** Wrap plain text (paragraphs split on blank lines) as an ADF document. */
export function textToAdf(text: string): object {
  const paras = text.split(/\n{2,}/).filter((p) => p.trim())
  return {
    type: 'doc',
    version: 1,
    content: (paras.length ? paras : ['']).map((p) => ({
      type: 'paragraph',
      content: p.split('\n').flatMap((line, i) => [
        ...(i > 0 ? [{ type: 'hardBreak' }] : []),
        ...(line ? [{ type: 'text', text: line }] : []),
      ]),
    })),
  }
}
