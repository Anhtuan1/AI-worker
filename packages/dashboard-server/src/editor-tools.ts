// Editor helpers: AI inside the editor (inline edit, explain) and the project's runnable tasks.
// AI answers are only returned to the browser; nothing is written here — the owner accepts a change in the editor and saves it.
import type { Express, Request, Response } from 'express'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { isSafeRequest } from './control.js'
import type { WorkspaceProject } from './workspace.js'

export type AskFn = (project: string, prompt: string, tier?: 'reasoning' | 'fast') => Promise<string>

export interface ProjectTask { id: string; label: string; command: string; group: string; detail?: string }

/** Tasks found in the project: npm scripts, composer scripts, Makefile targets, and the owner's own .ai-worker/tasks.json. */
export function detectTasks(root: string): ProjectTask[] {
  const out: ProjectTask[] = []
  const read = (f: string) => { try { return JSON.parse(readFileSync(join(root, f), 'utf8')) } catch { return null } }
  const own = read('.ai-worker/tasks.json') as { tasks?: Array<{ label: string; command: string; group?: string }> } | null
  for (const t of own?.tasks ?? []) if (t?.label && t?.command) out.push({ id: `own:${t.label}`, label: t.label, command: t.command, group: t.group ?? 'Project', detail: t.command })
  const pkg = read('package.json') as { scripts?: Record<string, string> } | null
  const pm = existsSync(join(root, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(root, 'yarn.lock')) ? 'yarn' : 'npm'
  for (const [k, v] of Object.entries(pkg?.scripts ?? {})) out.push({ id: `npm:${k}`, label: `${pm} ${k === 'test' || k === 'start' ? k : `run ${k}`}`, command: `${pm} ${k === 'test' || k === 'start' ? k : `run ${k}`}`, group: pm, detail: String(v) })
  const comp = read('composer.json') as { scripts?: Record<string, unknown> } | null
  for (const k of Object.keys(comp?.scripts ?? {})) out.push({ id: `composer:${k}`, label: `composer ${k}`, command: `composer ${k}`, group: 'composer' })
  if (existsSync(join(root, 'Makefile'))) {
    const mk = readFileSync(join(root, 'Makefile'), 'utf8')
    for (const m of mk.matchAll(/^([A-Za-z][\w-]*):(?!=)/gm)) out.push({ id: `make:${m[1]}`, label: `make ${m[1]}`, command: `make ${m[1]}`, group: 'make' })
  }
  // Useful checks even without scripts
  if (existsSync(join(root, 'tsconfig.json')) && !out.some((t) => /tsc/.test(t.detail ?? ''))) out.push({ id: 'auto:tsc', label: 'TypeScript: check types', command: 'npx tsc --noEmit -p .', group: 'checks' })
  if (existsSync(join(root, 'deploy.py'))) out.push({ id: 'auto:deploy-dry', label: 'deploy.py (dry run)', command: 'python -I deploy.py', group: 'checks', detail: 'shows what would be uploaded; uploads nothing' })
  return out
}

/** Prettier parser for a file name, or null when Prettier cannot format it. */
export function parserFor(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const m: Record<string, string> = { ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'babel', jsx: 'babel', mjs: 'babel', cjs: 'babel', json: 'json', webmanifest: 'json', css: 'css', scss: 'scss', less: 'less', html: 'html', htm: 'html', vue: 'vue', md: 'markdown', markdown: 'markdown', yml: 'yaml', yaml: 'yaml', graphql: 'graphql', gql: 'graphql' }
  return m[ext] ?? null
}
/** Keep the file's own style: most statement lines end with ";" → keep semicolons. */
export function usesSemicolons(code: string): boolean {
  const lines = code.split('\n').map((l) => l.trim()).filter((l) => l && !/^(\/\/|\*|\/\*|import\b.*from\s*$)/.test(l) && !/[{}([,]$/.test(l))
  if (!lines.length) return /;\s*$/m.test(code)
  return lines.filter((l) => l.endsWith(';')).length / lines.length > 0.3
}

/** Pull the code out of an AI reply (a fenced block if there is one). */
export function extractCode(reply: string): string {
  const fences = [...reply.matchAll(/```[\w.+-]*[^\n]*\n([\s\S]*?)```/g)]
  if (fences.length) return fences.sort((a, b) => b[1].length - a[1].length)[0][1].replace(/\n$/, '')
  return reply.trim()
}

export function mountEditorTools(app: Express, projects: () => WorkspaceProject[], ask?: AskFn): void {
  const safe = (req: Request, res: Response) => { if (isSafeRequest(req)) return true; res.status(403).json({ error: 'only from this machine' }); return false }
  const project = (name: string) => { const p = projects().find((x) => x.name === name); if (!p) throw new Error(`Unknown project "${name}"`); return p }
  const b = (req: Request) => (req.body ?? {}) as Record<string, any>
  const run = (res: Response, fn: () => Promise<unknown>) => { fn().then((v) => res.json(v), (e) => res.status(400).json({ error: (e as Error).message })) }
  const needAsk = () => { if (!ask) throw new Error('No AI is configured for the editor'); return ask }

  app.get('/api/projects/:name/tasks', (req, res) => {
    if (!safe(req, res)) return
    try { res.json(detectTasks(project(req.params.name).path)) } catch (e) { res.status(400).json({ error: (e as Error).message }) }
  })

  /** Format code with Prettier (JS/TS, JSON, CSS/SCSS/Less, HTML, Vue, Markdown, YAML, GraphQL). Returns the text; nothing is written. */
  app.post('/api/format', (req, res) => {
    if (!safe(req, res)) return
    run(res, async () => {
      const { path = '', content = '', tabSize = 2 } = b(req)
      const parser = parserFor(String(path))
      if (!parser) throw new Error(`No formatter for ${String(path).split('.').pop()} files (Prettier handles JS/TS, JSON, CSS, HTML, Markdown, YAML)`)
      const prettier = await import('prettier')
      const formatted = await prettier.format(String(content), { parser, filepath: String(path), tabWidth: Number(tabSize) || 2, printWidth: 120, singleQuote: (String(content).match(/'/g)?.length ?? 0) >= (String(content).match(/"/g)?.length ?? 0), semi: usesSemicolons(String(content)) })
      return { content: formatted }
    })
  })

  /** Inline edit: rewrite the selected code (or the whole file) following an instruction. */
  app.post('/api/projects/:name/ai/edit', (req, res) => {
    if (!safe(req, res)) return
    run(res, async () => {
      const p = project(req.params.name)
      const { path = '', code = '', before = '', after = '', instruction = '' } = b(req)
      if (!String(instruction).trim()) throw new Error('Say what to change')
      if (String(code).length > 60_000) throw new Error('Select a smaller part (max ~60 KB)')
      const prompt = [
        'You edit code inside an editor. Rewrite ONLY the SELECTED code so that it follows the instruction.',
        'Reply with the new version of the selected code in ONE fenced code block and nothing else: no explanation, no surrounding code that was not selected.',
        'Keep the same indentation, style and language. If the selection is empty, write new code to insert at the cursor.',
        '', `File: ${path} (project ${p.name})`,
        before ? `\nCode just before the selection (context, do not repeat):\n\`\`\`\n${String(before).slice(-3000)}\n\`\`\`` : '',
        `\nSELECTED code:\n\`\`\`\n${code}\n\`\`\``,
        after ? `\nCode just after the selection (context, do not repeat):\n\`\`\`\n${String(after).slice(0, 2000)}\n\`\`\`` : '',
        `\nInstruction: ${String(instruction).slice(0, 4000)}`,
      ].join('\n')
      const reply = await needAsk()(p.name, prompt, 'reasoning')
      return { code: extractCode(reply) }
    })
  })

  /** Explain / answer a question about some code. */
  app.post('/api/projects/:name/ai/explain', (req, res) => {
    if (!safe(req, res)) return
    run(res, async () => {
      const p = project(req.params.name)
      const { path = '', code = '', question = '' } = b(req)
      const prompt = [
        'You are a senior engineer helping the owner understand code in their editor. Answer in clear, short Markdown: what it does, how, and any bugs or risks you notice.',
        'Answer in the language the question is written in (Vietnamese if the question is Vietnamese, else English).',
        '', `File: ${path} (project ${p.name})`, `\`\`\`\n${String(code).slice(0, 40_000)}\n\`\`\``,
        `\nQuestion: ${String(question).trim() || 'Explain this code.'}`,
      ].join('\n')
      return { text: await needAsk()(p.name, prompt, 'fast') }
    })
  })
}
