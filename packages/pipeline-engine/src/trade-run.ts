import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CheckResult, TradePack } from '@ai-worker/shared'
import { extractFiles, writeArtifacts, runChecks, formatChecks } from '@ai-worker/agent-runtime'
import type { Artifact, BaseAgent } from '@ai-worker/agent-runtime'
import { agentWroteRuler, priorRulerHashes, transcriptGrade, type RulerContext } from './ui-check.js'

const MAX_PRIOR_CHARS = 15000

/** Long output keeps its start and, mostly, its end: the conclusion comes after the command transcript. */
const clip = (s: string) => s.length <= MAX_PRIOR_CHARS ? s : `${s.slice(0, 2000)}\n…(middle left out)…\n${s.slice(2000 - MAX_PRIOR_CHARS)}`

export interface StepRecord {
  agentId: string
  name: string
  output: string
  files: string[]
  revision: number
}

/** Input for one agent: the task, what earlier agents produced, and (for reviewers) the check report. */
export interface ShellBrief { cwd: string; allow: string[]; deliverables: string; output: string }

export function composeInput(task: string, steps: StepRecord[], agent: BaseAgent, checks?: CheckResult[], feedback?: string, shell?: ShellBrief, rules: string[] = [], lessons: string[] = []): string {
  const parts = [`# Task\n${task}`]
  if (rules.length) parts.push(`# Rules you must follow (set by the owner)\n${rules.map((r) => `- ${r}`).join('\n')}`)
  if (lessons.length) parts.push(`# Lessons from earlier reviews (reviewers rejected these before; do not repeat them)\n${lessons.map((r) => `- ${r}`).join('\n')}`)
  if (steps.length) {
    parts.push('# Work so far')
    for (const s of steps) {
      const body = clip(s.output)
      parts.push(`## ${s.name} (${s.agentId})${s.revision ? ` — revision ${s.revision}` : ''}\n${body}`)
    }
  }
  if (checks) parts.push(`# Machine checks\n${formatChecks(checks)}`)
  if (feedback) parts.push(`# Reviewer feedback to address\n${feedback}\nDeliver the corrected files in full.`)
  if (shell) parts.push([
    '# Shell hand',
    `You can run commands in ${shell.cwd}. Put them in a \`\`\`run block, one command per line; you will see the output and can continue.`,
    `Only commands matching these patterns run: ${shell.allow.map((a) => `\`${a}\``).join(', ')}.`,
    'No pipes, redirects, ; & $ or %VAR%. {deliverables} is replaced by the folder your ```file: blocks are saved in.',
    'Finish with a report that has no run block.',
  ].join('\n'))
  parts.push(`# Your turn\nYou are ${agent.config.name}. Do your part now.`)
  return parts.join('\n\n')
}

/** The reviewer's last VERDICT line decides (earlier shell turns may mention both). */
export const rejected = (reviewOutput: string) => {
  const all = [...reviewOutput.matchAll(/VERDICT:\s*(APPROVE|REJECT)/gi)]
  return all.length > 0 && all[all.length - 1][1].toUpperCase() === 'REJECT'
}

function rulerContext(output: string, earlier: { output: string }[]): RulerContext {
  return { priorHashes: priorRulerHashes(earlier), checkerWroteRuler: agentWroteRuler(output) }
}

/** Last scenario result printed by browser-run.mjs inside a shell transcript. A skipped run does not count when HTML or a ruler was delivered. A pass the tester graded itself does not count. */
export function browserPassed(output: string, files: string[] = [], earlier: { output: string }[] = []): boolean {
  return transcriptGrade(output, files, rulerContext(output, earlier)).ok
}

/** An agent with the browser hand must finish on a planner-graded RESULT: PASS. Anything else is a REJECT, even if the model approved. */
export function ensureBrowserVerdict(output: string, hands: string[] | undefined, files: string[] = [], earlier: { output: string }[] = []): string {
  if (!hands?.includes('browser')) return output
  const grade = transcriptGrade(output, files, rulerContext(output, earlier))
  if (grade.ok) return output
  return `${output}\n\n# Browser check\n${grade.reason}\nVERDICT: REJECT\n`
}

/** Accumulates delivered files across steps and writes them under <outputDir>/deliverables. */
export class ArtifactSet {
  private files = new Map<string, Artifact>()
  constructor(private readonly outputDir: string) {}

  add(output: string): string[] {
    const found = extractFiles(output)
    for (const f of found) this.files.set(f.path, f)
    return writeArtifacts(join(this.outputDir, 'deliverables'), found)
  }

  all(): Artifact[] {
    return [...this.files.values()]
  }

  check(pack: TradePack): CheckResult[] {
    return runChecks(pack.checks, this.all())
  }
}

function browserShotLines(outputDir: string): string[] {
  const lines: string[] = []
  let names: string[] = []
  try { names = readdirSync(join(outputDir, 'browser')).filter((n) => n.endsWith('.png')).sort() } catch { names = [] }
  if (names.length) lines.push('## Browser screenshots', ...names.map((n) => `- browser/${n}`), '')
  try {
    const report = readFileSync(join(outputDir, 'browser', 'report.txt'), 'utf8')
    const folder = report.split('\n').find((line) => line.startsWith('report: '))?.slice('report: '.length).trim()
    if (folder) lines.push('## UI report', '', `- ${folder}`, '')
  } catch { /* no browser report in this run */ }
  return lines
}

export function saveStep(outputDir: string, index: number, s: StepRecord): void {
  const dir = join(outputDir, 'steps')
  mkdirSync(dir, { recursive: true })
  const name = `${String(index).padStart(2, '0')}-${s.agentId}${s.revision ? `-rev${s.revision}` : ''}.md`
  writeFileSync(join(dir, name), s.output, 'utf8')
}

export function writeSummary(outputDir: string, pack: TradePack, task: string, steps: StepRecord[], checks: CheckResult[], verdict: string): void {
  writeFileSync(join(outputDir, 'checks.json'), JSON.stringify(checks, null, 2), 'utf8')
  const files = [...new Set(steps.flatMap((s) => s.files))].sort()
  const md = [
    `# ${pack.name} — run summary`,
    '',
    `**Task:** ${task}`,
    `**Trade:** ${pack.id} (${pack.status})`,
    `**Verdict:** ${verdict}`,
    '',
    '## Deliverables',
    ...(files.length
      ? ['Each path is where the file belongs in the project. This run keeps a copy under `deliverables/`.', '', ...files.map((f) => `- \`${f}\` — copy at \`deliverables/${f}\``)]
      : ['- (none)']),
    '',
    ...browserShotLines(outputDir),
    '## Steps',
    ...steps.map((s) => `- ${s.name}${s.revision ? ` (revision ${s.revision})` : ''}: ${s.files.length} file(s)`),
    '',
    formatChecks(checks),
    ...(pack.status === 'preview' ? ['', `> Preview trade — not built yet: ${pack.missingHands.join(', ')}.`] : []),
    '',
    '## Needs a person',
    ...pack.humanGates.map((g) => `- ${g}`),
    '',
  ].join('\n')
  writeFileSync(join(outputDir, 'SUMMARY.md'), md, 'utf8')
}
