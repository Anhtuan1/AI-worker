#!/usr/bin/env node
import 'dotenv/config'
import { Command } from 'commander'
import { startCommand } from './commands/start.js'
import { answerCommand } from './commands/answer.js'
import { askPoCommand } from './commands/ask-po.js'
import { notificationsCommand } from './commands/notifications.js'
import { historyCommand } from './commands/history.js'
import { agentsCommand } from './commands/agents.js'
import { mcpServerCommand } from './commands/mcp-server.js'
import { projectsCommand } from './commands/projects.js'

const program = new Command()
  .name('ai-worker')
  .description('MCP-first multi-agent AI pipeline runner')
  .version('0.1.0')

program.addCommand(startCommand())
program.addCommand(answerCommand())
program.addCommand(askPoCommand())
program.addCommand(notificationsCommand())
program.addCommand(historyCommand())
program.addCommand(agentsCommand())
program.addCommand(mcpServerCommand())
program.addCommand(projectsCommand())

program.parse()
