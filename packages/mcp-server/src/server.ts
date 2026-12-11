import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { handleFsRead, handleFsWrite } from './tools/filesystem.js'
import { handleGithubReadFile } from './tools/github.js'
import { handleJiraRead } from './tools/jira.js'
import { handleFigmaRead } from './tools/figma.js'
import { gatedCall, ApprovalStore } from './approvals/index.js'
import { handleQuestionAsk } from './tools/question.js'
import { NotificationStore } from './tools/notifications.js'

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean }

/** Run a tool body; integration failures come back as an MCP error result instead of crashing the server. */
async function run(fn: () => Promise<string> | string): Promise<ToolResult> {
  try {
    return { content: [{ type: 'text' as const, text: await fn() }] }
  } catch (e) {
    return { content: [{ type: 'text' as const, text: (e as Error).message }], isError: true }
  }
}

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
      repo: z.string().describe('owner/name'),
      branch: z.string(),
      message: z.string(),
      files: z.array(z.object({ path: z.string(), content: z.string() })),
    },
    (params) => run(async () => (await gatedCall('github_push', params)).text)
  )

  server.tool(
    'github_pr',
    {
      repo: z.string().describe('owner/name'),
      title: z.string(),
      body: z.string(),
      head: z.string(),
      base: z.string(),
      draft: z.boolean().optional(),
    },
    (params) => run(async () => (await gatedCall('github_pr', params)).text)
  )

  server.tool(
    'github_read_file',
    { repo: z.string().describe('owner/name'), path: z.string(), ref: z.string().optional() },
    (params) => run(() => handleGithubReadFile(params))
  )

  server.tool('jira_read', { ticketId: z.string() }, ({ ticketId }) =>
    run(async () => JSON.stringify(await handleJiraRead({ ticketId }), null, 2))
  )

  server.tool(
    'jira_create',
    { projectKey: z.string(), title: z.string(), description: z.string(), issueType: z.string().optional() },
    (params) => run(async () => (await gatedCall('jira_create', params)).text)
  )

  server.tool('figma_read', { file: z.string().describe('Figma file key or URL') }, ({ file }) =>
    run(async () => JSON.stringify(await handleFigmaRead({ file }), null, 2))
  )

  server.tool(
    'slack_send',
    { channel: z.string(), text: z.string(), threadTs: z.string().optional() },
    (params) => run(async () => (await gatedCall('slack_send', params)).text)
  )

  server.tool(
    'approval_status',
    { id: z.string().describe('Approval id (or its first 8 characters) returned by an external write tool') },
    ({ id }) => run(() => {
      const a = new ApprovalStore().get(id)
      if (!a) throw new Error(`No approval request matches "${id}"`)
      return JSON.stringify({ id: a.id, tool: a.tool, summary: a.summary, status: a.status, result: a.result }, null, 2)
    })
  )

  server.tool(
    'notifications_list',
    { unreadOnly: z.boolean().optional(), limit: z.number().int().positive().max(200).optional() },
    (params) => run(() => JSON.stringify(new NotificationStore().list(params), null, 2))
  )

  server.tool(
    'question_ask',
    {
      agentId: z.string().min(1).describe('Asking agent id, e.g. pm, po, bookkeeper'),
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
