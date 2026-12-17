// Rules for a browser check. The tester may drive the page. It does not own the pass line.
// The planner's acceptance.json is the ruler. features.map.json says where a feature lives.
// A run writes reports/ui/<feature>/latest in the project so a person can open the screenshots.
import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'path'
import { extractFiles } from '@ai-worker/agent-runtime'

const SECRET = /password|passwd|otp|cvv|cvc|cardnumber|credit[- ]?card|secret/i
const BLOCKED = /\b(pay|purchase|checkout|delete|deploy|transfer)\b/i
const AUTHORS = new Set(['planner', 'owner', 'spec', 'product'])

export interface RawStep {
  do: string
  /** Older scenarios name the step with action. do wins when both are set. */
  action?: string
  path?: string
  url?: string
  text?: string
  selector?: string
  role?: string
  name?: string
  label?: string
  value?: string
}

export interface LaunchSpec {
  cmd: string
  args: string[]
  /** Absolute folder to start in, when the app is not at the project root. */
  cwd?: string
}

export interface FeatureEntry {
  id: string
  title: string
  entry: string
  open: RawStep[]
}

export interface PropertyCheck {
  samples: string[]
  mustSee: string
  fill?: { kind: 'label' | 'css'; value: string }
  then?: RawStep
}

export interface Acceptance {
  feature: string
  authoredBy: string
  mustSee: string[]
  mustAbsent: string[]
  bugSeen: string[]
  properties: PropertyCheck[]
  file: string
}

export interface PrepareInput {
  name: string
  skip?: string
  steps: RawStep[]
  feature?: string
  acceptance?: string
  featureMap?: string
  launch?: { cmd?: string; args?: unknown; dir?: unknown }
  fileDir: string
  projectRoot: string
}

export interface Prepared {
  feature?: FeatureEntry
  acceptance?: Acceptance
  launch?: LaunchSpec
  /** Navigation and actions. Acceptance checks run after these, and after property samples. */
  steps: RawStep[]
  checks: RawStep[]
  acceptanceRel?: string
  /** First 16 hex chars of the acceptance file. The tester does not choose this. */
  rulerHash?: string
  featureId?: string
  bugSeen: string[]
  properties: PropertyCheck[]
}

export interface RulerContext {
  /** Hashes of acceptance.json delivered by an agent other than the checker. */
  priorHashes: string[]
  /** The checker delivered acceptance.json or features.map.json in this turn. */
  checkerWroteRuler: boolean
}

const RULER_FILE = /(^|\/)(acceptance\.json|features\.map\.json)$/i

export function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** Boundary samples the checker adds. The model does not choose them, and the set is stable. */
export function fuzzSamples(declared: string[]): string[] {
  const extra = ['', ' ', 'a'.repeat(120), 'quote"<>', 'café']
  const out = [...declared]
  for (const sample of extra) {
    if (out.length >= declared.length + 4) break
    if (sample.length <= 200 && !out.includes(sample)) out.push(sample)
  }
  return out
}

export function priorRulerHashes(steps: { output: string }[]): string[] {
  const hashes: string[] = []
  for (const step of steps) {
    for (const file of extractFiles(step.output)) {
      if (/(^|\/)acceptance\.json$/i.test(file.path)) hashes.push(hashText(file.content))
    }
  }
  return hashes
}

export function agentWroteRuler(output: string): boolean {
  return extractFiles(output).some((file) => RULER_FILE.test(file.path))
}

export function reportSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
  return slug || 'check'
}

function inside(root: string, target: string): boolean {
  const base = resolve(root)
  const abs = resolve(target)
  return abs === base || abs.startsWith(base + sep)
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`${basename(file)} is not JSON: ${(e as Error).message}`)
  }
}

/** A relative subfolder, or the project root when dir is omitted. */
function launchDir(dir: unknown, projectRoot: string): string | undefined {
  if (dir == null || dir === '' || dir === '.') return undefined
  const rel = String(dir)
  if (isAbsolute(rel) || rel.split(/[/\\]/).includes('..')) throw new Error('launch dir must be a relative folder inside the project')
  const abs = resolve(projectRoot, rel)
  if (!inside(projectRoot, abs) || !existsSync(abs) || !statSync(abs).isDirectory()) throw new Error(`launch dir not found: ${rel}`)
  return abs
}

/** node server.mjs, or pnpm/npm run dev|start|preview|serve|web. Nothing else. dir starts that command in a subfolder. */
export function launchCommand(launch: { cmd?: string; args?: unknown; dir?: unknown } | undefined, projectRoot: string): LaunchSpec {
  const cmd = String(launch?.cmd || '')
  const bin = basename(cmd)
  const args = Array.isArray(launch?.args) ? launch.args.map((a) => String(a)) : []
  const cwd = launchDir(launch?.dir, projectRoot)
  const base = cwd ?? projectRoot
  if (bin === 'node') {
    if (args.length !== 1) throw new Error('launch node takes one script path inside the project')
    const script = args[0]
    if (!script || isAbsolute(script) || script.split(/[/\\]/).includes('..') || !/\.(m?js|cjs)$/.test(script)) {
      throw new Error('launch script must be a relative .js or .mjs file inside the project')
    }
    const abs = resolve(base, script)
    if (!inside(projectRoot, abs)) throw new Error('launch script is outside the project')
    if (!existsSync(abs)) throw new Error(`launch script not found: ${script}`)
    return cwd ? { cmd: 'node', args: [script], cwd } : { cmd: 'node', args: [script] }
  }
  if (bin === 'pnpm' || bin === 'npm') {
    if (args.length !== 2 || args[0] !== 'run' || !/^(dev|start|preview|serve|web)$/.test(args[1])) {
      throw new Error('launch pnpm or npm only runs dev, start, preview, serve, or web')
    }
    return cwd ? { cmd: bin, args, cwd } : { cmd: bin, args }
  }
  throw new Error(`launch refused: ${cmd || '(empty)'} is not node, pnpm, or npm`)
}

export function loadFeatureMap(file: string): FeatureEntry[] {
  const data = readJson(file) as { features?: unknown }
  if (!data || typeof data !== 'object' || !Array.isArray((data as { features?: unknown }).features)) {
    throw new Error('features.map.json needs a features array')
  }
  return (data as { features: unknown[] }).features.map((row, i) => {
    if (!row || typeof row !== 'object') throw new Error(`feature ${i + 1} is not an object`)
    const feature = row as Record<string, unknown>
    const id = String(feature.id || '').trim()
    if (!id || id.length > 80) throw new Error(`feature ${i + 1} needs an id`)
    const entry = String(feature.entry || '/')
    if (!entry.startsWith('/') || entry.length > 300) throw new Error(`feature ${id}: entry must be a short path starting with /`)
    const open = Array.isArray(feature.open) ? feature.open as RawStep[] : []
    if (open.length > 8) throw new Error(`feature ${id}: more than 8 open steps`)
    return { id, title: String(feature.title || id).slice(0, 80), entry, open }
  })
}

function stringList(data: Record<string, unknown>, key: string, max: number): string[] {
  const list = data[key]
  if (list == null) return []
  if (!Array.isArray(list)) throw new Error(`acceptance ${key} must be a list of strings`)
  if (list.length > max) throw new Error(`acceptance ${key} has more than ${max} lines`)
  return list.map((item) => {
    const text = String(item)
    if (!text.trim() || text.length > 200) throw new Error(`acceptance ${key} has an empty or oversized line`)
    return text
  })
}

function asTarget(step: RawStep, index: number): RawStep {
  const blob = `${step.text || ''} ${step.label || ''} ${step.selector || ''} ${step.name || ''}`
  if (SECRET.test(blob)) throw new Error(`property ${index}: password and secret fields are not filled or clicked`)
  if (step.do === 'click' && BLOCKED.test(blob)) throw new Error(`property ${index}: pay, delete, and deploy stay with a person`)
  return step
}

function oneProperty(row: unknown, index: number): PropertyCheck {
  if (!row || typeof row !== 'object') throw new Error(`property ${index} is not an object`)
  const property = row as Record<string, unknown>
  const samples = Array.isArray(property.samples) ? property.samples.map((s) => String(s)) : []
  if (samples.length < 1 || samples.length > 4) throw new Error(`property ${index} needs 1 to 4 samples`)
  if (samples.some((s) => s.length > 200)) throw new Error(`property ${index} sample is too long`)
  const mustSee = String(property.mustSee || '')
  if (!mustSee.trim() || mustSee.length > 200) throw new Error(`property ${index} needs mustSee`)
  let fill: PropertyCheck['fill']
  if (property.fill != null) {
    if (typeof property.fill !== 'object') throw new Error(`property ${index} fill is not an object`)
    const target = property.fill as Record<string, unknown>
    if (target.label) fill = { kind: 'label', value: String(target.label) }
    else if (target.selector) fill = { kind: 'css', value: String(target.selector) }
    else throw new Error(`property ${index} fill needs label or selector`)
    if (SECRET.test(fill.value)) throw new Error(`property ${index}: password and secret fields are not filled`)
  }
  let then: RawStep | undefined
  if (property.then != null) {
    if (typeof property.then !== 'object') throw new Error(`property ${index} then is not an object`)
    const step = property.then as RawStep
    if (step.do !== 'click') throw new Error(`property ${index} then must be a click`)
    then = asTarget(step, index)
  }
  const samplesOut = property.fuzz === false ? samples : fuzzSamples(samples)
  return { samples: samplesOut, mustSee, fill, then }
}

/**
 * One feature's ruler. A file may hold one feature at the top level, or several as
 * `{ "authoredBy": "planner", "features": [ { "feature": "<id>", ... } ] }`: then the scenario's
 * feature id picks the entry, and authoredBy may sit at the top level.
 */
export function loadAcceptance(file: string, featureId?: string): Acceptance {
  const raw = readJson(file) as Record<string, unknown>
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('acceptance.json must be an object')
  let data = raw
  if (Array.isArray(raw.features)) {
    const list = raw.features.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
    const id = (x: Record<string, unknown>) => String(x.feature || x.id || '').trim()
    const pick = featureId ? list.find((x) => id(x) === featureId) : list.length === 1 ? list[0] : undefined
    if (!pick) {
      throw new Error(featureId
        ? `acceptance.json has no entry for feature "${featureId}" (it has ${list.map(id).join(', ') || 'none'})`
        : 'acceptance.json lists several features, so the scenario must name its feature id')
    }
    data = { authoredBy: raw.authoredBy, ...pick, feature: id(pick) }
  }
  const feature = String(data.feature || '').trim()
  if (!feature) throw new Error('acceptance.json needs a feature id')
  const authoredBy = String(data.authoredBy || '').trim().toLowerCase()
  if (!authoredBy) throw new Error('acceptance.json needs authoredBy. The planner writes it, not the tester.')
  if (authoredBy === 'tester' || authoredBy === 'qa') {
    throw new Error('acceptance.json cannot be authored by the tester. The planner writes the pass criteria.')
  }
  if (!AUTHORS.has(authoredBy)) throw new Error(`acceptance authoredBy must be planner, owner, spec, or product, not ${authoredBy}`)
  const properties = Array.isArray(data.properties) ? data.properties.map(oneProperty) : []
  if (properties.length > 3) throw new Error('acceptance has more than 3 properties')
  const mustSee = stringList(data, 'mustSee', 8)
  if (!mustSee.length && !properties.length) throw new Error('acceptance.json needs mustSee or properties. An empty ruler is not a pass.')
  return {
    feature,
    authoredBy,
    mustSee,
    mustAbsent: stringList(data, 'mustAbsent', 8),
    bugSeen: stringList(data, 'bugSeen', 4),
    properties,
    file,
  }
}

function resolveInside(projectRoot: string, fileDir: string, explicit: string | undefined, defaults: string[]): string | null {
  const candidates: string[] = []
  if (explicit) {
    if (isAbsolute(explicit)) candidates.push(explicit)
    else {
      candidates.push(resolve(fileDir, explicit))
      candidates.push(resolve(projectRoot, explicit))
    }
  } else {
    for (const name of defaults) {
      candidates.push(resolve(fileDir, name))
      candidates.push(resolve(projectRoot, name))
    }
  }
  for (const candidate of candidates) {
    if (!inside(projectRoot, candidate)) {
      if (explicit) throw new Error(`file is outside the project: ${explicit}`)
      continue
    }
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  if (explicit) throw new Error(`file not found inside the project: ${explicit}`)
  return null
}

function withDo(step: RawStep): RawStep {
  const verb = String(step.do || step.action || '')
  return verb === step.do ? step : { ...step, do: verb }
}

/** Bind a scenario to the planner's ruler. Throws when the tester grades itself. A scenario with no acceptance file still runs, and the transcript cannot count it as a pass. */
export function prepareScenario(input: PrepareInput): Prepared {
  if (input.skip) return { steps: [], checks: [], bugSeen: [], properties: [] }
  const stepsIn = input.steps.map(withDo)
  const mapFile = resolveInside(input.projectRoot, input.fileDir, input.featureMap, ['features.map.json'])
  const features = mapFile ? loadFeatureMap(mapFile) : []
  const acceptanceFile = resolveInside(input.projectRoot, input.fileDir, input.acceptance, ['acceptance.json'])
  if (!acceptanceFile) {
    const launch = input.launch ? launchCommand(input.launch, input.projectRoot) : undefined
    return { steps: stepsIn, checks: [], bugSeen: [], properties: [], launch }
  }
  const acceptance = loadAcceptance(acceptanceFile, input.feature)
  if (features.length && !input.feature) {
    throw new Error('features.map.json exists, so the scenario must name a feature id. The tester does not invent the path.')
  }
  let feature: FeatureEntry | undefined
  if (input.feature) {
    if (!features.length) throw new Error(`scenario names feature ${input.feature} but no features.map.json was found`)
    feature = features.find((item) => item.id === input.feature)
    if (!feature) throw new Error(`feature map has no "${input.feature}". Add the screen, its entry path, and how to open it.`)
    if (feature.id !== acceptance.feature) {
      throw new Error(`acceptance feature "${acceptance.feature}" does not match the scenario feature "${feature.id}"`)
    }
  }
  const allowed = new Set([...acceptance.mustSee, ...acceptance.mustAbsent, ...acceptance.bugSeen, ...acceptance.properties.map((p) => p.mustSee)])
  for (const step of stepsIn) {
    if ((step.do === 'expect' || step.do === 'absent') && step.text && !allowed.has(step.text)) {
      throw new Error(`scenario added a pass line the acceptance file does not contain: ${JSON.stringify(step.text)}`)
    }
  }
  const steps = stepsIn.map((step) => ({ ...step }))
  if (feature) {
    if (!steps.some((step) => step.do === 'goto')) steps.unshift({ do: 'goto', path: feature.entry })
    const at = steps.findIndex((step) => step.do === 'goto') + 1
    steps.splice(at, 0, ...feature.open.map((step) => ({ ...step })))
  }
  const checks: RawStep[] = []
  for (const text of acceptance.mustSee) {
    if (!steps.some((step) => step.do === 'expect' && step.text === text)) checks.push({ do: 'expect', text })
  }
  for (const text of acceptance.mustAbsent) {
    if (!steps.some((step) => step.do === 'absent' && step.text === text)) checks.push({ do: 'absent', text })
  }
  if (steps.length + checks.length > 25) throw new Error('scenario plus the acceptance checks is more than 25 steps')
  const launch = input.launch ? launchCommand(input.launch, input.projectRoot) : undefined
  const acceptanceRel = relative(input.projectRoot, acceptance.file).split(sep).join('/') || basename(acceptance.file)
  return {
    feature,
    acceptance,
    launch,
    steps,
    checks,
    acceptanceRel,
    rulerHash: hashText(readFileSync(acceptance.file, 'utf8')),
    featureId: feature?.id || acceptance.feature,
    bugSeen: acceptance.bugSeen,
    properties: acceptance.properties,
  }
}

/** Last RESULT line inside a shell transcript. A pass without the planner's acceptance file does not count. */
export function transcriptGrade(output: string, files: string[] = [], ruler?: RulerContext): { ok: boolean; reason: string } {
  const blocks = [...output.matchAll(/command results \(turn \d+\)\n```text\n([\s\S]*?)```/g)]
  let result = ''
  let block = ''
  for (const hit of blocks) {
    for (const match of hit[1].matchAll(/^RESULT:\s*(PASS|FAIL)\s*$/gm)) {
      result = match[1]
      block = hit[1]
    }
  }
  if (result !== 'PASS') {
    return { ok: false, reason: 'The last scenario did not finish with RESULT: PASS, so the interface is not verified.' }
  }
  if (/^skipped:/m.test(block)) {
    if (files.some((file) => /\.html?$/i.test(file))) {
      return { ok: false, reason: 'A scenario was skipped while an HTML page was delivered. Open that page and run the scenario.' }
    }
    if (files.some((file) => RULER_FILE.test(file))) {
      return { ok: false, reason: 'A scenario was skipped while a feature map or acceptance file was delivered. Open that screen.' }
    }
    return { ok: true, reason: '' }
  }
  if (!/^acceptance:\s*\S+/m.test(block) || /\(missing\)/.test(block)) {
    return { ok: false, reason: 'No acceptance file was used. Pass criteria must be written by the planner in acceptance.json, not by the tester.' }
  }
  if (/^selfGraded:\s*yes\b/m.test(block)) {
    return { ok: false, reason: 'The scenario graded itself. Remove pass lines that are not in acceptance.json.' }
  }
  if (ruler?.checkerWroteRuler) {
    return { ok: false, reason: 'The tester wrote acceptance.json or features.map.json. The planner owns the ruler.' }
  }
  const rulerLine = block.match(/^ruler:\s*([a-f0-9]{16})\s*$/m)
  if (!rulerLine) {
    return { ok: false, reason: 'The run did not name the ruler hash. A pass without the planner file is not evidence.' }
  }
  const acceptancePath = block.match(/^acceptance:\s*(\S+)\s*$/m)?.[1] ?? ''
  if (/deliverables\//.test(acceptancePath) && !ruler?.priorHashes.includes(rulerLine[1])) {
    return { ok: false, reason: 'The acceptance file in this run was not delivered by the planner.' }
  }
  return { ok: true, reason: '' }
}

export interface PublishInput {
  projectRoot: string
  name: string
  featureId?: string
  ok: boolean
  reproduced?: boolean
  acceptanceRel?: string
  authoredBy?: string
  launched?: string
  base?: string
  text: string
  json: unknown
  shots: string[]
}

function writeBundle(dir: string, input: PublishInput, phase: string, id: string): void {
  mkdirSync(dir, { recursive: true })
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.png') || name === 'report.md' || name === 'report.txt' || name === 'report.json') rmSync(join(dir, name))
  }
  const shots: string[] = []
  for (const src of input.shots) {
    if (!src || !inside(input.projectRoot, src) || !existsSync(src)) continue
    const name = basename(src)
    if (!name.endsWith('.png')) continue
    copyFileSync(src, join(dir, name))
    shots.push(name)
  }
  const beforeDir = join(input.projectRoot, 'reports', 'ui', id, 'before')
  const beforeShots = phase === 'after' && existsSync(beforeDir)
    ? readdirSync(beforeDir).filter((name) => name.endsWith('.png')).sort()
    : []
  const lines = [
    `# UI check — ${input.featureId || input.name}`,
    '',
    `**Result:** ${input.ok ? 'PASS' : 'FAIL'}`,
    `**Phase:** ${phase}`,
  ]
  if (input.acceptanceRel) lines.push(`**Acceptance:** ${input.acceptanceRel} (${input.authoredBy || 'planner'})`)
  if (input.launched) lines.push(`**Launched:** \`${input.launched}\``)
  else if (input.base) lines.push(`**App:** ${input.base}`)
  if (input.reproduced) lines.push('', 'The bug text is still on the page. These shots are the before picture. The fix is not proven.')
  lines.push('', '## Screenshots', '')
  if (shots.length) {
    for (const name of shots) lines.push(`![${name}](${name})`, '')
  } else lines.push('No screenshot was saved.', '')
  if (beforeShots.length) {
    lines.push('## Before (bug reproduced on an earlier run)', '')
    for (const name of beforeShots) lines.push(`![before ${name}](../before/${name})`, '')
  }
  lines.push('## Runner log', '', '```text', input.text.trim(), '```', '')
  writeFileSync(join(dir, 'report.txt'), input.text)
  writeFileSync(join(dir, 'report.json'), JSON.stringify(input.json, null, 2))
  writeFileSync(join(dir, 'report.md'), lines.join('\n'))
}

function writeIndex(projectRoot: string): void {
  const ui = join(projectRoot, 'reports', 'ui')
  const rows: string[] = []
  if (existsSync(ui)) {
    for (const id of readdirSync(ui).sort()) {
      const file = join(ui, id, 'latest', 'report.json')
      if (!existsSync(file)) continue
      try {
        const data = JSON.parse(readFileSync(file, 'utf8')) as { ok?: boolean }
        const when = statSync(join(ui, id, 'latest', 'report.md')).mtime.toISOString()
        rows.push(`| ${id} | ${data.ok ? 'PASS' : 'FAIL'} | ${when} | [ui/${id}/latest](ui/${id}/latest/report.md) |`)
      } catch { /* a half-written folder is listed on the next run */ }
    }
  }
  const md = [
    '# UI check reports',
    '',
    'Written by the browser runner in `@ai-worker/pipeline-engine` (`ui-check.ts`) and `trades/software/tools/browser-run.mjs`.',
    'Open a feature folder to see the screenshots, the acceptance file that graded the run, and whether the app was launched.',
    '',
    '| Feature | Result | When | Report |',
    '|---|---|---|---|',
    ...(rows.length ? rows : ['| — | — | — | — |']),
    '',
  ].join('\n')
  mkdirSync(join(projectRoot, 'reports'), { recursive: true })
  writeFileSync(join(projectRoot, 'reports', 'README.md'), md)
}

/** Copy screenshots into reports/ui/<feature>/latest and refresh reports/README.md. */
export function publishReport(input: PublishInput): { dir: string; latest: string } {
  const fixed = { ...input, projectRoot: resolve(input.projectRoot) }
  const id = reportSlug(fixed.featureId || fixed.name)
  const base = join(fixed.projectRoot, 'reports', 'ui', id)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = join(base, stamp)
  const latest = join(base, 'latest')
  const phase = fixed.reproduced ? 'before' : fixed.ok ? 'after' : 'fail'
  writeBundle(dir, fixed, phase, id)
  writeBundle(latest, fixed, phase, id)
  if (fixed.reproduced) writeBundle(join(base, 'before'), fixed, 'before', id)
  writeIndex(fixed.projectRoot)
  return { dir, latest }
}
