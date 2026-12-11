import { GithubClient } from '../integrations/github.js'

export async function handleGithubPush(params: {
  repo: string
  branch: string
  message: string
  files: Array<{ path: string; content: string }>
}): Promise<{ sha: string; url: string; createdBranch: boolean }> {
  return GithubClient.fromEnv().push(params)
}

export async function handleGithubPr(params: {
  repo: string
  title: string
  body: string
  head: string
  base: string
  draft?: boolean
}): Promise<{ number: number; url: string }> {
  return GithubClient.fromEnv().createPr(params)
}

export async function handleGithubReadFile(params: { repo: string; path: string; ref?: string }): Promise<string> {
  return GithubClient.fromEnv().readFile(params)
}
