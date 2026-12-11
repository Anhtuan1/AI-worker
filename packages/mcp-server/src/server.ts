import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { handleFsRead, handleFsWrite } from './tools/filesystem.js'
import { handleGithubPush, handleGithubPr } from './tools/github.js'
import { handleJiraRead, handleJiraCreate } from './tools/jira.js'
import { handleQuestionAsk } from './tools/question.js'

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: 'ai-worker',
    version: '0.1.0',
  })

  server.tool('fs_read', { path: z.string() }, async ({ path }) => ({
    content: [{ type: 'text' as const, text: await handleFsRead({ path }) }],
  }))

  server.tool(
    'fs_write',
    { path: z.string(), content: z.string() },
    async ({ path, content }) => {
      await handleFsWrite({ path, content })
      return { content: [{ type: 'text' as const, text: `Written: ${path}` }] }
    }
  )

  server.tool(
    'github_push',
    {
      repo: z.string(),
      branch: z.string(),
      message: z.string(),
      files: z.array(z.object({ path: z.string(), content: z.string() })),
    },
    async (params) => {
      const result = await handleGithubPush(params)
      return { content: [{ type: 'text' as const, text: `Pushed: ${result.sha}` }] }
    }
  )

  server.tool(
    'github_pr',
    {
      repo: z.string(),
      title: z.string(),
      body: z.string(),
      head: z.string(),
      base: z.string(),
    },
    async (params) => {
      const result = await handleGithubPr(params)
      return { content: [{ type: 'text' as const, text: `PR: ${result.url}` }] }
    }
  )

  server.tool('jira_read', { ticketId: z.string() }, async ({ ticketId }) => {
    const ticket = await handleJiraRead({ ticketId })
    return { content: [{ type: 'text' as const, text: JSON.stringify(ticket, null, 2) }] }
  })

  server.tool(
    'jira_create',
    { projectKey: z.string(), title: z.string(), description: z.string() },
    async (params) => {
      const result = await handleJiraCreate(params)
      return { content: [{ type: 'text' as const, text: `Created: ${result.id} — ${result.url}` }] }
    }
  )

  server.tool(
    'question_ask',
    {
      agentId: z.enum(['pm', 'po', 'planner', 'coder', 'reviewer', 'reporter']),
      question: z.string(),
      context: z.string(),
      priority: z.enum(['low', 'medium', 'high']),
    },
    async (params) => {
      const q = handleQuestionAsk(params as Parameters<typeof handleQuestionAsk>[0])
      return { content: [{ type: 'text' as const, text: `Question queued: ${q.id}` }] }
    }
  )

  return server
}

export async function startMcpServer(): Promise<void> {
  const server = createMcpServer()
  const transport = new StdioServerTransport()
  await server.connect(transport)
  console.error('[mcp-server] running on stdio')
}
