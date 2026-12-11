export async function handleJiraRead({ ticketId }: { ticketId: string }): Promise<{
  id: string
  title: string
  description: string
  status: string
}> {
  if (!process.env.JIRA_API_TOKEN) {
    throw new Error('JIRA_API_TOKEN not set in environment')
  }
  return {
    id: ticketId,
    title: `Stub ticket ${ticketId}`,
    description: 'Stub description',
    status: 'In Progress',
  }
}

export async function handleJiraCreate(params: {
  projectKey: string
  title: string
  description: string
}): Promise<{ id: string; url: string }> {
  if (!process.env.JIRA_API_TOKEN) {
    throw new Error('JIRA_API_TOKEN not set in environment')
  }
  console.log('[jira] create stub called:', params.title)
  return { id: 'STUB-1', url: 'https://stub.atlassian.net/browse/STUB-1' }
}
