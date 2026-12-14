import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, it, expect } from 'vitest'
import { GithubClient } from './github.js'
import { JiraClient, adfToText, textToAdf } from './jira.js'
import { FigmaClient, parseFigmaKey } from './figma.js'
import { SlackClient } from './slack.js'
import { integrationStatus } from './status.js'
import type { FetchLike } from './http.js'

type Call = { url: string; method: string; headers: Record<string, string>; body?: any }

/** Fake fetch: routes "METHOD path-substring" to a [status, json] reply and records calls. */
function fakeFetch(routes: Record<string, [number, unknown]>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = []
  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? 'GET'
    calls.push({ url, method, headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(init.body as string) : undefined })
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ')
      return m === method && (url.endsWith(p) || url.includes(p + '?'))
    })
    const [status, json] = key ? routes[key] : [404, { message: 'Not Found' }]
    return new Response(JSON.stringify(json), { status })
  }
  return { fetch: fetchFn, calls }
}

describe('GithubClient', () => {
  it('commits several files onto an existing branch in one commit', async () => {
    const { fetch, calls } = fakeFetch({
      'GET /git/ref/heads/feature': [200, { object: { sha: 'parent1' } }],
      'GET /git/commits/parent1': [200, { tree: { sha: 'tree0' } }],
      'POST /git/trees': [201, { sha: 'tree1' }],
      'POST /git/commits': [201, { sha: 'commit1', html_url: 'https://github.com/o/r/commit/commit1' }],
      'PATCH /git/refs/heads/feature': [200, {}],
    })
    const gh = new GithubClient('t', fetch)
    const r = await gh.push({ repo: 'o/r', branch: 'feature', message: 'msg', files: [{ path: '/a.ts', content: 'A' }, { path: 'b.ts', content: 'B' }] })

    expect(r).toEqual({ sha: 'commit1', url: 'https://github.com/o/r/commit/commit1', createdBranch: false })
    const tree = calls.find((c) => c.url.endsWith('/git/trees'))!
    expect(tree.body.base_tree).toBe('tree0')
    expect(tree.body.tree.map((t: any) => t.path)).toEqual(['a.ts', 'b.ts'])
    expect(calls.find((c) => c.url.endsWith('/git/commits'))!.body.parents).toEqual(['parent1'])
    expect(calls[0].headers.Authorization).toBe('Bearer t')
  })

  it('creates the branch from the default branch when missing', async () => {
    const { fetch, calls } = fakeFetch({
      'GET /repos/o/r/git/ref/heads/main': [200, { object: { sha: 'm1' } }],
      'GET /repos/o/r/git/commits/m1': [200, { tree: { sha: 'tm' } }],
      'POST /git/trees': [201, { sha: 't2' }],
      'POST /git/commits': [201, { sha: 'c2', html_url: 'u' }],
      'POST /git/refs': [201, {}],
      'GET /repos/o/r': [200, { default_branch: 'main' }],
    })
    const r = await new GithubClient('t', fetch).push({ repo: 'o/r', branch: 'new-b', message: 'm', files: [{ path: 'x', content: 'y' }] })
    expect(r.createdBranch).toBe(true)
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/refs'))!.body).toEqual({ ref: 'refs/heads/new-b', sha: 'c2' })
  })

  it('rejects a malformed repo name before calling the API', async () => {
    const { fetch, calls } = fakeFetch({})
    await expect(new GithubClient('t', fetch).createPr({ repo: 'bad', title: '', body: '', head: 'a', base: 'b' })).rejects.toThrow(/owner\/name/)
    expect(calls).toHaveLength(0)
  })

  it('surfaces the GitHub error message', async () => {
    const { fetch } = fakeFetch({ 'POST /pulls': [422, { message: 'A pull request already exists' }] })
    await expect(new GithubClient('t', fetch).createPr({ repo: 'o/r', title: 't', body: '', head: 'a', base: 'b' }))
      .rejects.toThrow('[github] 422: A pull request already exists')
  })

  it('decodes a base64 file', async () => {
    const { fetch } = fakeFetch({ 'GET /contents/src/a.ts': [200, { type: 'file', encoding: 'base64', content: Buffer.from('hi').toString('base64') }] })
    expect(await new GithubClient('t', fetch).readFile({ repo: 'o/r', path: 'src/a.ts' })).toBe('hi')
  })
})

describe('JiraClient', () => {
  it('reads an issue and flattens its ADF description', async () => {
    const { fetch, calls } = fakeFetch({
      'GET /rest/api/3/issue/PROJ-1': [200, {
        key: 'PROJ-1',
        fields: {
          summary: 'Login', status: { name: 'To Do' }, assignee: { displayName: 'An' },
          description: textToAdf('Line one\nline two\n\nSecond para'),
        },
      }],
    })
    const issue = await new JiraClient('https://x.atlassian.net/', 'e@x', 'tok', fetch).read('PROJ-1')
    expect(issue).toEqual({
      id: 'PROJ-1', title: 'Login', status: 'To Do', assignee: 'An',
      description: 'Line one\nline two\nSecond para', url: 'https://x.atlassian.net/browse/PROJ-1',
    })
    expect(calls[0].headers.Authorization).toBe('Basic ' + Buffer.from('e@x:tok').toString('base64'))
  })

  it('creates an issue with an ADF body', async () => {
    const { fetch, calls } = fakeFetch({ 'POST /rest/api/3/issue': [201, { key: 'PROJ-9' }] })
    const r = await new JiraClient('https://x.atlassian.net', 'e', 't', fetch).create({ projectKey: 'PROJ', title: 'T', description: 'D' })
    expect(r).toEqual({ id: 'PROJ-9', url: 'https://x.atlassian.net/browse/PROJ-9' })
    expect(calls[0].body.fields.issuetype).toEqual({ name: 'Task' })
    expect(adfToText(calls[0].body.fields.description).trim()).toBe('D')
  })
})

describe('FigmaClient', () => {
  it('parses keys from URLs', () => {
    expect(parseFigmaKey('https://www.figma.com/design/AbC123/My-File?node-id=1')).toBe('AbC123')
    expect(parseFigmaKey('https://www.figma.com/file/Zz9/x')).toBe('Zz9')
    expect(parseFigmaKey(' AbC123 ')).toBe('AbC123')
  })

  it('summarises pages and frames', async () => {
    const { fetch, calls } = fakeFetch({
      'GET /v1/files/K1': [200, {
        name: 'App', lastModified: '2026-12-11', version: '7',
        document: { children: [{ id: '0:1', name: 'Page 1', children: [{ id: '1:2', name: 'Login', type: 'FRAME' }] }] },
      }],
    })
    const f = await new FigmaClient('ft', fetch).readFile('K1')
    expect(f.pages[0]).toEqual({ id: '0:1', name: 'Page 1', frames: [{ id: '1:2', name: 'Login', type: 'FRAME' }] })
    expect(calls[0].headers['X-Figma-Token']).toBe('ft')
  })
})

describe('SlackClient', () => {
  it('throws when Slack answers ok:false', async () => {
    const { fetch } = fakeFetch({ 'POST chat.postMessage': [200, { ok: false, error: 'channel_not_found' }] })
    await expect(new SlackClient('x', fetch).send({ channel: '#nope', text: 'hi' })).rejects.toThrow('channel_not_found')
  })

  it('returns channel and ts on success', async () => {
    const { fetch } = fakeFetch({ 'POST chat.postMessage': [200, { ok: true, channel: 'C1', ts: '1.2' }] })
    expect(await new SlackClient('x', fetch).send({ channel: 'C1', text: 'hi' })).toEqual({ channel: 'C1', ts: '1.2' })
  })
})

describe('integrationStatus', () => {
  it('treats .env.example placeholders as not configured', () => {
    const s = integrationStatus({ GITHUB_TOKEN: 'your_token_here', JIRA_BASE_URL: 'https://a', JIRA_EMAIL: 'you@example.com', JIRA_API_TOKEN: 't' })
    expect(s.find((i) => i.id === 'github')).toMatchObject({ connected: false, missing: ['GITHUB_TOKEN'] })
    expect(s.find((i) => i.id === 'jira')).toMatchObject({ connected: false, missing: ['JIRA_EMAIL'] })
  })

  it('reports connected and webhook-secured', () => {
    const s = integrationStatus({ GITHUB_TOKEN: 'ghp_x', GITHUB_WEBHOOK_SECRET: 's' })
    expect(s.find((i) => i.id === 'github')).toMatchObject({ connected: true, webhookSecured: true, missing: [], cli: false })
  })

  it('reports the GitHub CLI only when gh is on PATH', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aiw-gh-'))
    writeFileSync(join(dir, 'gh'), '')
    const withCli = integrationStatus({ PATH: dir })
    expect(withCli.find((i) => i.id === 'github')?.cli).toBe(true)
    expect(withCli.find((i) => i.id === 'jira')?.cli).toBeUndefined()
    expect(integrationStatus({ PATH: '' }).find((i) => i.id === 'github')?.cli).toBe(false)
  })
})
