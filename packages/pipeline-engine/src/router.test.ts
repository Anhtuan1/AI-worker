import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { BaseAgent, getTradePack } from '@ai-worker/agent-runtime'
import type { AgentConfig, PipelineState } from '@ai-worker/shared'
import { PipelineEngine } from './engine.js'
import { chainPlan, clampConfig, clarifyRequirement, fallbackPlan, parseClarifiedBrief, parseRoutePlan } from './router.js'

class ScriptedAgent extends BaseAgent {
  inputs: string[] = []
  constructor(config: Partial<AgentConfig> & { id: string }, private replies: string[]) {
    super({ name: config.name ?? config.id, emoji: '•', role: config.role ?? '', model: 'x', provider: 'openai', tools: [], color: '#fff', maxRetries: 1, ...config } as AgentConfig)
  }
  async run(input: string): Promise<string> {
    this.inputs.push(input)
    this.setStatus('running')
    const r = this.replies.length > 1 ? this.replies.shift()! : this.replies[0]
    this.setStatus('done')
    return r
  }
}

const team = [
  { id: 'writer', name: 'Writer', role: 'Writes' },
  { id: 'editor', name: 'Editor', role: 'Checks', receivesChecks: true },
]

describe('parseRoutePlan', () => {
  it('reads a fenced plan, matches a name, and caps tasks and new agents', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ title: `T${i}`, brief: `Do piece ${i}`, agentId: 'writer' }))
    const capped = parseRoutePlan(JSON.stringify({ tasks: many }), team)
    expect(capped!.tasks).toHaveLength(8)
    expect(capped!.tasks[0].agentId).toBe('writer')

    const text = [
      'Here is the plan',
      '```json',
      JSON.stringify({
        tasks: [
          { title: 'Open', brief: 'Write the opening paragraph.', agent: 'Writer' },
          { brief: 'no title is fine', agentId: 'missing' },
          { title: 'Icon', brief: 'Draw a 32px icon.', create: { name: 'Icon designer', role: 'Draw icons', basedOn: 'writer' } },
          { title: 'Again', brief: 'Another missing role.', create: { name: 'Router', role: 'Should not take the router id', basedOn: 'nobody' } },
        ],
      }),
      '```',
    ].join('\n')
    const plan = parseRoutePlan(text, team, ['router'])
    expect(plan!.tasks.map((t) => t.agentId)).toEqual(['writer', 'icon-designer'])
    expect(plan!.tasks[1].create).toMatchObject({ basedOn: 'writer', name: 'Icon designer' })
    expect(plan!.tasks[0].title).toBe('Open')

    const creates = Array.from({ length: 4 }, (_, i) => ({
      title: `C${i}`, brief: `Piece ${i}`, create: { name: `Helper ${i}`, role: 'Help', basedOn: 'writer' },
    }))
    expect(parseRoutePlan(JSON.stringify({ tasks: creates }), team)!.tasks).toHaveLength(3)
    expect(parseRoutePlan('not a plan', team)).toBeNull()
    expect(fallbackPlan('Whole request', team).tasks.map((t) => t.brief)).toEqual(['Whole request', 'Whole request'])
  })

  it('puts a reader before a checker and links the next brief to that task', () => {
    const onlyChecker = chainPlan({
      tasks: [{ title: 'Test', brief: 'Test adding a member in the owner web.', agentId: 'editor' }],
    }, team, 'Add a member in the owner web')
    expect(onlyChecker.tasks.map((t) => t.agentId)).toEqual(['writer', 'editor'])
    expect(onlyChecker.tasks[0].title).toBe('Understand the project')
    expect(onlyChecker.tasks[0].brief).toContain('Read the project before anyone else works')
    expect(onlyChecker.tasks[0].brief).toContain('Add a member in the owner web')
    expect(onlyChecker.tasks[1].brief).toContain('Continue from the previous task "Understand the project" (Writer)')

    const reversed = chainPlan({
      tasks: [
        { title: 'Test', brief: 'Test the studio page.', agentId: 'editor' },
        { title: 'Read', brief: 'Find the studio screen.', agentId: 'writer' },
      ],
    }, team, 'Add a member')
    expect(reversed.tasks.map((t) => t.agentId)).toEqual(['writer', 'editor'])
    expect(reversed.tasks[0].brief).toBe('Find the studio screen.')
    expect(reversed.tasks[1].brief).toContain('Continue from the previous task "Read" (Writer)')

    const ordered = chainPlan({
      tasks: [
        { title: 'Opening', brief: 'Write the opening.', agentId: 'writer' },
        { title: 'Check', brief: 'Check the opening.', agentId: 'editor' },
      ],
    }, team, 'req')
    expect(ordered.tasks[0].brief).toBe('Write the opening.')
    expect(ordered.tasks[1].brief).toContain('Continue from the previous task "Opening" (Writer)')
  })

  it('reads with the agent who has the repo, and puts the fixer before each checker', () => {
    const software = [
      { id: 'pm', name: 'PM', hands: ['text'] },
      { id: 'planner', name: 'Planner', hands: ['repo', 'shell'] },
      { id: 'coder', name: 'Coder', hands: ['repo', 'shell'] },
      { id: 'reviewer', name: 'Reviewer', receivesChecks: true, sendBackTo: 'coder', hands: ['text'] },
      { id: 'tester', name: 'Tester', receivesChecks: true, sendBackTo: 'coder', hands: ['browser'] },
    ]
    const onlyTester = chainPlan({
      tasks: [{ title: 'Test', brief: 'Test adding a member.', agentId: 'tester' }],
    }, software, 'Add a member')
    expect(onlyTester.tasks.map((t) => t.agentId)).toEqual(['planner', 'coder', 'tester'])
    expect(onlyTester.tasks[0].title).toBe('Understand the project')
    expect(onlyTester.tasks[1].title).toBe('Make the change')

    const onlyReviewer = chainPlan({
      tasks: [{ title: 'Review', brief: 'Review the diff.', agentId: 'reviewer' }],
    }, software, 'Add a member')
    expect(onlyReviewer.tasks.map((t) => t.agentId)).toEqual(['planner', 'coder', 'reviewer'])

    const both = chainPlan({
      tasks: [
        { title: 'Review', brief: 'Review the diff.', agentId: 'reviewer' },
        { title: 'Test', brief: 'Test the screen.', agentId: 'tester' },
      ],
    }, software, 'Add a member')
    expect(both.tasks.map((t) => t.agentId)).toEqual(['planner', 'coder', 'reviewer', 'tester'])

    const textOnly = [
      { id: 'pm', name: 'PM', hands: ['text'] },
      { id: 'editor', name: 'Editor', receivesChecks: true, hands: ['text'] },
    ]
    const fallback = chainPlan({
      tasks: [{ title: 'Check', brief: 'Check it.', agentId: 'editor' }],
    }, textOnly, 'req')
    expect(fallback.tasks.map((t) => t.agentId)).toEqual(['pm', 'editor'])
  })

  it('clarifies a failed check and keeps a rewritten brief', () => {
    const text = clarifyRequirement('Write the opening paragraph.', 'The rent figure 100 is missing.\nVERDICT: REJECT')
    expect(text).toContain('The previous attempt failed a check')
    expect(text).toContain('Original requirement: Write the opening paragraph.')
    expect(text).toContain('The rent figure 100 is missing.')
    expect(text).toContain('VERDICT: REJECT')
    expect(parseClarifiedBrief('{"brief":"Put 100 in the first line."}')).toBe('Put 100 in the first line.')
    expect(parseClarifiedBrief('{"tasks":[{"title":"x","brief":"y","agentId":"writer"}]}')).toBeNull()
  })

  it('does not give a new agent a hand or a shell pattern the base agent lacks', () => {
    const base = { id: 'writer', name: 'Writer', emoji: '•', role: 'Writes', model: 'x', provider: 'openai' as const, tools: ['read'], hands: ['text'], color: '#fff', maxRetries: 1, shellAllow: ['^echo'] }
    const next = { ...base, id: 'icon', hands: ['text', 'browser'], tools: ['read', 'shell'], shellAllow: ['^echo', '^rm'], receivesChecks: true }
    const clamped = clampConfig(base, next, ['^echo', '^rm', '^git push'])
    expect(clamped.hands).toEqual(['text'])
    expect(clamped.tools).toEqual(['read'])
    expect(clamped.shellAllow).toEqual(['^echo'])
    expect(clamped.receivesChecks).toBe(false)
    const open = clampConfig({ ...base, shellAllow: undefined }, { ...next, shellAllow: ['^rm'] }, ['^echo'])
    expect(open.shellAllow).toBeUndefined()
  })
})

describe('routed trade run', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  const start = (engine: PipelineEngine, agents: BaseAgent[], extra: Record<string, unknown> = {}) => {
    dir = mkdtempSync(join(tmpdir(), 'route-'))
    return engine.startTrade({
      pack: getTradePack('content'), task: 'Write the November rent story, add a meta description, and draw a hero image.',
      models: { reasoning: 'x', fast: 'x' }, configDir: join(dir, 'cfg'), outputRoot: dir,
      agents, maxRevisions: 1, ...extra,
    })
  }

  it('reads the project before a checker and hands that finding to the next task', async () => {
    const plan = JSON.stringify({
      tasks: [{ title: 'Check studio', brief: 'Test adding a member in the owner web.', agentId: 'editor' }],
    })
    const router = new ScriptedAgent({ id: 'router', name: 'Router' }, [plan])
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer', role: 'Reads the project' }, ['Owner web is aicc-center on port 8020.'])
    const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true }, ['VERDICT: APPROVE'])
    const result = await start(new PipelineEngine(), [writer, editor], { route: true, routerAgent: router })
    expect(result.verdict).toBe('approved')
    expect(writer.inputs[0]).toContain('Read the project before anyone else works')
    expect(writer.inputs[0]).toContain('November rent story')
    expect(editor.inputs[0]).toContain('Test adding a member in the owner web.')
    expect(editor.inputs[0]).toContain('Continue from the previous task "Understand the project" (Writer)')
    expect(editor.inputs[0]).toContain('Owner web is aicc-center on port 8020.')
  })

  it('a routed checker reads only the agents named in from', async () => {
    const plan = JSON.stringify({
      tasks: [
        { title: 'Read', brief: 'Find the studio screen.', agentId: 'writer' },
        { title: 'Check', brief: 'Check the studio screen.', agentId: 'editor' },
      ],
    })
    const run = async (from: string[]) => {
      const router = new ScriptedAgent({ id: 'router', name: 'Router' }, [plan])
      const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, ['Owner web is aicc-center on port 8020.'])
      const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true, from }, ['VERDICT: APPROVE'])
      await start(new PipelineEngine(), [writer, editor], { route: true, routerAgent: router })
      return editor.inputs[0]
    }
    const blocked = await run(['nobody'])
    rmSync(dir, { recursive: true, force: true })
    expect(blocked).toContain('Check the studio screen.')
    expect(blocked).not.toContain('Owner web is aicc-center on port 8020.')
    const open = await run(['writer'])
    expect(open).toContain('Owner web is aicc-center on port 8020.')
  })

  it('splits one request into a small brief per agent', async () => {
    const plan = JSON.stringify({
      tasks: [
        { title: 'Opening', brief: 'Write the opening paragraph. Mention November rent.', agentId: 'writer' },
        { title: 'Check', brief: 'Check that the opening paragraph mentions November rent.', agentId: 'editor' },
      ],
    })
    const router = new ScriptedAgent({ id: 'router', name: 'Router' }, [plan])
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, ['The November rent is due.'])
    const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true }, ['VERDICT: APPROVE'])
    const result = await start(new PipelineEngine(), [writer, editor], { route: true, routerAgent: router })
    expect(result.verdict).toBe('approved')
    expect(writer.inputs[0]).toContain('Write the opening paragraph')
    expect(writer.inputs[0]).not.toContain('hero image')
    expect(editor.inputs[0]).toContain('Check that the opening paragraph')
    expect(router.inputs).toHaveLength(1)
  })

  it('creates a missing agent from a base agent and refuses wider hands', async () => {
    const plan = JSON.stringify({
      tasks: [{ title: 'Notes', brief: 'Write three bullets about the rent.', create: { name: 'Note taker', role: 'Write short notes', basedOn: 'writer' } }],
    })
    const router = new ScriptedAgent({ id: 'router', name: 'Router' }, [plan])
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer', hands: ['text'], tools: ['read'], shellAllow: ['^echo'] }, ['UNUSED'])
    let spawned: ScriptedAgent | undefined
    const engine = new PipelineEngine()
    let roster: PipelineState | undefined
    engine.on('roster', (state) => { roster = state as PipelineState })
    const result = await start(engine, [writer], {
      route: true,
      routerAgent: router,
      spawn: (base, spec) => {
        expect(base.config.id).toBe('writer')
        expect(spec).toMatchObject({ id: 'note-taker', basedOn: 'writer' })
        spawned = new ScriptedAgent({
          ...base.config, id: spec.id, name: spec.name, role: spec.role,
          hands: ['text', 'browser'], tools: ['read', 'shell'], shellAllow: ['^echo', '^rm'], receivesChecks: true,
        }, ['NOTES'])
        return spawned
      },
    })
    expect(result.verdict).toBe('no-review')
    expect(spawned!.inputs[0]).toContain('three bullets about the rent')
    expect(writer.inputs).toHaveLength(0)
    expect(spawned!.config.hands).toEqual(['text'])
    expect(spawned!.config.tools).toEqual(['read'])
    expect(spawned!.config.shellAllow).toEqual(['^echo'])
    expect(spawned!.config.receivesChecks).toBe(false)
    expect(engine.getState()!.agents['note-taker']).toMatchObject({ name: 'Note taker' })
    expect(engine.getState()!.agents.writer.status).toBe('skipped')
    expect(Object.keys(roster!.agents)).toEqual(['router', 'note-taker', 'writer'])
  })

  it('on a failed check, sends a clearer requirement and the error back to the producer', async () => {
    const plan = JSON.stringify({
      tasks: [
        { title: 'Post', brief: 'Write a post that names November rent as 100.', agentId: 'writer' },
        { title: 'Check', brief: 'Check the rent figure.', agentId: 'editor' },
      ],
    })
    const router = new ScriptedAgent({ id: 'router', name: 'Router' }, [plan])
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, ['no number', 'November rent is 100'])
    const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true }, [
      'The rent figure 100 is missing.\nVERDICT: REJECT',
      'VERDICT: APPROVE',
    ])
    const result = await start(new PipelineEngine(), [writer, editor], { route: true, routerAgent: router })
    expect(result.verdict).toBe('approved')
    expect(writer.inputs[1]).toContain('The previous attempt failed a check')
    expect(writer.inputs[1]).toContain('Original requirement: Write a post that names November rent as 100.')
    expect(writer.inputs[1]).toContain('The rent figure 100 is missing.')
    expect(writer.inputs[1]).toContain('# Reviewer feedback to address')
    expect(writer.inputs[0]).not.toContain('The previous attempt failed a check')
  })

  it('uses a rewritten brief from the router when the reply is a requirement', async () => {
    const plan = JSON.stringify({
      tasks: [
        { title: 'Post', brief: 'Write a post that names November rent as 100.', agentId: 'writer' },
        { title: 'Check', brief: 'Check the rent figure.', agentId: 'editor' },
      ],
    })
    const router = new ScriptedAgent({ id: 'router', name: 'Router' }, [
      plan,
      '{"brief":"Put the number 100 in the first line of the post."}',
    ])
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, ['no number', '100'])
    const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true }, ['VERDICT: REJECT', 'VERDICT: APPROVE'])
    await start(new PipelineEngine(), [writer, editor], { route: true, routerAgent: router })
    expect(writer.inputs[1]).toContain('Put the number 100 in the first line of the post.')
    expect(writer.inputs[1]).toContain('# Reviewer feedback to address')
    expect(writer.inputs[1]).not.toContain('The previous attempt failed a check')
  })

  it('falls back to the fixed order when the router reply is not a plan', async () => {
    const router = new ScriptedAgent({ id: 'router', name: 'Router' }, ['I will assign this shortly.'])
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, ['draft'])
    const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true }, ['VERDICT: APPROVE'])
    const task = 'Write the November rent story, add a meta description, and draw a hero image.'
    const result = await start(new PipelineEngine(), [writer, editor], { route: true, routerAgent: router })
    expect(result.verdict).toBe('approved')
    expect(writer.inputs[0]).toContain(`# Task\n${task}`)
    expect(editor.inputs[0]).toContain(`# Task\n${task}`)
    expect(editor.inputs[0]).toContain('draft')
    expect(writer.inputs).toHaveLength(1)
  })

  it('keeps the fixed pipeline when route is off, even if a router agent was passed', async () => {
    const router = new ScriptedAgent({ id: 'router', name: 'Router' }, ['{"tasks":[]}'])
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, ['draft'])
    const result = await start(new PipelineEngine(), [writer], { routerAgent: router })
    expect(result.verdict).toBe('no-review')
    expect(router.inputs).toHaveLength(0)
    expect(writer.inputs[0]).toContain('# Task\nWrite the November rent story')
  })

  it('still runs the team when the router itself fails', async () => {
    const router = new ScriptedAgent({ id: 'router', name: 'Router' }, [])
    router.run = async function (this: ScriptedAgent, input: string) {
      this.inputs.push(input)
      throw new Error('router down')
    }
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, ['draft'])
    const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true }, ['VERDICT: APPROVE'])
    const result = await start(new PipelineEngine(), [writer, editor], { route: true, routerAgent: router })
    expect(result.verdict).toBe('approved')
    expect(writer.inputs).toHaveLength(1)
    expect(router.inputs.length).toBeGreaterThan(0)
  })
})
