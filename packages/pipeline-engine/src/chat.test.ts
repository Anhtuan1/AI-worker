import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { BaseAgent, getTradePack } from '@ai-worker/agent-runtime'
import type { AgentConfig } from '@ai-worker/shared'
import { PipelineEngine } from './engine.js'
import { chatText } from './chat.js'

class ScriptedAgent extends BaseAgent {
  constructor(config: Partial<AgentConfig> & { id: string }, private reply: string) {
    super({ name: config.name ?? config.id, emoji: '•', role: '', model: 'x', provider: 'openai', tools: [], color: '#fff', maxRetries: 1, ...config } as AgentConfig)
  }
  async run(): Promise<string> {
    this.setStatus('running')
    this.setStatus('done')
    return this.reply
  }
}

describe('chatText', () => {
  it('keeps the reply and the verdict, and drops the file body', () => {
    const text = chatText([
      'Opening paragraph is ready.',
      '```file:posts/a.md',
      'the whole draft that should not be pasted into the chat',
      '```',
      '```run',
      'node {pack}/tools/peek.mjs tree .',
      '```',
      '```text',
      'long runner noise',
      'RESULT: PASS',
      '```',
      'VERDICT: APPROVE',
    ].join('\n'))
    expect(text).toContain('Opening paragraph is ready.')
    expect(text).toContain('Delivered `posts/a.md`.')
    expect(text).not.toContain('should not be pasted')
    expect(text).toContain('$ node {pack}/tools/peek.mjs tree .')
    expect(text).toContain('RESULT: PASS')
    expect(text).toContain('VERDICT: APPROVE')
    expect(text).not.toContain('long runner noise')
    const long = chatText('start\n' + 'word '.repeat(2000) + '\nVERDICT: REJECT')
    expect(long.length).toBeLessThan(1800)
    expect(long).toContain('…')
    expect(long).toContain('VERDICT: REJECT')
  })
})

describe('live conversation', () => {
  let dir: string
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('posts each agent reply, in order, onto the run', async () => {
    dir = mkdtempSync(join(tmpdir(), 'chat-'))
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, '```file:posts/a.md\nsecret draft\n```\nThe opening mentions November rent.')
    const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true }, 'The rent figure is missing.\nVERDICT: REJECT')
    const engine = new PipelineEngine()
    const heard: string[] = []
    engine.on('agentChat', (line: { name: string }) => heard.push(line.name))
    await engine.startTrade({
      pack: getTradePack('content'), task: 'Write the rent story', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, agents: [writer, editor], maxRevisions: 0,
    })
    const chat = engine.getState()!.chat!
    expect(heard).toEqual(['Writer', 'Editor'])
    expect(chat.map((l) => l.name)).toEqual(['Writer', 'Editor'])
    expect(chat[0].text).toContain('Delivered `posts/a.md`.')
    expect(chat[0].text).toContain('November rent')
    expect(chat[0].text).not.toContain('secret draft')
    expect(chat[1].text).toContain('VERDICT: REJECT')
    expect(chat[1].revision).toBe(0)
  })

  it('gives the next agent a request the owner typed', async () => {
    dir = mkdtempSync(join(tmpdir(), 'chat-owner-'))
    const engine = new PipelineEngine()
    const writer = new ScriptedAgent({ id: 'writer', name: 'Writer' }, 'The work order is ready.')
    const editor = new ScriptedAgent({ id: 'editor', name: 'Editor', receivesChecks: true }, 'VERDICT: APPROVE')
    const inputs: string[] = []
    writer.run = async () => {
      engine.ownerSay('Look in modules/auth, not src/auth.', 'editor')
      writer.setStatus('done')
      return 'The work order is ready.'
    }
    editor.run = async (input: string) => {
      inputs.push(input)
      editor.setStatus('done')
      return 'VERDICT: APPROVE'
    }
    await engine.startTrade({
      pack: getTradePack('content'), task: 'Find the auth module', models: { reasoning: 'x', fast: 'x' },
      configDir: join(dir, 'cfg'), outputRoot: dir, agents: [writer, editor], maxRevisions: 0,
    })
    expect(inputs[0]).toContain('The owner wrote in the conversation')
    expect(inputs[0]).toContain('To Editor: Look in modules/auth, not src/auth.')
    const you = engine.getState()!.chat!.find((l) => l.agentId === 'owner')
    expect(you).toMatchObject({ name: 'You', to: 'editor', text: 'Look in modules/auth, not src/auth.' })
  })
})
