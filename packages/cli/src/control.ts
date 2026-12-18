import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { basename, join, resolve } from 'path'
import { listTradePacks, getTradePack, agentInstructions, tradeAgentConfigs, PROVIDERS, providerAvailability, getProvider, TradeAgent, providerOf, ollamaReachable } from '@ai-worker/agent-runtime'
import { rejectionNotes, type PipelineEngine } from '@ai-worker/pipeline-engine'
import type { ControlProject, RunControl, TeamAgent } from '@ai-worker/dashboard-server'
import type { ModelTier } from '@ai-worker/shared'
import { ProjectRegistry } from './projects.js'
import { projectTradesDir, readAgentOverrides, readCompany, withTradeSkills, writeCompany } from './company.js'
import { listSkills, saveSkill, removeSkill } from './skills.js'
import { chatWithAgent, readChat, clearChat } from './chat.js'
import { autostartState, setAutostart } from './autostart.js'
import { listWorkflows, saveWorkflow, createWorkflow, removeWorkflow, addAgentToWorkflow } from './workflows.js'
import { listAgentTemplates, saveAgentTemplate, removeAgentTemplate, draftAgent } from './agent-templates.js'
import { scanProject, proposeTeam } from './project-scan.js'
import { writeTeamWorkflow, readProfile, writeProfile, addPrivate } from './project-team.js'
import { recordSession } from './agent-learning.js'
import { listSessions, resetSession, sessionHook } from './cli-sessions.js'
import { assignWorkItem, beginWork, commentWorkItem, finishWork, getWorkItem, listWorkItems, noteWorkStep, openWorkItem, releaseWorkItem, wakeBrief } from './work-items.js'
import { connectIntegration } from './integration-connect.js'
import { PROVIDER_SECRET, saveEnvSecret, startProviderLogin } from './provider-connect.js'

const FALLBACK_MODELS: Record<ModelTier, string> = { reasoning: 'claude-cli/sonnet', fast: 'claude-cli/haiku' }

/** Lets the dashboard manage projects and start runs in any of them (plus the folder the server runs in). */
export function createRunControl(registry = new ProjectRegistry(), cwd = process.cwd()): RunControl {
  const same = (a: string, b: string) => resolve(a).replace(/\\/g, '/').toLowerCase() === resolve(b).replace(/\\/g, '/').toLowerCase()
  const folders = () => {
    const list = registry.getAll().filter((p) => existsSync(p.path)).map((p) => ({ name: p.name, path: p.path }))
    if (existsSync(join(cwd, '.ai-worker')) && !list.some((p) => same(p.path, cwd))) {
      let name = basename(cwd) || 'current'
      if (list.some((p) => p.name === name)) name += ' (here)'
      list.push({ name, path: cwd })
    }
    const current = registry.getCurrent()?.name
    return list.sort((a, b) => Number(b.name === current) - Number(a.name === current))
  }
  const folder = (name: string) => {
    const p = folders().find((x) => x.name === name)
    if (!p) throw new Error(`Unknown project "${name}"`)
    return p
  }
  const conf = (name: string) => join(folder(name).path, '.ai-worker')
  const packs = (configDir: string) => listTradePacks([projectTradesDir(configDir)])
  const modelsOf = (configDir: string) => readCompany(configDir)?.models ?? FALLBACK_MODELS

  return {
    projects: () => folders().map((p): ControlProject => {
      const configDir = join(p.path, '.ai-worker')
      const company = readCompany(configDir)
      const profile = readProfile(configDir)
      return {
        ...p,
        ...(profile ? { profile: { summary: profile.summary, description: profile.description, work: profile.work, stack: profile.stack } } : {}),
        defaultTrade: company?.defaultTrade,
        models: company?.models,
        trades: packs(configDir).map((t) => ({
          id: t.id, name: t.name, description: t.description, status: t.status,
          agents: t.pipeline.map((id) => { const a = t.agents.find((x) => x.id === id)!; return `${a.emoji} ${a.name}` }),
          starterTasks: t.starterTasks ?? [],
        })),
      }
    }),

    async start({ project, trade, task, agent, workItemId, route, maxRevisions, continuous }, engine: PipelineEngine) {
      const p = folder(project)
      const configDir = join(p.path, '.ai-worker')
      let pack = getTradePack(trade, [projectTradesDir(configDir)])
      if (agent) {
        // A task for one agent: it works, the reviewers after it check, and it fixes what they reject
        const me = pack.agents.find((a) => a.id === agent)
        if (!me) throw new Error(`No such agent "${agent}" trong ${pack.name}`)
        const reviewers = me.receivesChecks ? [] : pack.pipeline.slice(pack.pipeline.indexOf(agent) + 1).filter((id) => pack.agents.find((a) => a.id === id)?.receivesChecks)
        pack = {
          ...pack,
          pipeline: [agent, ...reviewers],
          agents: pack.agents.map(({ from: _f, sendBackTo: _s, ...a }) => (a.receivesChecks && a.id !== agent ? { ...a, sendBackTo: agent } : a)),
        }
      }
      const overrides = withTradeSkills(pack, readAgentOverrides(configDir, pack.pipeline), configDir)
      const work = beginWork(configDir, task, agent, workItemId)
      const r = await engine.startTrade({
        pack, task, configDir, models: modelsOf(configDir), projectRoot: p.path,
        overrides, outputRoot: join(configDir, 'output'),
        // A full request is assigned by the router. One named agent, or a rejection follow-up, keeps the fixed step.
        route: route ?? !agent,
        ...(maxRevisions !== undefined ? { maxRevisions } : {}),
        ...(continuous ? { continuous: true } : {}),
        workThread: work?.text,
        onStep: work ? (step) => { try { noteWorkStep(configDir, work.id, step) } catch { /* the run still finishes */ } } : undefined,
        session: sessionHook(configDir, p.path),
      })
      let note: string | undefined
      try {
        finishWork(configDir, work?.id, { outputDir: r.outputDir, verdict: r.verdict, agentId: agent })
        const team = pack.pipeline.map((id) => {
          const spec = pack.agents.find((a) => a.id === id)
          return { id, name: spec?.name ?? id }
        })
        note = recordSession(configDir, { task, verdict: r.verdict, outputDir: r.outputDir, outputs: r.outputs, team })
      } catch { /* learning is a bonus; the run itself is done */ }
      return { outputDir: r.outputDir, verdict: r.verdict, note, ...(r.verdict === 'rejected' ? { rejectionNotes: rejectionNotes(r.outputs) } : {}) }
    },

    async scanProject(path, model) {
      const dir = resolve(path.trim())
      return scanProject(dir, model || FALLBACK_MODELS.reasoning)
    },
    async proposeTeam(input) {
      const configDir = input.project ? conf(input.project) : undefined
      const profile = { ...(configDir ? readProfile(configDir) ?? {} : {}), ...(input.profile ?? {}) }
      const model = input.model || (configDir && readCompany(configDir)?.models.reasoning) || FALLBACK_MODELS.reasoning
      let existing = input.existing
      if (!existing && configDir) {
        const company = readCompany(configDir)
        const w = company && listWorkflows(configDir).find((x) => x.id === company.defaultTrade)
        existing = w?.pipeline.map((id) => { const a = w.agents.find((x) => x.id === id)!; return { key: id, name: a.name, role: a.role, reviewer: a.receivesChecks } })
      }
      return proposeTeam(profile, { model, existing, ask: input.ask })
    },
    profile: (project) => readProfile(conf(project)) ?? null,
    saveProfile: (project, patch) => writeProfile(conf(project), patch as any),

    addProject({ path, name, trade, models, profile, team, private: hidden }) {
      const dir = resolve(path.trim())
      if (!path.trim() || !existsSync(dir) || !statSync(dir).isDirectory()) throw new Error('Folder does not exist')
      if (folders().some((x) => same(x.path, dir))) throw new Error('This folder is already a project')
      const n = (name?.trim() || basename(dir)).slice(0, 60)
      if (folders().some((x) => x.name === n)) throw new Error(`There is already a project named "${n}"`)
      const configDir = join(dir, '.ai-worker')
      if (hidden?.length) addPrivate(configDir, hidden)
      if (profile) writeProfile(configDir, profile as any)
      let agentIds: Record<string, string> | undefined
      if (team?.agents.length) {
        // The team chosen in the wizard becomes the project's own workflow (and its default)
        const t = writeTeamWorkflow(configDir, { name: team.name || 'Project team', description: (profile as any)?.summary ?? '', agents: team.agents, starterTasks: (profile as any)?.suggestedWork })
        agentIds = t.ids
        const pack = getTradePack(t.id, [projectTradesDir(configDir)])
        const m = { ...FALLBACK_MODELS, ...(readCompany(configDir)?.models ?? {}), ...(models ?? {}) }
        const old = readCompany(configDir)
        if (old) {
          old.trades = [...new Set([...old.trades, t.id])]; old.defaultTrade = t.id; old.models = m
          writeFileSync(join(configDir, 'company.json'), JSON.stringify(old, null, 2) + '\n')
        } else {
          writeCompany(configDir, [pack], t.id, m)
          const gi = join(configDir, '.gitignore')
          if (!existsSync(gi)) writeFileSync(gi, 'output/\nbacklog.json\nautopilot*.json\nchats/\n')
        }
        // Per-agent AI and skills from the wizard
        for (const a of team.agents) {
          const id = t.ids[a.key]
          const f = join(configDir, 'agents', `${id}.json`)
          const cur = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown> : { id }
          if (a.model) { cur.model = a.model; delete cur.provider } else { delete cur.model; delete cur.provider }
          if (a.skills?.length) cur.skills = a.skills
          mkdirSync(join(configDir, 'agents'), { recursive: true })
          writeFileSync(f, JSON.stringify(cur, null, 2) + '\n')
        }
        // Always-on works toward what the owner described
        const ap = join(configDir, 'autopilot.json')
        const goal = [(profile as any)?.description, (profile as any)?.work].filter(Boolean).join('\n')
        if (!existsSync(ap) && goal) writeFileSync(ap, JSON.stringify({ enabled: false, mode: 'propose', goal }, null, 2))
      }
      // An existing .ai-worker folder is kept as it is; otherwise create the team
      if (!readCompany(configDir)) {
        const pack = packs(configDir).find((x) => x.id === trade)
        if (!pack) throw new Error(`No such team "${trade}"`)
        writeCompany(configDir, [pack], pack.id, { ...FALLBACK_MODELS, ...(models ?? {}) })
        const gi = join(configDir, '.gitignore')
        if (!existsSync(gi)) writeFileSync(gi, 'output/\nbacklog.json\nautopilot*.json\n')
      }
      registry.addProject({ name: n, path: dir })
      return { ...this.projects().find((x) => x.name === n)!, ...(agentIds ? { agentIds } : {}) }
    },

    removeProject(name) {
      // Only forgets the project: its folder and .ai-worker files stay
      if (!registry.getAll().some((x) => x.name === name)) throw new Error('This project is the folder the server runs from; it cannot be removed')
      registry.removeProject(name)
    },

    updateProject(name, patch) {
      const configDir = conf(name)
      const company = readCompany(configDir)
      if (!company) throw new Error('The project has no company.json')
      if (patch.defaultTrade) {
        if (!packs(configDir).some((x) => x.id === patch.defaultTrade)) throw new Error(`No such team "${patch.defaultTrade}"`)
        company.defaultTrade = patch.defaultTrade
        if (!company.trades.includes(patch.defaultTrade)) company.trades.push(patch.defaultTrade)
      }
      if (patch.models) {
        const old = { ...company.models }
        for (const tier of ['reasoning', 'fast'] as const) {
          const m = patch.models[tier]
          if (typeof m === 'string' && m.trim()) company.models[tier] = m.trim()
        }
        // Agent files written by init pin the tier's model: move those along (a model chosen for one agent stays)
        for (const pack of packs(configDir)) for (const a of pack.agents) {
          const f = join(configDir, 'agents', `${a.id}.json`)
          if (!existsSync(f)) continue
          const cur = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>
          if (cur.model === old[a.tier] && old[a.tier] !== company.models[a.tier]) {
            cur.model = company.models[a.tier]; delete cur.provider
            writeFileSync(f, JSON.stringify(cur, null, 2) + '\n')
          }
        }
      }
      writeFileSync(join(configDir, 'company.json'), JSON.stringify(company, null, 2) + '\n')
    },

    async providers() {
      const ok = providerAvailability()
      // The catalog treats Ollama as always offered. The Settings badge follows a live check.
      ok.ollama = await ollamaReachable()
      return PROVIDERS.map((p) => ({
        id: p.id, label: p.label, cost: p.cost, available: !!ok[p.id], needs: p.needs, vision: p.vision,
        models: [...new Set([p.models.reasoning, p.models.fast, ...p.more])],
        connect: (p.id === 'claude-cli' || p.id === 'grok-cli' || p.id === 'codex-cli' ? 'cli' : p.id === 'ollama' ? 'local' : 'key') as 'cli' | 'key' | 'local',
        secret: PROVIDER_SECRET[p.id] ?? null,
      }))
    },
    saveProviderSecret(provider, value) {
      const name = PROVIDER_SECRET[provider]
      if (!name) throw new Error('This AI does not use a key. Use Sign in.')
      saveEnvSecret(name, value)
      return { message: `Saved ${name}. This dashboard can use it now.` }
    },
    startProviderLogin,
    connectIntegration,

    workflows: (project) => listWorkflows(conf(project)),
    saveWorkflow: (project, trade, patch) => saveWorkflow(conf(project), trade, patch),
    createWorkflow(project, from, name, id) {
      const configDir = conf(project)
      const w = createWorkflow(configDir, from, name, id)
      const company = readCompany(configDir)
      if (company && !company.trades.includes(w.id)) { company.trades.push(w.id); writeFileSync(join(configDir, 'company.json'), JSON.stringify(company, null, 2) + '\n') }
      return w
    },
    removeWorkflow(project, trade) {
      const configDir = conf(project)
      removeWorkflow(configDir, trade)
      const company = readCompany(configDir)
      // The default must still exist
      if (company && !listTradePacks([projectTradesDir(configDir)]).some((p) => p.id === company.defaultTrade)) {
        company.defaultTrade = 'software'
        writeFileSync(join(configDir, 'company.json'), JSON.stringify(company, null, 2) + '\n')
      }
    },
    chat: (project, trade, agent, text) => text === undefined ? readChat(conf(project), trade, agent) : chatWithAgent(conf(project), folder(project).path, trade, agent, text),
    clearChat: (project, trade, agent) => clearChat(conf(project), trade, agent),
    async ask(project, prompt, tier = 'reasoning') {
      const models = readCompany(conf(project))?.models as Record<string, string> | undefined
      const model = models?.[tier] || models?.reasoning || 'claude-cli/sonnet'
      const call = (m: string) => new TradeAgent({ id: 'editor-ai', name: 'Editor AI', emoji: '✨', role: 'Edits code in the editor', model: m, provider: providerOf(m), tools: [], color: '#888', maxRetries: 1 }).complete([{ role: 'user', content: prompt }])
      try { return await call(model) } catch (e) {
        // The project's model needs an API key that is not set: fall back to the Claude CLI login (owner's default)
        const cli = tier === 'fast' ? 'claude-cli/haiku' : 'claude-cli/sonnet'
        if (model.startsWith('claude-cli/') || !/api ?key|authToken|authentication|401|unauthori[sz]ed/i.test((e as Error).message)) throw e
        return call(cli)
      }
    },
    async askDirect(project, prompt, model, history = []) {
      folder(project)
      const id = model.trim()
      if (!id) throw new Error('Choose an AI')
      const text = prompt.trim()
      if (!text) throw new Error('Write a question')
      const prior = history.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim()).slice(-8)
      const result = await getProvider(id).complete(id, [
        { role: 'system', content: `The owner is working in the project "${project}". Answer them directly. Do not start a team, do not edit files, and do not claim that work was done.` },
        ...prior.map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: text },
      ])
      const out = result.content.trim()
      if (!out) throw new Error('The AI returned no answer')
      return out
    },
    autostart: () => autostartState(),
    setAutostart: (on, port) => setAutostart(on, port),
    workItems: (project) => listWorkItems(conf(project)),
    openWork: (project, title) => openWorkItem(conf(project), String(title ?? '')),
    getWork: (project, id) => getWorkItem(conf(project), id),
    assignWork: (project, id, agentId) => assignWorkItem(conf(project), id, agentId),
    commentWork: (project, id, text, authorName = 'You') => commentWorkItem(conf(project), id, { authorId: 'owner', authorName, text }),
    releaseWork: (project, id) => releaseWorkItem(conf(project), id, 'open'),
    wakeBrief: (project, id) => {
      const item = getWorkItem(conf(project), id)
      if (!item) throw new Error('No such work item')
      return wakeBrief(item)
    },
    sessions: (project) => listSessions(conf(project), folder(project).path),
    resetSessions: (project, agentId?: string) => ({ cleared: resetSession(conf(project), agentId) }),
    skills: (project) => listSkills(project ? conf(project) : undefined),
    saveSkill: (s) => saveSkill(s),
    removeSkill: (id) => removeSkill(id),

    agentTemplates: () => listAgentTemplates(),
    saveAgentTemplate: (t) => saveAgentTemplate(t as any),
    removeAgentTemplate: (id) => removeAgentTemplate(id),
    async draftAgent(description, project, trade, workflow) {
      const configDir = project ? conf(project) : undefined
      const wf = configDir && trade ? listWorkflows(configDir).find((w) => w.id === trade) : undefined
      // The wizard drafts against a team that does not exist yet (given in the request)
      return draftAgent(description, { configDir, workflow: wf ? { name: wf.name, agents: wf.agents, pipeline: wf.pipeline } : workflow })
    },
    addAgent(project, trade, a) {
      const configDir = conf(project)
      // From a template: its fields, unless the request gives its own
      const tpl = a.template ? listAgentTemplates().find((t) => t.id === a.template) : undefined
      if (a.template && !tpl) throw new Error(`No such agent template "${a.template}"`)
      const spec = { ...(tpl ?? {}), ...Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) } as any
      if (!spec.name || !spec.role) throw new Error('The agent needs a name and a role')
      const r = addAgentToWorkflow(configDir, trade, spec)
      if (spec.skills?.length || spec.model) this.saveAgent!(project, trade, r.id, { skills: spec.skills, model: spec.model || undefined })
      return { id: r.id, workflow: listWorkflows(configDir).find((w) => w.id === trade) }
    },

    packs() {
      return listTradePacks().map((t) => ({
        id: t.id, name: t.name, description: t.description, status: t.status,
        agents: t.pipeline.map((id) => { const a = t.agents.find((x) => x.id === id)!; return `${a.emoji} ${a.name}` }),
      }))
    },

    async checkAi(model) {
      if (!model.trim()) throw new Error('Choose a model')
      const t = Date.now()
      try {
        const r = await getProvider(model).complete(model, [{ role: 'user', content: 'Reply with exactly: OK' }])
        return { ok: true, ms: Date.now() - t, message: r.content.trim().slice(0, 80) }
      } catch (e) {
        return { ok: false, ms: Date.now() - t, message: (e as Error).message.slice(0, 300) }
      }
    },

    team(project, trade) {
      const configDir = conf(project)
      const pack = getTradePack(trade, [projectTradesDir(configDir)])
      const overrides = withTradeSkills(pack, readAgentOverrides(configDir, pack.pipeline), configDir)
      const models = modelsOf(configDir)
      return tradeAgentConfigs(pack, models, overrides).map((c): TeamAgent => {
        const spec = pack.agents.find((a) => a.id === c.id)!
        const o = overrides[c.id] ?? {}
        return {
          id: c.id, name: c.name, emoji: c.emoji, role: c.role, tier: spec.tier, model: c.model,
          modelOverride: !!o.model && o.model !== models[spec.tier],
          instructions: o.instructions ?? agentInstructions(pack, c.id),
          customInstructions: !!o.instructions,
          skills: o.skills ?? [],
        }
      })
    },

    saveAgent(project, trade, agentId, patch) {
      const configDir = conf(project)
      const pack = getTradePack(trade, [projectTradesDir(configDir)])
      if (!pack.agents.some((a) => a.id === agentId)) throw new Error(`No such agent "${agentId}"`)
      const dir = join(configDir, 'agents')
      mkdirSync(dir, { recursive: true })
      const f = join(dir, `${agentId}.json`)
      const cur = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown> : { id: agentId }
      if (patch.model !== undefined) {
        // null or '' = follow the project's model for the agent's tier
        if (patch.model) { cur.model = patch.model.trim(); delete cur.provider } else { delete cur.model; delete cur.provider }
      }
      if (patch.skills !== undefined) {
        const known = new Set(listSkills(configDir).map((s) => s.id))
        const ids = [...new Set(patch.skills)].filter((s) => known.has(s))
        if (ids.length) cur.skills = ids; else delete cur.skills
      }
      if (patch.instructions !== undefined) {
        const text = patch.instructions.trim()
        // Same as the pack's text (or empty) = use the pack's, so pack updates still arrive
        if (!text || text === agentInstructions(pack, agentId).trim()) delete cur.instructions
        else cur.instructions = text.slice(0, 40_000)
      }
      writeFileSync(f, JSON.stringify(cur, null, 2) + '\n')
    },
  }
}
