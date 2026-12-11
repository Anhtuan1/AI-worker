# MCP Server Guide

AI-Worker includes a built-in MCP (Model Context Protocol) server that exposes its tools to any MCP-compatible client.

## Available Tools

| Tool | Description | Parameters |
|------|-------------|-----------|
| `fs_read` | Read a file | `path: string` |
| `fs_write` | Write a file | `path: string, content: string` |
| `github_push` | Push files to GitHub | `repo, branch, message, files[]` |
| `github_pr` | Create a pull request | `repo, title, body, head, base` |
| `jira_read` | Read a Jira ticket | `ticketId: string` |
| `jira_create` | Create a Jira ticket | `projectKey, title, description` |
| `question_ask` | Queue a question for the user | `agentId, question, context, priority` |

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
