import { Command } from 'commander'
import { startMcpServer } from '@ai-worker/mcp-server'

export function mcpServerCommand(): Command {
  return new Command('mcp-server')
    .description('Start MCP server in stdio mode (for Claude Desktop / Cursor)')
    .action(async () => {
      await startMcpServer()
    })
}
