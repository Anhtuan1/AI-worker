import { JiraClient, type JiraIssue } from '../integrations/jira.js'

export async function handleJiraRead({ ticketId }: { ticketId: string }): Promise<JiraIssue> {
  return JiraClient.fromEnv().read(ticketId)
}

export async function handleJiraCreate(params: {
  projectKey: string
  title: string
  description: string
  issueType?: string
}): Promise<{ id: string; url: string }> {
  return JiraClient.fromEnv().create(params)
}
