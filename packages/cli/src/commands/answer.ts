import { Command } from 'commander'
import chalk from 'chalk'
import { createInterface } from 'readline'
import { listPendingQuestions, answerQuestion } from '@ai-worker/mcp-server'

export function answerCommand(): Command {
  return new Command('answer')
    .description('Answer pending questions from PM/PO agents')
    .action(async () => {
      const questions = listPendingQuestions()
      if (questions.length === 0) {
        console.log(chalk.gray('No pending questions.'))
        return
      }

      const rl = createInterface({ input: process.stdin, output: process.stdout })

      for (const q of questions) {
        console.log(chalk.cyan(`\n[${q.agentId.toUpperCase()}] asks (${q.priority} priority):`))
        console.log(chalk.white(q.question))
        if (q.context) console.log(chalk.gray(`Context: ${q.context}`))

        const answer = await new Promise<string>((resolve) => {
          rl.question(chalk.green('Your answer: '), resolve)
        })

        answerQuestion(q.id, answer)
        console.log(chalk.gray('✓ Answer recorded'))
      }

      rl.close()
      console.log(chalk.green(`\n✓ Answered ${questions.length} question(s).`))
    })
}
