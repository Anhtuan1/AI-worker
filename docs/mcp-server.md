# MCP Server Guide

AI-Worker includes a built-in MCP (Model Context Protocol) server that exposes its tools to any MCP-compatible client.

## Available Tools

| Tool | Description | Parameters |
|------|-------------|-----------|
| `fs_read` | Read a file | `path: string` |
| `fs_write` | Write a file | `path: string, content: string` |
| `github_push` | Commit files to a branch (one commit; creates the branch if missing) | `repo, branch, message, files[]` |
| `github_pr` | Create a pull request | `repo, title, body, head, base, draft?` |
| `github_read_file` | Read a file from a repo | `repo, path, ref?` |
| `jira_read` | Read a Jira ticket | `ticketId: string` |
| `jira_create` | Create a Jira ticket | `projectKey, title, description, issueType?` |
| `figma_read` | Pages and frames of a Figma file | `file` (key or URL) |
| `slack_send` | Post a Slack message | `channel, text, threadTs?` |
| `approval_status` | Outcome of a held external write | `id` |
| `notifications_list` | Recent team notifications from webhooks | `unreadOnly?, limit?` |
| `question_ask` | Queue a question for the user | `agentId, question, context, priority` |

`github_push`, `github_pr`, `jira_create` and `slack_send` wait for human approval before running (see [integrations.md](integrations.md#writes-that-leave-the-machine--approval-gate)).

Integration tools need credentials in `.env` (see [integrations.md](integrations.md)). When credentials are missing or the service refuses, the tool returns an MCP error result and the server keeps running.

## Starting the Server

```bash
node packages/cli/dist/index.js mcp-server
```

The server runs on stdio (standard input/output), which is the MCP standard transport.

## Claude Desktop Setup

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "ai-worker": {
      "command": "node",
      "args": ["/absolute/path/to/AI-worker/packages/cli/dist/index.js", "mcp-server"],
      "env": {
        "ANTHROPIC_API_KEY": "your-key",
        "OPENAI_API_KEY": "your-key"
      }
    }
  }
}
```

## Cursor Setup

Add to your Cursor MCP settings the same configuration as above.
