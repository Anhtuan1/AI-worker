import { Command } from 'commander'
import chalk from 'chalk'
import { ProjectRegistry } from '../projects.js'
import { existsSync } from 'fs'
import { resolve } from 'path'

export function projectsCommand(): Command {
  const cmd = new Command('projects').description('Manage projects')

  cmd
    .command('list')
    .description('List all projects')
    .action(() => {
      const registry = new ProjectRegistry()
      const projects = registry.getAll()
      const current = registry.getCurrent()
      if (projects.length === 0) {
        console.log(chalk.gray('No projects. Run: ai-worker projects add <path>'))
        return
      }
      console.log(chalk.bold('\n Projects:\n'))
      for (const p of projects) {
        const active = p.name === current?.name ? chalk.green(' ● (active)') : ''
        console.log(`  ${chalk.cyan(p.name.padEnd(20))} ${chalk.gray(p.path)}${active}`)
      }
      console.log()
    })

  cmd
    .command('add <path>')
    .description('Add a project folder (e.g. ai-worker projects add ./my-app)')
    .option('-n, --name <name>', 'Project name (defaults to folder name)')
    .action((projectPath: string, opts: { name?: string }) => {
      const absPath = resolve(projectPath)
      if (!existsSync(absPath)) {
        console.error(chalk.red(`Path not found: ${absPath}`))
        process.exit(1)
      }
      const name = opts.name ?? absPath.split(/[\\/]/).pop() ?? 'project'
      const registry = new ProjectRegistry()
      registry.addProject({ name, path: absPath })
      console.log(chalk.green(`✓ Project "${name}" added: ${absPath}`))
    })

  cmd
    .command('use <name>')
    .description('Switch to a project')
    .action((name: string) => {
      const registry = new ProjectRegistry()
      registry.setCurrent(name)
      const p = registry.getCurrent()
      console.log(chalk.green(`✓ Now using project: ${p?.name} (${p?.path})`))
    })

  cmd
    .command('remove <name>')
    .description('Remove a project from the registry')
    .action((name: string) => {
      const registry = new ProjectRegistry()
      registry.removeProject(name)
      console.log(chalk.gray(`Removed project: ${name}`))
    })

  return cmd
}
