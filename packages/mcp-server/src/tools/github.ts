export async function handleGithubPush(params: {
  repo: string
  branch: string
  message: string
  files: Array<{ path: string; content: string }>
}): Promise<{ sha: string }> {
  if (!process.env.GITHUB_TOKEN) {
    throw new Error('GITHUB_TOKEN not set in environment')
  }
  // Stub: real implementation added in Plan 3
  console.log('[github] push stub called:', params.repo, params.branch)
  return { sha: 'stub-sha' }
}

export async function handleGithubPr(params: {
  repo: string
  title: string
  body: string
  head: string
  base: string
}): Promise<{ url: string }> {
  if (!process.env.GITHUB_TOKEN) {
    throw new Error('GITHUB_TOKEN not set in environment')
  }
  console.log('[github] pr stub called:', params.title)
  return { url: `https://github.com/${params.repo}/pull/stub` }
}
