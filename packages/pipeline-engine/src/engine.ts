import { EventEmitter } from 'events'
import type { PresetName, AgentId, AgentStatus, AgentConfig, ModelTier, TradePack, CheckResult } from '@ai-worker/shared'
import { buildAgentsForPreset, buildAgentsForTrade } from '@ai-worker/agent-runtime'
import type { BaseAgent } from '@ai-worker/agent-runtime'
import { PipelineStateManager } from './state.js'
import { RulesEngine } from './rules-engine.js'
import { addLessons, extractLessons, lessonsFor } from './lessons.js'
import { basename, join } from 'path'
import { mkdirSync, writeFileSync } from 'fs'
import { ArtifactSet, claimsRunnerMissing, composeInput, ensureBrowserVerdict, needsShellNudge, projectLayout, rejected, saveStep, scenarioPaths, writeSummary, type StepRecord } from './trade-run.js'
import { ensureMachineVerdict, inspectDelivered } from './test-run.js'
import { extractRuns, formatResults, refuseReason, runCommand, shellPolicy, type CommandResult, type ShellPolicy } from './shell.js'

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
  /** Inject agents (tests) instead of building them from the pack */
  agents?: BaseAgent[]
  /** Folder shell.cwd is relative to (default: the folder holding configDir) */
  projectRoot?: string
}

export interface TradeRunResult {
  outputDir: string
  outputs: Record<string, string>
  checks: CheckResult[]
  verdict: 'approved' | 'rejected' | 'no-review'
}

const TRANSCRIPT_MARK = '<!-- shell -->'

export class PipelineEngine extends EventEmitter {
  private stateManager!: PipelineStateManager
  private agents: BaseAgent[] = []
  private rulesEngine!: RulesEngine
  private paused = false
  private stopRun: ((e: Error) => void) | null = null
  private stopped: Error | null = null

  async start(options: {
    preset: PresetName
    task: string
    configDir?: string
  }): Promise<void> {
    const configDir = options.configDir ?? join(process.cwd(), '.ai-worker')
    this.rulesEngine = RulesEngine.fromConfigDir(configDir)
    this.agents = buildAgentsForPreset(options.preset)
    const agentIds = this.agents.map((a) => a.config.id)

    this.stateManager = new PipelineStateManager(options.preset, options.task, agentIds)
    this.wireAgents()

    this.emit('start', this.stateManager.get())
    await this.runPipeline(options.task)
  }

  private wireAgents(): void {
    for (const agent of this.agents) {
      agent.on('log', ({ agentId, line }: { agentId: AgentId; line: string }) => {
        this.stateManager.appendLog(agentId, line)
        this.emit('log', { agentId, line })
      })
      agent.on('status', ({ agentId, status }: { agentId: AgentId; status: AgentStatus }) => {
        this.stateManager.setAgentStatus(agentId, status)
        this.emit('agentStatus', { agentId, status })
      })
    }
  }

  /**
   * Run a trade pack: agents in pack.pipeline order, each seeing the task and earlier work.
   * Files delivered as ```file:<path> blocks land in <outputDir>/deliverables. Reviewer agents
   * get the deterministic check report; a REJECT sends the previous producer back for a revision.
   */
  async startTrade(options: TradeRunOptions): Promise<TradeRunResult> {
    const { pack, task } = options
    const configDir = options.configDir ?? join(process.cwd(), '.ai-worker')
    this.rulesEngine = RulesEngine.fromConfigDir(configDir)
    this.agents = options.agents ?? buildAgentsForTrade(pack, options.models, options.overrides)
    this.stateManager = new PipelineStateManager('custom', task, this.agents.map((a) => a.config.id))

    const state = this.stateManager.get()
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
    this.paused = false
    this.stopped = null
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

    const runStep = async (agent: BaseAgent, revision: number, feedback?: string): Promise<StepRecord> => {
      await this.waitIfPaused()
      const machine = agent.config.receivesChecks && !agent.config.hands?.includes('browser')
        ? await inspectDelivered(join(outputDir, 'deliverables'), artifacts.all())
        : []
      const packChecks = agent.config.receivesChecks ? artifacts.check(pack) : undefined
      const checks = packChecks ? [...packChecks, ...machine] : undefined
      const own = agent.config.shellAllow
      const shell = policy && agent.config.hands?.includes('shell')
        ? (own ? { ...policy, allow: own.map((r) => new RegExp(`^(?:${r})$`)) } : policy)
        : undefined
      // Flow: the agent reads only the agents it is connected to (and its own earlier rounds)
      const from = agent.config.from
      const seen = from?.length ? steps.filter((s) => s.agentId === agent.config.id || from.includes(s.agentId)) : steps
      const input = composeInput(task, seen, agent, checks, feedback, shell && { deliverables: vars.deliverables, output: vars.output, cwd: shell.cwd, allow: own ?? pack.shell!.allow, layout: projectLayout(shell.cwd) }, rules, agent.config.receivesChecks ? [] : lessonsFor(configDir, pack.id, agent.config.id))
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
            agent.config.hands?.includes('browser') ? 'A browser check starts with `node {pack}/tools/browser-run.mjs find`, then `node {pack}/tools/browser-run.mjs run <scenario.json> {output}/browser`.' : '',
          ].filter(Boolean).join('\n')
          const next = await this.runWithRetry(agent, `${input}\n\n# Your turns so far\n${output}\n\n# Continue\n${remind}`)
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
            agent.config.hands?.includes('browser') ? 'If find already listed a scenario, run it: `node {pack}/tools/browser-run.mjs run <scenario.json> {output}/browser`.' : '',
          ].filter(Boolean).join('\n')
          const nudged = await this.runWithRetry(agent, `${input}\n\n# Your turns so far\n${output}\n\n# Continue\n${again}`)
          files.push(...artifacts.add(nudged))
          output += `\n\n${TRANSCRIPT_MARK} shell reminder\n${nudged}`
          cmds = extractRuns(tail())
        }
        if (!cmds.length) break
        const results = []
        for (const cmd of cmds) {
          await this.waitIfPaused()
          this.emitLog(agent.config.id, `$ ${cmd}`)
          const r = await runCommand(cmd, shell, vars)
          this.emitLog(agent.config.id, r.refused ? `refused: ${r.refused}` : `exit ${r.code}`)
          results.push(r)
        }
        const shownParts = [formatResults(results)]
        const found = results.some((r) => r.cmd === findCmd && !r.refused && r.code === 0)
        const alreadyRan = results.some((r) => r.cmd.includes('browser-run.mjs run'))
        let ranScenario = false
        if (found && !alreadyRan) {
          const more: CommandResult[] = []
          for (const path of scenarioPaths(shownParts[0])) {
            const cmd = `node {pack}/tools/browser-run.mjs run ${path} {output}/browser`
            if (refuseReason(cmd, shell)) continue
            await this.waitIfPaused()
            this.emitLog(agent.config.id, `$ ${cmd}`)
            const r = await runCommand(cmd, shell, vars)
            this.emitLog(agent.config.id, r.refused ? `refused: ${r.refused}` : `exit ${r.code}`)
            more.push(r)
          }
          if (more.length) {
            shownParts.push(formatResults(more))
            ranScenario = true
          }
        }
        const shown = shownParts.join('\n\n')
        const last = turn === shell.maxTurns
        output += `\n\n${TRANSCRIPT_MARK} command results (turn ${turn})\n\`\`\`text\n${shown}\n\`\`\`\n`
        // The scenario result is already graded. Another model turn only repeats it.
        if (ranScenario) break
        const cont = last
          ? 'This is your last turn: no more commands will run. Give your final report now.'
          : 'The output above is the runner. It already ran. Do not say run, shell, or browser-run is missing. Run the next command in a ```run block, or give your final report without a run block.'
        const next = await this.runWithRetry(agent, `${input}\n\n# Your turns so far, with command results\n${output}\n\n# Continue\n${cont}`)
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
      return rec
    }

    const revisor = (i: number) => {
      const earlier = this.agents.slice(0, i)
      const to = this.agents[i].config.sendBackTo
      return (to && earlier.find((a) => a.config.id === to)) || earlier.reverse().find((a) => !a.config.receivesChecks)
    }
    try {
      for (let i = 0; i < this.agents.length; i++) {
        const agent = this.agents[i]
        let rec = await runStep(agent, 0)
        if (!agent.config.receivesChecks) continue

        let revision = 0
        while (rejected(rec.output) && revision < maxRevisions) {
          // Send the connected agent (or the nearest earlier producer) back with the review, then review again
          const producer = revisor(i)
          if (!producer) break
          revision++
          this.emitLog(agent.config.id, `rejected — ${producer.config.name} revises (round ${revision})`)
          try {
            addLessons(configDir, { trade: pack.id, agent: producer.config.id, reviewer: agent.config.id, run: basename(outputDir), texts: extractLessons(rec.output) })
          } catch { /* lessons help; they never fail a run */ }
          await runStep(producer, revision, rec.output)
          rec = await runStep(agent, revision)
        }
        verdict = rejected(rec.output) ? 'rejected' : 'approved'
        // A final rejection teaches too
        const producer = revisor(i)
        if (verdict === 'rejected' && producer) {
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
      let timer: NodeJS.Timeout | undefined
      try {
        return await Promise.race([
          agent.run(input),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Timeout: ${agent.config.id}`)), timeoutMs)
            this.stopRun = reject
          }),
        ])
      } catch (err) {
        if (this.stopped || attempt >= maxRetries) {
          agent.setStatus('error')
          throw Object.assign(err instanceof Error ? err : new Error(String(err)), { agentId: agent.config.id })
        }
        this.emitLog(agent.config.id, `attempt ${attempt} failed: ${String(err)} — retrying`)
      } finally {
        clearTimeout(timer)
      }
    }
  }

  private async runPipeline(task: string): Promise<void> {
    let currentInput = task
    const outputs: Record<string, string> = {}

    for (const agent of this.agents) {
      await this.waitIfPaused()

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

      while (attempts < maxRetries) {
        attempts++
        try {
          lastOutput = await Promise.race([
            agent.run(currentInput),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Timeout: ${agent.config.id}`)), timeoutMs)
            ),
          ])
          outputs[agent.config.id] = lastOutput
          break
        } catch (err) {
          if (attempts >= maxRetries) {
            this.stateManager.setPipelineStatus('error')
            this.emit('pipelineStatus', { status: 'error' })
            this.emit('error', { agentId: agent.config.id, error: String(err) })
            throw err
          }
        }
      }

      currentInput = lastOutput
    }

    this.stateManager.setPipelineStatus('done')
    this.emit('pipelineStatus', { status: 'done' })
    this.emit('done', { outputs })
  }

  private async waitIfPaused(): Promise<void> {
    while (this.paused && !this.stopped) {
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
    this.stateManager.setPipelineStatus('paused')
    this.emit('paused')
  }

  resume(): void {
    if (!this.paused) return
    this.paused = false
    this.stateManager.setPipelineStatus('running')
    this.emit('resumed')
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
    this.stopRun?.(this.stopped)
  }

  getState(): ReturnType<PipelineStateManager['get']> | null {
    return this.stateManager?.get() ?? null
  }
}
