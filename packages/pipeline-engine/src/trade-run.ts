import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { RUNNER_EXCUSE } from './lessons.js'
import { extractRuns } from './shell.js'
import type { CheckResult, TradePack } from '@ai-worker/shared'
import { extractFiles, safeRelPath, writeArtifacts, runChecks, formatChecks } from '@ai-worker/agent-runtime'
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
  /** The user skipped this agent. The step did not call the model. */
  skipped?: boolean
}

/** Input for one agent: the task, what earlier agents produced, and (for reviewers) the check report. */
export interface ShellBrief { cwd: string; allow: string[]; deliverables: string; output: string; layout?: string }

/** A model that says the runner is missing, or a browser checker that never wrote a command. */
export function needsShellNudge(output: string, hands: string[] | undefined): boolean {
  if (extractRuns(output).length) return false
  if (hands?.includes('browser')) return true
  return !!hands?.includes('shell') && RUNNER_EXCUSE.test(output)
}

/** The latest reply claims the runner is missing and still has no run block. */
export function claimsRunnerMissing(output: string): boolean {
  return !extractRuns(output).length && RUNNER_EXCUSE.test(output)
}

const SCENARIO_PATH = /^[A-Za-z0-9_@][A-Za-z0-9_@./-]*\.scenario\.json$/

/** Scenario files printed by browser-run find. Skips absolute paths and "..". */
export function scenarioPaths(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!SCENARIO_PATH.test(t) || t.split('/').includes('..')) continue
    if (!out.includes(t)) out.push(t)
  }
  return out.slice(0, 3)
}

/** Tokens that appear in many scenario names and do not identify a feature. */
const GENERIC_SCENARIO_TOKEN = new Set([
  'member', 'app', 'full', 'test', 'page', 'scenario', 'json', 'feature',
  'login', 'user', 'admin', 'screen', 'flow',
])

/** Scenario files from find that name a feature this task actually asks for. */
export function scenariosForTask(text: string, task: string): string[] {
  const hay = task.toLowerCase()
  return scenarioPaths(text).filter((path) => {
    const file = path.split('/').pop()!.toLowerCase()
    if (hay.includes(file) || hay.includes(path.toLowerCase())) return true
    const stem = file.replace(/\.scenario\.json$/, '')
    const spaced = stem.replace(/[-_]+/g, ' ')
    if (spaced.length >= 6 && hay.includes(spaced)) return true
    const tokens = stem.split(/[-_]+/).filter((t) => t.length >= 5 && !GENERIC_SCENARIO_TOKEN.has(t))
    return tokens.length > 0 && tokens.some((t) => hay.includes(t))
  })
}

function secretFileName(name: string): boolean {
  return /^(id_rsa|id_ed25519|id_dsa|id_ecdsa)(_|$)/.test(name) || /\.(pem|key|p12)$/i.test(name)
}

/** What is actually in the project folder, so a missing root package.json is not read as a missing project. */
export function projectLayout(cwd: string): string {
  let names: string[] = []
  try {
    names = readdirSync(cwd, { withFileTypes: true })
      .filter((d) => d.name !== 'node_modules' && !d.name.startsWith('.') && !secretFileName(d.name))
      .map((d) => (d.isDirectory() ? `${d.name}/` : d.name))
      .sort()
      .slice(0, 40)
  } catch { /* the brief still names the folder */ }
  const pkg = existsSync(join(cwd, 'package.json'))
  const git = existsSync(join(cwd, '.git'))
  return [
    `Top level: ${names.join(', ') || '(nothing visible)'}`,
    pkg ? 'package.json is in this folder.' : 'No package.json in this folder. Apps may live in a subfolder.',
    git ? 'This folder is a git repository.' : 'This folder is not a git repository. A repo may be inside a subfolder.',
  ].join(' ')
}

export function composeInput(task: string, steps: StepRecord[], agent: BaseAgent, checks?: CheckResult[], feedback?: string, shell?: ShellBrief, rules: string[] = [], lessons: string[] = [], owner: string[] = [], skills = '', thread = ''): string {
  const parts = [`# Task\n${task}`]
  if (thread.trim()) parts.push(`# Work thread\nThis task lives across runs. Read the thread. Do not open a path the thread says does not exist.\n${thread.trim()}`)
  if (rules.length) parts.push(`# Rules you must follow (set by the owner)\n${rules.map((r) => `- ${r}`).join('\n')}`)
  if (lessons.length) parts.push(`# Lessons from earlier reviews (reviewers rejected these before; do not repeat them)\n${lessons.map((r) => `- ${r}`).join('\n')}`)
  if (skills.trim()) parts.push(`# Skills for this task\n${skills.trim()}\nUse these only for this task. The short list in your instructions names the other skills.`)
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
    `You can run commands in ${shell.cwd}. Your own CLI tools are off on purpose. A \`\`\`run block is the shell, and it is available in this turn. Do not report that the runner is missing.`,
    'Put commands in a ```run block, one command per line. You will see the output and can continue. Write the commands first. The report comes after that output.',
    `Only commands matching these patterns run: ${shell.allow.map((a) => `\`${a}\``).join(', ')}.`,
    'No pipes, redirects, ; & $ or %VAR%. {deliverables} is replaced by the folder your ```file: blocks are saved in.',
    'For peek, name one folder. A tree with no folder dumps the whole project and hides the app that matters.',
    shell.layout ?? '',
    'Finish with a report that has no run block.',
  ].filter(Boolean).join('\n'))
  if (owner.length) parts.push(`# The owner wrote in the conversation\n${owner.map((r) => `- ${r}`).join('\n')}\nDo this when it applies to your part. Stay on the same feature.`)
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
/** Paths in ```drop blocks, one per line: delivered files to withdraw from this run. */
export function extractDrops(output: string): string[] {
  const out: string[] = []
  for (const m of output.matchAll(/```drop[^\n]*\n([\s\S]*?)```/g)) {
    for (const line of m[1].split('\n')) {
      const rel = line.trim() && !line.trim().startsWith('#') ? safeRelPath(line.trim()) : null
      if (rel) out.push(rel)
    }
  }
  return out
}

export class ArtifactSet {
  private files = new Map<string, Artifact>()
  constructor(private readonly outputDir: string) {}

  add(output: string): string[] {
    // A ```drop block withdraws files delivered in an earlier round. It never touches the project.
    for (const rel of extractDrops(output)) {
      if (!this.files.delete(rel)) continue
      try { rmSync(join(this.outputDir, 'deliverables', rel), { force: true }) } catch { /* already gone */ }
    }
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
    ...steps.map((s) => `- ${s.name}${s.revision ? ` (revision ${s.revision})` : ''}${s.skipped ? ' (skipped)' : ''}: ${s.files.length} file(s)`),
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
