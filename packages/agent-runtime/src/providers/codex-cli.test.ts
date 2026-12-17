import { describe, it, expect } from 'vitest'
import { buildCodexCliCall, parseCodexCliOutput } from './codex-cli.js'
import { getProvider, supportsImages } from '../provider-factory.js'

describe('codex CLI provider', () => {
  it('builds a headless call with tools off and the model after the prefix', () => {
    const { args, stdin } = buildCodexCliCall('codex-cli/gpt-5.6-luna', [
      { role: 'system', content: 'Be brief' },
      { role: 'user', content: 'Hi' },
    ], '/tmp/codex-work')
    expect(args[0]).toBe('exec')
    expect(args).toContain('--json')
    expect(args).toContain('--ignore-user-config')
    expect(args).toContain('--sandbox')
    expect(args[args.indexOf('--sandbox') + 1]).toBe('read-only')
    expect(args[args.indexOf('-C') + 1]).toBe('/tmp/codex-work')
    expect(args[args.indexOf('-m') + 1]).toBe('gpt-5.6-luna')
    expect(args).toContain('shell_tool')
    expect(args).toContain('unified_exec')
    expect(args.at(-1)).toBe('-')
    expect(stdin).toContain('Be brief')
    expect(stdin.endsWith('Hi')).toBe(true)
  })

  it('resumes without ephemeral mode and keeps the sandbox read-only', () => {
    const id = '22222222-2222-4222-8222-222222222222'
    const { args } = buildCodexCliCall('codex-cli/gpt-6-luna', [{ role: 'user', content: 'Hi' }], '/tmp/images', {
      resumeSessionId: id, cwd: '/tmp/aiw-codex',
    })
    expect(args.slice(0, 4)).toEqual(['exec', 'resume', id, '--all'])
    expect(args).not.toContain('--ephemeral')
    expect(args[args.indexOf('--sandbox') + 1]).toBe('read-only')
    expect(args).toContain('shell_tool')
    expect(args).toContain('unified_exec')
    expect(args[args.indexOf('-C') + 1]).toBe('/tmp/aiw-codex')
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox')
  })

  it('keeps a fresh call ephemeral', () => {
    const { args } = buildCodexCliCall('codex-cli/gpt-6-luna', [{ role: 'user', content: 'Hi' }])
    expect(args).toContain('--ephemeral')
    expect(args).not.toContain('resume')
  })

  it('defaults a bare codex-cli id to gpt-6-luna', () => {
    const { args } = buildCodexCliCall('codex-cli', [{ role: 'user', content: 'Hi' }])
    expect(args[args.indexOf('-m') + 1]).toBe('gpt-6-luna')
  })

  it('parses the last agent message and token usage', () => {
    const out = [
      '{"type":"thread.started","thread_id":"t1"}',
      '{"type":"turn.started"}',
      '{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"draft"}}',
      '{"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"OK"}}',
      '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":4,"output_tokens":2,"reasoning_output_tokens":1}}',
    ].join('\n')
    expect(parseCodexCliOutput(out)).toEqual({ content: 'OK', tokensUsed: 17 })
  })

  it('surfaces a failed turn', () => {
    expect(() => parseCodexCliOutput('{"type":"turn.failed","error":{"message":"Not logged in"}}'))
      .toThrow(/Not logged in/)
  })

  it('routes codex-cli separately from the OpenAI API', () => {
    expect(getProvider('codex-cli/gpt-6-luna').providerName).toBe('codex-cli')
    expect(getProvider('gpt-4o').providerName).toBe('openai')
    expect(supportsImages('codex-cli/gpt-6-luna')).toBe(true)
  })
})
