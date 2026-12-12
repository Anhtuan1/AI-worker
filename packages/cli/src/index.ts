#!/usr/bin/env node
import { config as loadEnv } from 'dotenv'
import { resolve } from 'path'
import { fileURLToPath } from 'url'

// .env in the current folder first, then the AI-Worker repo root (bundle lives in packages/cli/dist)
loadEnv()
loadEnv({ path: resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '.env') })
import { Command } from 'commander'
import { startCommand } from './commands/start.js'
import { answerCommand } from './commands/answer.js'
import { askPoCommand } from './commands/ask-po.js'
import { notificationsCommand } from './commands/notifications.js'
import { historyCommand } from './commands/history.js'
import { agentsCommand } from './commands/agents.js'
import { mcpServerCommand } from './commands/mcp-server.js'
import { projectsCommand } from './commands/projects.js'
import { serveCommand } from './commands/serve.js'
import { checkAiCommand } from './commands/check-ai.js'
import { approvalsCommand } from './commands/approvals.js'
import { initCommand } from './commands/init.js'
import { tradesCommand } from './commands/trades.js'
import { operateCommand, windowsCommand } from './commands/operate.js'
import { autostartCommand } from './commands/autostart.js'

const program = new Command()
  .name('ai-worker')
  .description('MCP-first multi-agent AI pipeline runner')
  .version('0.1.0')

program.addCommand(initCommand())
program.addCommand(tradesCommand())
program.addCommand(startCommand())
program.addCommand(answerCommand())
program.addCommand(askPoCommand())
program.addCommand(notificationsCommand())
program.addCommand(historyCommand())
program.addCommand(agentsCommand())
program.addCommand(mcpServerCommand())
program.addCommand(projectsCommand())
program.addCommand(serveCommand())
program.addCommand(checkAiCommand())
program.addCommand(approvalsCommand())
program.addCommand(operateCommand())
program.addCommand(windowsCommand())
program.addCommand(autostartCommand())

program.parse()
