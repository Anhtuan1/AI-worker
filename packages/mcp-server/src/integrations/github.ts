import { requestJson, requireEnv, IntegrationError, type FetchLike } from './http.js'

const API = 'https://api.github.com'

export interface GithubFile {
  path: string
  content: string
}

/**
 * GitHub REST client. Commits go through the Git Data API so several files
 * land in one commit (blob tree → commit → move ref).
 */
export class GithubClient {
  constructor(
    private readonly token: string,
    private readonly fetchFn: FetchLike = fetch
  ) {}

  static fromEnv(fetchFn?: FetchLike): GithubClient {
    const [token] = requireEnv('github', 'GITHUB_TOKEN')
    return new GithubClient(token, fetchFn)
  }

  private req<T>(path: string, opts: Parameters<typeof requestJson>[3] = {}) {
    return requestJson<T>('github', this.fetchFn, `${API}${path}`, {
      ...opts,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ai-worker',
        ...opts.headers,
      },
    })
  }

  /** Commit files to a branch. Creates the branch from the default branch if it does not exist. */
  async push(params: { repo: string; branch: string; message: string; files: GithubFile[] }): Promise<{ sha: string; url: string; createdBranch: boolean }> {
    const repo = checkRepo(params.repo)
    if (!params.files.length) throw new IntegrationError('github', 0, 'no files to push')
    const branchRef = `heads/${params.branch}`

    let createdBranch = false
    const ref = await this.req<{ object: { sha: string } }>(`/repos/${repo}/git/ref/${branchRef}`, { allow404: true })
    let parentSha: string
    if (ref) {
      parentSha = ref.object.sha
    } else {
      const info = await this.req<{ default_branch: string }>(`/repos/${repo}`)
      const base = await this.req<{ object: { sha: string } }>(`/repos/${repo}/git/ref/heads/${info!.default_branch}`)
      parentSha = base!.object.sha
      createdBranch = true
    }

    const parent = await this.req<{ tree: { sha: string } }>(`/repos/${repo}/git/commits/${parentSha}`)
    const tree = await this.req<{ sha: string }>(`/repos/${repo}/git/trees`, {
      method: 'POST',
      body: {
        base_tree: parent!.tree.sha,
        tree: params.files.map((f) => ({ path: f.path.replace(/^\/+/, ''), mode: '100644', type: 'blob', content: f.content })),
      },
    })
    const commit = await this.req<{ sha: string; html_url: string }>(`/repos/${repo}/git/commits`, {
      method: 'POST',
      body: { message: params.message, tree: tree!.sha, parents: [parentSha] },
    })

    if (createdBranch) {
      await this.req(`/repos/${repo}/git/refs`, { method: 'POST', body: { ref: `refs/${branchRef}`, sha: commit!.sha } })
    } else {
      await this.req(`/repos/${repo}/git/refs/${branchRef}`, { method: 'PATCH', body: { sha: commit!.sha, force: false } })
    }
    return { sha: commit!.sha, url: commit!.html_url, createdBranch }
  }

  async createPr(params: { repo: string; title: string; body: string; head: string; base: string; draft?: boolean }): Promise<{ number: number; url: string }> {
    const repo = checkRepo(params.repo)
    const pr = await this.req<{ number: number; html_url: string }>(`/repos/${repo}/pulls`, {
      method: 'POST',
      body: { title: params.title, body: params.body, head: params.head, base: params.base, draft: params.draft ?? false },
    })
    return { number: pr!.number, url: pr!.html_url }
  }

  async readFile(params: { repo: string; path: string; ref?: string }): Promise<string> {
    const repo = checkRepo(params.repo)
    const q = params.ref ? `?ref=${encodeURIComponent(params.ref)}` : ''
    const f = await this.req<{ content?: string; encoding?: string; type: string }>(
      `/repos/${repo}/contents/${params.path.split('/').map(encodeURIComponent).join('/')}${q}`
    )
    if (f!.type !== 'file' || f!.content === undefined) throw new IntegrationError('github', 0, `${params.path} is not a file`)
    return Buffer.from(f!.content, (f!.encoding as BufferEncoding) ?? 'base64').toString('utf8')
  }
}

function checkRepo(repo: string): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new IntegrationError('github', 0, `repo must be "owner/name", got "${repo}"`)
  }
  return repo
}
