import { Command } from 'commander'
import chalk from 'chalk'
import { getProvider, resolveClaudeRoute } from '@ai-worker/agent-runtime'

/** Send one tiny prompt to a model to confirm the key / AI proxy works. */
export function checkAiCommand(): Command {
  return new Command('check-ai')
    .description('Send a test prompt to a model (checks API key or AI proxy setup)')
    .argument('[model]', 'Model id', 'claude-sonnet-4-6')
    .action(async (model: string) => {
      if (model.startsWith('claude-cli/')) {
        console.log(chalk.gray('Route: local Claude CLI (your Claude Code login)'))
      } else if (model === 'grok-cli' || model.startsWith('grok-cli/')) {
        console.log(chalk.gray('Route: local Grok CLI (your grok.com login)'))
      } else if (model === 'codex-cli' || model.startsWith('codex-cli/')) {
        console.log(chalk.gray('Route: local Codex CLI (your ChatGPT login)'))
      } else if (model.startsWith('claude')) {
        const r = resolveClaudeRoute()
        const where = r.baseURL ? `${r.kind === 'openai' ? 'OpenAI-compatible' : 'Anthropic-format'} proxy ${r.baseURL}` : 'api.anthropic.com'
        console.log(chalk.gray(`Claude route: ${where}`))
      }
      const started = Date.now()
      try {
        const res = await getProvider(model).complete(model, [
          { role: 'user', content: 'Reply with exactly: OK' },
        ])
        console.log(chalk.green(`✓ ${model} answered in ${Date.now() - started} ms: ${res.content.trim().slice(0, 80)}`))
      } catch (e) {
        console.error(chalk.red(`✗ ${model} failed: ${(e as Error).message}`))
        process.exitCode = 1
      }
    })
}
