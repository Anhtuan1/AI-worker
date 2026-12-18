import { EventEmitter } from 'events'
import type { PresetName, AgentId, AgentStatus, AgentConfig, ModelTier, TradePack, CheckResult } from '@ai-worker/shared'
import { buildAgentsForPreset, buildAgentsForTrade, stopModelProcess, TradeAgent } from '@ai-worker/agent-runtime'
import type { BaseAgent } from '@ai-worker/agent-runtime'
import { PipelineStateManager } from './state.js'
import { RulesEngine } from './rules-engine.js'
import { addLessons, extractLessons, lessonsFor } from './lessons.js'
import { basename, join, relative } from 'path'
import { mkdirSync, writeFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { ArtifactSet, claimsRunnerMissing, composeInput, ensureBrowserVerdict, needsShellNudge, projectLayout, rejected, saveStep, scenarioPaths, scenariosForTask, writeSummary, type StepRecord } from './trade-run.js'
import { skillsForTask } from './skills-on-demand.js'
import { ensureMachineVerdict, inspectDelivered } from './test-run.js'
import { extractRuns, formatResults, refuseReason, runCommand, shellPolicy, type CommandResult, type ShellPolicy } from './shell.js'
import { mergeNotes } from './redo.js'
import { isUsageLimit } from './usage-limit.js'
import { chainPlan, clarifyPrompt, clarifyRequirement, cloneConfig, clampConfig, fallbackPlan, parseClarifiedBrief, parseRoutePlan, routerConfig, routerPrompt, type RoutePlan, type RouteSpawnSpec } from './router.js'
import { chatText } from './chat.js'
import { buildPreview, deliveredDiff } from './preview.js'

export interface TradeRunOptions {
  pack: TradePack
  task: string
  models: Record<ModelTier, string>
  configDir?: string
  /** Per-agent overrides (from .ai-worker/agents/<id>.json) */
  overrides?: Record<string, Partial<AgentConfig>>
  /** Parent folder for run outputs (default ./output) */
  outputRoot?: string
  /** How many times a producer may revise after a reviewer REJECT (default 1) */
  maxRevisions?: number
  /** Keep revising, and do not stop because a round count was reached. The owner stops the run. */
  continuous?: boolean
  /** Inject agents (tests) instead of building them from the pack */
  agents?: BaseAgent[]
  /** Folder shell.cwd is relative to (default: the folder holding configDir) */
  projectRoot?: string
  /**
   * Ask a router to split the request and assign each piece.
   * Off unless the caller opts in, so a fixed pipeline (and every existing test) stays as it is.
   * A single-step rerun leaves this off.
   */
  route?: boolean
  /** Inject the assigner (tests). When omitted, the engine copies the first producer. */
  routerAgent?: BaseAgent
  /** Inject a created specialist (tests) so the copy does not call a live model. */
  spawn?: (base: BaseAgent, spec: RouteSpawnSpec) => BaseAgent
  /** Comments from earlier runs of the same work item. Not the raw request. */
  workThread?: string
  /** Called after each finished step so the work item can keep the comment. */
  onStep?: (step: StepRecord) => void
  /**
   * Resume a local CLI session when the project directory is unchanged.
   * Absent means every model call stays stateless.
   */
  session?: {
    resume(agentId: string, provider: string): string | undefined
    save(agentId: string, provider: string, sessionId: string): void
    forget(agentId: string, provider: string): void
    home(agentId: string, provider: string): string
  }
}

export interface TradeRunResult {
  outputDir: string
  outputs: Record<string, string>
  checks: CheckResult[]
  verdict: 'approved' | 'rejected' | 'no-review'
}

const TRANSCRIPT_MARK = '<!-- shell -->'

class AgentSkipped extends Error {
  constructor(readonly agentId: string) {
    super('Skipped by the user')
    this.name = 'AgentSkipped'
  }
}

export class PipelineEngine extends EventEmitter {
  private stateManager!: PipelineStateManager
  private agents: BaseAgent[] = []
  private rulesEngine!: RulesEngine
  private paused = false
  private stopRun: ((e: Error) => void) | null = null
  private stopped: Error | null = null
  /** Agents the user skipped. Later turns of the same agent are skipped too. */
  private skipIds = new Set<string>()
  /** Agents that should pause the run when their turn starts. */
  private holdIds = new Set<string>()
  private activeAgent: AgentId | null = null
  private abortPending = false
  private killChild: (() => void) | null = null
  /** Notes the owner typed into the live conversation during this run. */
  private ownerNotes: { text: string; to?: string; toName?: string }[] = []
  private workThread = ''
  private onStep?: (step: StepRecord) => void
  private session?: TradeRunOptions['session']

  private resetControls(): void {
    this.paused = false
    this.stopped = null
    this.skipIds.clear()
    this.holdIds.clear()
    this.activeAgent = null
    this.abortPending = false
    this.killChild = null
    this.stopRun = null
    this.ownerNotes = []
    this.workThread = ''
    this.onStep = undefined
    this.session = undefined
  }

  async start(options: {
    preset: PresetName
    task: string
    configDir?: string
  }): Promise<void> {
    const configDir = options.configDir ?? join(process.cwd(), '.ai-worker')
    this.resetControls()
    this.rulesEngine = RulesEngine.fromConfigDir(configDir)
    this.agents = buildAgentsForPreset(options.preset)
    const agentIds = this.agents.map((a) => a.config.id)

    this.stateManager = new PipelineStateManager(options.preset, options.task, agentIds)
    this.wireAgents()

    this.emit('start', this.stateManager.get())
    await this.runPipeline(options.task)
  }

  private wireAgents(): void {
    for (const agent of this.agents) this.wireOne(agent)
  }

  private wireOne(agent: BaseAgent): void {
    agent.on('log', ({ agentId, line }: { agentId: AgentId; line: string }) => {
      this.stateManager.appendLog(agentId, line)
      this.emit('log', { agentId, line })
    })
    agent.on('status', ({ agentId, status }: { agentId: AgentId; status: AgentStatus }) => {
      // A skipped agent's own call can still finish and report done. Keep skipped.
      if (this.skipIds.has(agentId) && status !== 'skipped') return
      this.stateManager.setAgentStatus(agentId, status)
      this.emit('agentStatus', { agentId, status })
    })
  }

  /**
   * Run a trade pack. Without `route`, agents run in order and each sees the whole task.
   * With `route`, one assigner splits the task and may add agents copied from the team.
   * Files delivered as ```file:<path> blocks land in <outputDir>/deliverables. Reviewer agents
   * get the deterministic check report. A REJECT sends the producer back once, then the same
   * checker runs again. A browser checker also reruns the code reviewer before it rechecks the
   * interface. That inner fix does not repeat inside the same pass.
   */
  async startTrade(options: TradeRunOptions): Promise<TradeRunResult> {
    const { pack, task } = options
    const configDir = options.configDir ?? join(process.cwd(), '.ai-worker')
    this.rulesEngine = RulesEngine.fromConfigDir(configDir)
    const specialists = options.agents ?? buildAgentsForTrade(pack, options.models, options.overrides)
    const base = specialists.find((a) => !a.config.receivesChecks) ?? specialists[0]
    const router = options.route && base
      ? (options.routerAgent ?? new TradeAgent(routerConfig(base.config, specialists.map((a) => a.config.id))))
      : undefined
    const routerIsNew = !!router && !specialists.some((a) => a.config.id === router.config.id)
    this.agents = router && routerIsNew ? [router, ...specialists] : specialists
    this.stateManager = new PipelineStateManager('custom', task, this.agents.map((a) => a.config.id))

    const state = this.stateManager.get()
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
    this.resetControls()
    this.workThread = options.workThread ?? ''
    this.onStep = options.onStep
    this.session = options.session
    const outputDir = join(options.outputRoot ?? join(process.cwd(), 'output'), `${stamp}-${pack.id}-${state.id.slice(0, 8)}`)
    mkdirSync(outputDir, { recursive: true })
    state.trade = pack.id
    state.outputDir = outputDir
    for (const a of this.agents) {
      Object.assign(state.agents[a.config.id], { name: a.config.name, emoji: a.config.emoji, color: a.config.color, model: a.config.model })
    }
    this.wireAgents()
    this.emit('start', state)

    const writeMeta = (status: string, verdict?: string) => writeFileSync(join(outputDir, 'run.json'), JSON.stringify({
      id: state.id, trade: pack.id, task, status, verdict, startedAt: state.startedAt,
      finishedAt: status === 'running' ? undefined : Date.now(),
      agents: this.agents.map((a) => ({ id: a.config.id, name: a.config.name, emoji: a.config.emoji, model: a.config.model })),
    }, null, 2), 'utf8')
    writeMeta('running')

    const artifacts = new ArtifactSet(outputDir)
    const steps: StepRecord[] = []
    const outputs: Record<string, string> = {}
    const maxRevisions = options.maxRevisions ?? pack.maxRevisions ?? 1
    // The project's business rules (rules/business.json) plus the pack's own, minus those switched off
    const projectRules = this.rulesEngine.getBusinessRules().filter((r) => !r.trade || r.trade === pack.id)
    const rules = [
      ...projectRules.filter((r) => r.enabled !== false).map((r) => r.description),
      ...pack.businessRules.filter((r) => !projectRules.some((x) => x.id === `${pack.id}.${r.id}`)).map((r) => r.description),
    ]
    let verdict: TradeRunResult['verdict'] = 'no-review'
    let stepNo = 0

    const policy: ShellPolicy | undefined = pack.shell
      ? shellPolicy(pack.shell, options.projectRoot ?? join(configDir, '..'))
      : undefined
    const vars: Record<string, string> = { deliverables: join(outputDir, 'deliverables'), output: outputDir, ...(pack.dir ? { pack: pack.dir } : {}) }

    const recordSkip = (agent: BaseAgent, revision: number): StepRecord => {
      const output = 'Skipped by the user. The other agents continue.'
      agent.setStatus('skipped')
      this.emitLog(agent.config.id, 'skipped — the other agents continue')
      const rec: StepRecord = { agentId: agent.config.id, name: agent.config.name, output, files: [], revision, skipped: true }
      steps.push(rec)
      outputs[revision ? `${agent.config.id}#${revision}` : agent.config.id] = output
      saveStep(outputDir, ++stepNo, rec)
      this.say(agent, output, revision)
      this.noteStep(rec)
      return rec
    }

    const runStep = async (agent: BaseAgent, revision: number, feedback?: string, stepTask?: string, priorIds: string[] = []): Promise<StepRecord> => {
      this.activeAgent = agent.config.id
      try {
      await this.waitIfPaused(agent.config.id)
      if (this.holdIds.has(agent.config.id)) {
        this.holdIds.delete(agent.config.id)
        this.emitLog(agent.config.id, 'paused before this agent')
        this.pause()
        await this.waitIfPaused(agent.config.id)
      }
      if (this.stopped) throw this.stopped
      if (this.skipIds.has(agent.config.id)) {
        if (this.paused) this.resume()
        return recordSkip(agent, revision)
      }
      const machine = agent.config.receivesChecks && !agent.config.hands?.includes('browser')
        ? await inspectDelivered(join(outputDir, 'deliverables'), artifacts.all())
        : []
      const packChecks = agent.config.receivesChecks ? artifacts.check(pack) : undefined
      const checks = packChecks ? [...packChecks, ...machine] : undefined
      const own = agent.config.shellAllow
      let shell = policy && agent.config.hands?.includes('shell')
        ? (own ? { ...policy, allow: own.map((r) => new RegExp(`^(?:${r})$`)) } : policy)
        : undefined
      // A checker judges the delivered files, which reach the project only when the owner applies the run.
      // Its commands run in a preview copy with those files written over the project.
      let previewNote = ''
      if (agent.config.receivesChecks && artifacts.all().length) {
        const root = options.projectRoot ?? join(configDir, '..')
        const diff = deliveredDiff(root, vars.deliverables)
        let where = 'The project folder still has the old code: delivered files are written to it only after the owner approves this run. Judge the delivered files. Do not reject because the project folder is unchanged.'
        if (shell && agent.config.hands?.includes('browser')) {
          // The browser runner only takes scenarios inside its working folder, so the tester stays in the project
          where += ' Your commands run in the project folder, so `npm test` there tests the old code: the reviewer runs the tests on the delivered files. Do not reject because of a unit test failing in the project folder.'
        } else if (shell) {
          const built = buildPreview(root, vars.deliverables, join(outputDir, 'preview'))
          if (built.ok) {
            shell = { ...shell, cwd: join(built.dir, relative(root, shell.cwd)) }
            where += ` Your commands run in a preview copy of the project with the delivered files already written in, so \`npm test\` and peek show the code as it will be. git status and git diff do not work there: the changes are below.`
          } else {
            where += ` No preview copy this time (${built.reason}): your commands see the old project.`
          }
        }
        previewNote = `\n\n# Delivered changes (not yet in the project)\n${where}\n\`\`\`diff\n${diff}\n\`\`\``
      }
      // A set `from` is the read list, including on a routed run. An empty `from` on a routed
      // run sees the earlier assigned agents. A full pipeline with no `from` sees every earlier step.
      const from = agent.config.from
      const seen = steps.filter((s) => {
        if (s.agentId === agent.config.id) return true
        if (from?.length) return from.includes(s.agentId)
        if (priorIds.length) return priorIds.includes(s.agentId)
        return true
      })
      const ownerLines = this.ownerPrompt()
      const noted = this.ownerNotes.length
      const ownerAside = () => {
        const more = this.ownerPrompt(noted)
        return more.length
          ? `\n\n# The owner wrote in the conversation\n${more.map((n) => `- ${n}`).join('\n')}\nDo this when it applies to your part. Stay on the same feature.`
          : ''
      }
      const detail = skillsForTask(agent.config.skillCards, stepTask ?? task)
      const input = composeInput(stepTask ?? task, seen, agent, checks, feedback, shell && { deliverables: vars.deliverables, output: vars.output, cwd: shell.cwd, allow: own ?? pack.shell!.allow, layout: projectLayout(shell.cwd) }, rules, agent.config.receivesChecks ? [] : lessonsFor(configDir, pack.id, agent.config.id), ownerLines, detail, this.workThread) + previewNote
      let output = await this.runWithRetry(agent, input)
      const files = artifacts.add(output)
      // A browser agent that never writes a command still gets the runner. Other agents
      // are asked once. A shell-only excuse does not launch the UI scenarios.
      const findCmd = 'node {pack}/tools/browser-run.mjs find'
      const browser = agent.config.hands?.includes('browser')
      if (shell && needsShellNudge(output, agent.config.hands)) {
        if (browser && refuseReason(findCmd, shell) == null) {
          output += `\n\n${TRANSCRIPT_MARK} shell reminder\n\`\`\`run\n${findCmd}\n\`\`\`\n`
        } else {
          const remind = [
            'The shell hand is available. Your own CLI tools are off on purpose; that is not a missing runner.',
            'Commands run only from a ```run block, one command per line.',
            `The project folder is ${shell.cwd}. A missing package.json or .git there does not mean the project is missing. Look in the subfolders.`,
            'Read with `node {pack}/tools/peek.mjs tree <folder>`, `read <file>`, or `grep "text" <file>`. Paths are relative. peek has no find command.',
            'Do not report that the runner is unavailable. Write the ```run block now.',
            agent.config.hands?.includes('browser') ? 'A browser check starts with `node {pack}/tools/browser-run.mjs find`. Run a listed scenario only when its name matches this task.' : '',
          ].filter(Boolean).join('\n')
          const next = await this.runWithRetry(agent, `${input}\n\n# Your turns so far\n${output}\n\n# Continue\n${remind}${ownerAside()}`)
          files.push(...artifacts.add(next))
          output += `\n\n${TRANSCRIPT_MARK} shell reminder\n${next}`
        }
      }
      // Shell hand: run the agent's commands, show it the results, let it continue
      let excused = false
      for (let turn = 1; shell && turn <= shell.maxTurns; turn++) {
        const tail = () => output.split(TRANSCRIPT_MARK).pop()!
        let cmds = extractRuns(tail())
        if (!cmds.length && !excused && claimsRunnerMissing(tail())) {
          excused = true
          const again = [
            'The command runner is this conversation. A ```run block is the tool. It is available.',
            'Do not say that run, shell, or browser-run is missing. Write the next ```run block now.',
            agent.config.hands?.includes('browser') ? 'If find listed a scenario whose name matches this task, run it: `node {pack}/tools/browser-run.mjs run <scenario.json> {output}/browser`. Leave the others.' : '',
          ].filter(Boolean).join('\n')
          const nudged = await this.runWithRetry(agent, `${input}\n\n# Your turns so far\n${output}\n\n# Continue\n${again}${ownerAside()}`)
          files.push(...artifacts.add(nudged))
          output += `\n\n${TRANSCRIPT_MARK} shell reminder\n${nudged}`
          cmds = extractRuns(tail())
        }
        if (!cmds.length) break
        const results = []
        for (const cmd of cmds) results.push(await this.runAllowed(agent, cmd, shell, vars))
        const shownParts = [formatResults(results)]
        const found = results.some((r) => r.cmd === findCmd && !r.refused && r.code === 0)
        const alreadyRan = results.some((r) => r.cmd.includes('browser-run.mjs run'))
        let ranScenario = false
        let skippedScenarios: string[] = []
        if (found && !alreadyRan) {
          const listed = scenarioPaths(shownParts[0])
          const matched = scenariosForTask(shownParts[0], stepTask ?? task)
          if (matched.length) {
            const more: CommandResult[] = []
            for (const path of matched) {
              const cmd = `node {pack}/tools/browser-run.mjs run ${path} {output}/browser`
              if (refuseReason(cmd, shell)) continue
              more.push(await this.runAllowed(agent, cmd, shell, vars))
            }
            if (more.length) {
              shownParts.push(formatResults(more))
              ranScenario = true
            }
          } else skippedScenarios = listed
        }
        const shown = shownParts.join('\n\n')
        const last = turn === shell.maxTurns
        output += `\n\n${TRANSCRIPT_MARK} command results (turn ${turn})\n\`\`\`text\n${shown}\n\`\`\`\n`
        // A matching scenario is already graded. Another model turn only repeats it.
        if (ranScenario) break
        const cont = skippedScenarios.length
          ? `find listed ${skippedScenarios.join(', ')}. Those files do not match this task. Do not run them. Read the folder this task names, one folder at a time, and check that behavior.`
          : last
          ? 'This is your last turn: no more commands will run. Give your final report now.'
          : 'The output above is the runner. It already ran. Do not say run, shell, or browser-run is missing. Run the next command in a ```run block, or give your final report without a run block.'
        const next = await this.runWithRetry(agent, `${input}\n\n# Your turns so far, with command results\n${output}\n\n# Continue\n${cont}${ownerAside()}`)
        files.push(...artifacts.add(next))
        output += `\n\n${TRANSCRIPT_MARK} turn ${turn + 1}\n${next}`
      }
      if (machine.some((check) => check.status === 'fail')) {
        const forced = ensureMachineVerdict(output, machine)
        if (forced !== output) this.emitLog(agent.config.id, 'machine check did not pass — verdict is REJECT')
        output = forced
      }
      const earlier = steps.filter((step) => step.agentId !== agent.config.id)
      const checked = ensureBrowserVerdict(output, agent.config.hands, artifacts.all().map((a) => a.path), earlier)
      if (checked !== output) this.emitLog(agent.config.id, 'browser check did not pass — verdict is REJECT')
      output = checked
      const rec: StepRecord = { agentId: agent.config.id, name: agent.config.name, output, files: [...new Set(files)], revision }
      steps.push(rec)
      outputs[revision ? `${agent.config.id}#${revision}` : agent.config.id] = output
      saveStep(outputDir, ++stepNo, rec)
      if (rec.files.length) this.emitLog(agent.config.id, `delivered: ${rec.files.join(', ')}`)
      this.say(agent, output, revision)
      this.noteStep(rec)
      return rec
      } catch (err) {
        if (this.stopped) throw this.stopped
        if (err instanceof AgentSkipped || this.skipIds.has(agent.config.id)) {
          if (this.paused) this.resume()
          return recordSkip(agent, revision)
        }
        throw err
      } finally {
        if (this.activeAgent === agent.config.id) this.activeAgent = null
      }
    }

    // Without a router this is the pack order, each agent seeing the whole request.
    let work: { agent: BaseAgent; task: string }[] = specialists.map((agent) => ({ agent, task }))
    if (router) {
      const team = specialists.map((a) => ({
        id: a.config.id, name: a.config.name, role: a.config.role,
        receivesChecks: a.config.receivesChecks, sendBackTo: a.config.sendBackTo, hands: a.config.hands,
      }))
      const threadNote = this.workThread ? `\n\n# Work thread\n${this.workThread}` : ''
      const asked = await this.askRouter(router, routerPrompt(task, team, policy ? projectLayout(policy.cwd) : undefined) + threadNote)
      if (asked.skipped) {
        if (this.paused) this.resume()
        recordSkip(router, 0)
        this.emitLog(router.config.id, 'the team runs in its usual order')
      } else if (asked.text) {
        const rec: StepRecord = { agentId: router.config.id, name: router.config.name, output: asked.text, files: [], revision: 0 }
        steps.push(rec)
        outputs[router.config.id] = asked.text
        saveStep(outputDir, ++stepNo, rec)
        this.say(router, asked.text, 0)
        this.noteStep(rec)
      }
      const reserved = routerIsNew ? [router.config.id] : []
      const parsed = asked.text ? parseRoutePlan(asked.text, team, reserved) : null
      const plan = chainPlan(parsed ?? fallbackPlan(task, team), team, task)
      if (parsed) this.emitLog(router.config.id, `planned ${plan.tasks.length} task(s)`)
      else if (!asked.skipped) this.emitLog(router.config.id, 'plan was not usable — the team runs in its usual order')
      work = this.materialize(plan, specialists, options, router)
      const used = new Set(work.map((w) => w.agent.config.id))
      for (const agent of specialists) {
        if (used.has(agent.config.id)) continue
        agent.setStatus('skipped')
        this.emitLog(agent.config.id, 'not assigned this request')
      }
      this.stateManager.orderAgents([...new Set([router.config.id, ...work.map((w) => w.agent.config.id)])])
      this.emit('roster', this.stateManager.get())
      writeMeta('running')
    }

    const revisor = (i: number) => {
      const earlier = work.slice(0, i).map((w) => w.agent)
      const to = work[i].agent.config.sendBackTo
      const named = to && ([...earlier].reverse().find((a) => a.config.id === to) || specialists.find((a) => a.config.id === to && !a.config.receivesChecks))
      return named || [...earlier].reverse().find((a) => !a.config.receivesChecks)
    }
    // The code reviewer is the nearest checker that does not drive the browser.
    const codeChecker = (i: number, checker: BaseAgent) => {
      const isCode = (a: BaseAgent) => !!a.config.receivesChecks && !a.config.hands?.includes('browser') && a.config.id !== checker.config.id
      const earlier = work.slice(0, i).map((w) => w.agent)
      return [...earlier].reverse().find(isCode) ?? specialists.find(isCode)
    }
    const priorFor = (who: BaseAgent, fallback: string[]) => {
      if (!router) return []
      const at = work.findIndex((w) => w.agent.config.id === who.config.id)
      return at === -1 ? fallback : work.slice(0, at).map((w) => w.agent.config.id)
    }
    try {
      for (let i = 0; i < work.length; i++) {
        const item = work[i]
        const agent = item.agent
        const priorIds = router ? work.slice(0, i).map((w) => w.agent.config.id) : []
        let rec = await runStep(agent, 0, undefined, item.task, priorIds)
        if (!agent.config.receivesChecks || rec.skipped) continue

        let revision = 0
        let carried: string[] = []
        let skipFinalLesson = false
        while (rejected(rec.output) && (options.continuous || revision < maxRevisions)) {
          // Stop ends the run. A break here would still return a verdict and the queue would start another round.
          if (this.stopped) throw this.stopped
          // Send the connected agent (or the nearest earlier producer) back with the review, then review again
          const producer = revisor(i)
          if (!producer) break
          revision++
          carried = mergeNotes(carried, extractLessons(rec.output))
          this.emitLog(agent.config.id, `rejected — ${producer.config.name} revises (round ${revision})`)
          try {
            addLessons(configDir, { trade: pack.id, agent: producer.config.id, reviewer: agent.config.id, run: basename(outputDir), texts: extractLessons(rec.output) })
          } catch { /* lessons help; they never fail a run */ }
          // Clarify the producer's own brief. The reviewer's check brief stays unchanged.
          const slot = [...work.slice(0, i)].reverse().find((w) => w.agent.config.id === producer.config.id)
          let nextBrief = slot?.task ?? task
          if (router) {
            nextBrief = clarifyRequirement(slot?.task ?? task, rec.output)
            const rewritten = await this.rewriteRequirement(router, slot?.task ?? task, rec.output)
            if (rewritten) nextBrief = rewritten
            if (slot) slot.task = nextBrief
            this.emitLog(producer.config.id, 'requirement clarified from the failed check')
          }
          const carriedText = carried.length
            ? `${rec.output}\n\n# Reasons so far\n${carried.map((note) => `- ${note}`).join('\n')}\nKeep every earlier reason. Add any detail that makes a failed point specific.`
            : rec.output
          const produced = await runStep(producer, revision, carriedText, nextBrief, priorIds)
          // A skipped producer does not get another review round
          if (produced.skipped) break
          if (agent.config.hands?.includes('browser')) {
            // One coder fix, then the code reviewer looks at the diff, then this tester checks the UI again.
            const code = codeChecker(i, agent)
            let codeRejected = false
            if (code) {
              const brief = [...work.slice(0, i)].reverse().find((w) => w.agent.config.id === code.config.id)?.task ?? task
              const reviewed = await runStep(code, revision, undefined, brief, priorFor(code, priorIds))
              if (reviewed.skipped) break
              codeRejected = rejected(reviewed.output)
              if (codeRejected) {
                try {
                  addLessons(configDir, { trade: pack.id, agent: producer.config.id, reviewer: code.config.id, run: basename(outputDir), texts: extractLessons(reviewed.output) })
                } catch { /* lessons help; they never fail a run */ }
                rec = reviewed
              }
            }
            const again = await runStep(agent, revision, undefined, item.task, priorIds)
            if (again.skipped) break
            if (rejected(again.output) || !codeRejected) rec = again
            else skipFinalLesson = true
            break
          }
          rec = await runStep(agent, revision, undefined, item.task, priorIds)
          if (rec.skipped) break
        }
        // A skipped reviewer does not count as approval
        if (rec.skipped) continue
        verdict = rejected(rec.output) ? 'rejected' : 'approved'
        // A final rejection teaches too. A code-reviewer rejection on the browser path was saved above.
        const producer = revisor(i)
        if (verdict === 'rejected' && producer && !skipFinalLesson) {
          try {
            addLessons(configDir, { trade: pack.id, agent: producer.config.id, reviewer: agent.config.id, run: basename(outputDir), texts: extractLessons(rec.output) })
          } catch { /* see above */ }
        }
      }
    } catch (err) {
      // Write what was produced before telling listeners (the CLI exits on 'error')
      const why = this.stopped ? 'stopped' : `failed: ${String(err)}`
      writeSummary(outputDir, pack, task, steps, artifacts.check(pack), why)
      writeMeta(this.stopped ? 'stopped' : 'error', this.stopped ? undefined : String(err))
      this.stateManager.setPipelineStatus('error')
      this.emit('pipelineStatus', { status: 'error' })
      this.emit('error', { agentId: (err as { agentId?: string }).agentId ?? 'pipeline', error: String(err), outputDir })
      throw err
    }

    const checks = artifacts.check(pack)
    writeSummary(outputDir, pack, task, steps, checks, verdict)
    writeMeta('done', verdict)
    this.stateManager.setPipelineStatus('done')
    this.emit('pipelineStatus', { status: 'done' })
    this.emit('done', { outputs, outputDir, checks, verdict })
    return { outputDir, outputs, checks, verdict }
  }

  /** One assigner call. A skip or a model failure falls back to the fixed team order. */
  private async askRouter(router: BaseAgent, prompt: string): Promise<{ text: string | null; skipped: boolean }> {
    try {
      await this.waitIfPaused(router.config.id)
      if (this.stopped) throw this.stopped
      if (this.skipIds.has(router.config.id)) return { text: null, skipped: true }
      this.activeAgent = router.config.id
      const text = await this.runWithRetry(router, prompt)
      return { text, skipped: false }
    } catch (err) {
      if (this.stopped) throw this.stopped
      if (err instanceof AgentSkipped || this.skipIds.has(router.config.id)) return { text: null, skipped: true }
      router.setStatus('done')
      return { text: null, skipped: false }
    } finally {
      if (this.activeAgent === router.config.id) this.activeAgent = null
    }
  }

  /** One rewrite per rejection. Null means the caller keeps the deterministic requirement. */
  private async rewriteRequirement(router: BaseAgent, brief: string, failure: string): Promise<string | null> {
    if (this.skipIds.has(router.config.id)) return null
    try {
      this.activeAgent = router.config.id
      const text = await this.runWithRetry(router, clarifyPrompt(brief, failure))
      return parseClarifiedBrief(text)
    } catch (err) {
      if (this.stopped) throw this.stopped
      if (!(err instanceof AgentSkipped)) {
        this.emitLog(router.config.id, 'could not rewrite the requirement — using the check text')
        router.setStatus('done')
      }
      return null
    } finally {
      if (this.activeAgent === router.config.id) this.activeAgent = null
    }
  }

  /** Turn a plan into agent/brief pairs. A created agent is clamped to its base agent's hands. */
  private materialize(
    plan: RoutePlan,
    specialists: BaseAgent[],
    options: TradeRunOptions,
    router: BaseAgent,
  ): { agent: BaseAgent; task: string }[] {
    const byId = new Map(specialists.map((a) => [a.config.id, a]))
    const packAllow = options.pack.shell?.allow ?? []
    const work: { agent: BaseAgent; task: string }[] = []
    const spawn = options.spawn ?? ((b: BaseAgent, spec: RouteSpawnSpec) => new TradeAgent(cloneConfig(b.config, spec)))
    for (const t of plan.tasks) {
      let agent = byId.get(t.agentId)
      if (!agent && t.create) {
        const base = byId.get(t.create.basedOn)
        if (!base) continue
        const spec: RouteSpawnSpec = { id: t.agentId, name: t.create.name, role: t.create.role, basedOn: t.create.basedOn }
        let created = spawn(base, spec)
        if (created === base || created === router || created.config === base.config) created = new TradeAgent(cloneConfig(base.config, spec))
        const clamped = clampConfig(base.config, { ...created.config, id: spec.id, name: spec.name, role: spec.role }, packAllow)
        created.config.id = spec.id
        created.config.name = spec.name
        created.config.role = spec.role
        created.config.hands = clamped.hands
        created.config.tools = clamped.tools
        created.config.shellAllow = clamped.shellAllow
        created.config.receivesChecks = false
        created.config.sendBackTo = undefined
        created.config.from = undefined
        if (!this.agents.includes(created)) {
          this.agents.push(created)
          this.stateManager.addAgent(created.config.id, {
            name: created.config.name,
            emoji: created.config.emoji,
            color: created.config.color,
            model: created.config.model,
          })
          this.wireOne(created)
        }
        byId.set(created.config.id, created)
        agent = created
        this.emitLog(created.config.id, `added from ${base.config.name}`)
      }
      if (!agent || agent.config.id === router.config.id) continue
      work.push({ agent, task: t.brief })
    }
    if (!work.length) return specialists.map((agent) => ({ agent, task: options.task }))
    return work
  }

  /** The owner typed into the live conversation. Later steps read it. The current model call is left to finish. */
  ownerSay(text: string, toId?: string): void {
    const clean = text.replace(/\r/g, '').trim().slice(0, 2000)
    if (!clean || !this.stateManager) return
    const state = this.stateManager.get()
    if (state.status !== 'running' && state.status !== 'paused') return
    const to = toId && state.agents[toId] ? toId : undefined
    const toName = to ? (state.agents[to].name || to) : undefined
    this.ownerNotes.push({ text: clean, to, toName })
    if (this.ownerNotes.length > 20) this.ownerNotes.shift()
    const line = {
      agentId: 'owner',
      name: 'You',
      emoji: '🙂',
      text: clean,
      to,
      revision: 0,
      at: Date.now(),
    }
    this.stateManager.addChat(line)
    this.emit('agentChat', line)
  }

  private ownerPrompt(from = 0): string[] {
    return this.ownerNotes.slice(from).map((n) => n.toName ? `To ${n.toName}: ${n.text}` : n.text)
  }

  /** Post this agent's reply to the live conversation. File bodies are left out. */
  private say(agent: BaseAgent, output: string, revision: number): void {
    const text = chatText(output)
    if (!text) return
    const line = {
      agentId: agent.config.id,
      name: agent.config.name,
      emoji: agent.config.emoji,
      text,
      revision,
      at: Date.now(),
    }
    this.stateManager.addChat(line)
    this.emit('agentChat', line)
  }

  private noteStep(rec: StepRecord): void {
    try { this.onStep?.(rec) } catch { /* a work note must not fail the run */ }
  }

  private armSession(agent: BaseAgent): void {
    agent.cliCall = undefined
    const hook = this.session
    const provider = agent.config.provider
    if (!hook || (provider !== 'grok-cli' && provider !== 'claude-cli' && provider !== 'codex-cli')) return
    let cwd: string | undefined
    try { cwd = hook.home(agent.config.id, provider) } catch { cwd = undefined }
    const resume = hook.resume(agent.config.id, provider)
    agent.cliCall = resume ? { resumeSessionId: resume, cwd } : { newSessionId: randomUUID(), cwd }
  }

  private keepSession(agent: BaseAgent): void {
    const id = agent.lastSessionId
    const provider = agent.config.provider
    if (!id || !this.session) return
    if (provider !== 'grok-cli' && provider !== 'claude-cli' && provider !== 'codex-cli') return
    try { this.session.save(agent.config.id, provider, id) } catch { /* the next run starts fresh */ }
  }

  private emitLog(agentId: AgentId, text: string): void {
    const line = `[${new Date().toISOString().slice(11, 19)}] ${text}`
    this.stateManager.appendLog(agentId, line)
    this.emit('log', { agentId, line })
  }

  private async runWithRetry(agent: BaseAgent, input: string): Promise<string> {
    const timeoutMs = this.rulesEngine.timeoutSeconds(agent.config.id) * 1000
    const maxRetries = Math.max(1, this.rulesEngine.maxRetries(agent.config.id))
    for (let attempt = 1; ; attempt++) {
      if (this.stopped) throw this.stopped
      if (this.skipIds.has(agent.config.id)) throw new AgentSkipped(agent.config.id)
      this.armSession(agent)
      let timer: NodeJS.Timeout | undefined
      try {
        const out = await this.interruptible(Promise.race([
          agent.run(input),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Timeout: ${agent.config.id}`)), timeoutMs)
          }),
        ]))
        if (this.skipIds.has(agent.config.id)) throw new AgentSkipped(agent.config.id)
        this.keepSession(agent)
        return out
      } catch (err) {
        // A limit error will not succeed if asked again now, and a hung CLI must not keep this run alive.
        stopModelProcess()
        const text = err instanceof Error ? err.message : String(err)
        if (isUsageLimit(text)) {
          agent.setStatus('error')
          throw Object.assign(err instanceof Error ? err : new Error(text), { agentId: agent.config.id })
        }
        if (agent.cliCall?.resumeSessionId && this.session && !(err instanceof AgentSkipped) && !this.stopped) {
          try { this.session.forget(agent.config.id, agent.config.provider) } catch { /* the next attempt starts fresh */ }
        }
        if (this.stopped) {
          agent.setStatus('error')
          throw Object.assign(err instanceof Error ? err : new Error(String(err)), { agentId: agent.config.id })
        }
        if (this.skipIds.has(agent.config.id)) throw new AgentSkipped(agent.config.id)
        if (attempt >= maxRetries) {
          agent.setStatus('error')
          throw Object.assign(err instanceof Error ? err : new Error(String(err)), { agentId: agent.config.id })
        }
        this.emitLog(agent.config.id, `attempt ${attempt} failed: ${String(err)} — retrying`)
      } finally {
        clearTimeout(timer)
      }
    }
  }

  /** Run one allowlisted command. Skip and stop kill the child. */
  private async runAllowed(agent: BaseAgent, cmd: string, shell: ShellPolicy, vars: Record<string, string>): Promise<CommandResult> {
    await this.waitIfPaused(agent.config.id)
    if (this.skipIds.has(agent.config.id)) throw new AgentSkipped(agent.config.id)
    this.emitLog(agent.config.id, `$ ${cmd}`)
    try {
      const r = await this.interruptible(runCommand(cmd, shell, vars, (kill) => { this.killChild = kill }))
      if (this.skipIds.has(agent.config.id)) throw new AgentSkipped(agent.config.id)
      this.emitLog(agent.config.id, r.refused ? `refused: ${r.refused}` : `exit ${r.code}`)
      return r
    } finally {
      this.killChild = null
    }
  }

  /** Reject when the user stops or skips the active agent. */
  private interruptible<T>(work: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        if (this.stopRun === rejectAs) this.stopRun = null
        fn()
      }
      const rejectAs = (e: Error) => finish(() => reject(e))
      this.stopRun = rejectAs
      if (this.stopped) { rejectAs(this.stopped); return }
      if (this.activeAgent && this.skipIds.has(this.activeAgent)) {
        this.abortPending = false
        this.killChild?.()
        this.killChild = null
        stopModelProcess()
        work.then(() => {}, () => {})
        rejectAs(new Error('Skipped by the user'))
        return
      }
      this.abortPending = false
      work.then(
        (v) => finish(() => resolve(v)),
        (e) => finish(() => reject(e instanceof Error ? e : new Error(String(e)))),
      )
    })
  }

  private async runPipeline(task: string): Promise<void> {
    let currentInput = task
    const outputs: Record<string, string> = {}

    for (const agent of this.agents) {
      await this.waitIfPaused(agent.config.id)
      if (this.skipIds.has(agent.config.id)) {
        if (this.paused) this.resume()
        agent.setStatus('skipped')
        this.emitLog(agent.config.id, 'skipped — the other agents continue')
        this.say(agent, 'Skipped by the user. The other agents continue.', 0)
        continue
      }

      const statuses = Object.fromEntries(
        this.agents.map((a) => [a.config.id, a.status])
      ) as Record<string, AgentStatus>

      if (!this.rulesEngine.canRun(agent.config.id, statuses)) {
        await this.waitForDependency(agent)
      }

      const timeoutMs = this.rulesEngine.timeoutSeconds(agent.config.id) * 1000
      const maxRetries = this.rulesEngine.maxRetries(agent.config.id)

      let lastOutput = ''
      let attempts = 0
      let spoken = false

      this.activeAgent = agent.config.id
      try {
      while (attempts < maxRetries) {
        attempts++
        try {
          lastOutput = await this.interruptible(Promise.race([
            agent.run(currentInput),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Timeout: ${agent.config.id}`)), timeoutMs)
            ),
          ]))
          if (this.skipIds.has(agent.config.id)) throw new AgentSkipped(agent.config.id)
          outputs[agent.config.id] = lastOutput
          break
        } catch (err) {
          stopModelProcess()
          const text = err instanceof Error ? err.message : String(err)
          if (isUsageLimit(text)) {
            this.stateManager.setPipelineStatus('error')
            this.emit('pipelineStatus', { status: 'error' })
            this.emit('error', { agentId: agent.config.id, error: text })
            throw err
          }
          if (this.skipIds.has(agent.config.id)) {
            if (this.paused) this.resume()
            agent.setStatus('skipped')
            this.emitLog(agent.config.id, 'skipped — the other agents continue')
            this.say(agent, 'Skipped by the user. The other agents continue.', 0)
            spoken = true
            lastOutput = currentInput
            break
          }
          if (this.stopped) throw this.stopped
          if (attempts >= maxRetries) {
            this.stateManager.setPipelineStatus('error')
            this.emit('pipelineStatus', { status: 'error' })
            this.emit('error', { agentId: agent.config.id, error: String(err) })
            throw err
          }
        }
      }
      } finally {
        if (this.activeAgent === agent.config.id) this.activeAgent = null
      }

      if (!spoken && lastOutput) this.say(agent, lastOutput, 0)
      currentInput = lastOutput
    }

    this.stateManager.setPipelineStatus('done')
    this.emit('pipelineStatus', { status: 'done' })
    this.emit('done', { outputs })
  }

  private async waitIfPaused(agentId?: AgentId): Promise<void> {
    while (this.paused && !this.stopped && !(agentId && this.skipIds.has(agentId))) {
      await new Promise((r) => setTimeout(r, 500))
    }
    if (this.stopped) throw this.stopped
  }

  private async waitForDependency(agent: BaseAgent): Promise<void> {
    while (true) {
      const statuses = Object.fromEntries(
        this.agents.map((a) => [a.config.id, a.status])
      ) as Record<string, AgentStatus>
      if (this.rulesEngine.canRun(agent.config.id, statuses)) break
      await new Promise((r) => setTimeout(r, 1000))
    }
  }

  pause(): void {
    if (this.stateManager?.get().status !== 'running') return
    this.paused = true
    const held = this.activeAgent ?? undefined
    this.stateManager.setHeld(held)
    this.stateManager.setPipelineStatus('paused')
    this.emit('paused', { heldAgent: held })
  }

  /** Pause the running agent now, or pause when this agent is about to start. */
  pauseAgent(agentId: string): void {
    if (!this.isBusy()) return
    if (!this.agents.some((a) => a.config.id === agentId)) return
    const st = this.stateManager.get().agents[agentId]?.status
    if (st === 'done' || st === 'error' || st === 'skipped') return
    if (this.holdIds.has(agentId) && this.activeAgent !== agentId) {
      this.holdIds.delete(agentId)
      if (this.stateManager.get().heldAgent === agentId) this.stateManager.setHeld(undefined)
      this.emit('agentHold', { agentId: null })
      this.emitLog(agentId, 'will not pause')
      return
    }
    if (this.activeAgent === agentId) {
      this.pause()
      this.emitLog(agentId, 'paused')
      return
    }
    this.holdIds.add(agentId)
    this.stateManager.setHeld(agentId)
    this.emit('agentHold', { agentId })
    this.emitLog(agentId, 'will pause when this agent starts')
  }

  resume(): void {
    const was = this.paused
    this.paused = false
    this.holdIds.clear()
    this.stateManager?.setHeld(undefined)
    if (!was) {
      this.emit('agentHold', { agentId: null })
      return
    }
    this.stateManager.setPipelineStatus('running')
    this.emit('resumed')
  }

  /**
   * Stop this agent and continue with the others. Does not stop the run.
   * A reviewer that is skipped does not approve the work.
   */
  skip(agentId: string): void {
    if (!this.isBusy()) return
    if (!this.agents.some((a) => a.config.id === agentId)) return
    const st = this.stateManager.get().agents[agentId]?.status
    if (st === 'done' || st === 'error' || st === 'skipped') return
    this.skipIds.add(agentId)
    this.holdIds.delete(agentId)
    this.emitLog(agentId, 'skip requested — the other agents continue')
    if (this.activeAgent === agentId) {
      this.abortPending = true
      this.killChild?.()
      this.killChild = null
      stopModelProcess()
      this.stopRun?.(new Error('Skipped by the user'))
    }
  }

  /** Is a run in progress (running or paused)? */
  isBusy(): boolean {
    const s = this.stateManager?.get().status
    return s === 'running' || s === 'paused'
  }

  /** Stop the current trade run. Finished steps and delivered files are kept. */
  stop(): void {
    if (!this.isBusy()) return
    this.stopped = new Error('Stopped by the user')
    this.killChild?.()
    this.killChild = null
    stopModelProcess()
    this.stopRun?.(this.stopped)
  }

  getState(): ReturnType<PipelineStateManager['get']> | null {
    return this.stateManager?.get() ?? null
  }
}
