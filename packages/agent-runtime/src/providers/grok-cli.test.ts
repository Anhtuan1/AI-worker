import { describe, it, expect } from 'vitest'
import { buildGrokCliCall, parseGrokCliOutput } from './grok-cli.js'
import { getProvider } from '../provider-factory.js'

describe('grok CLI provider', () => {
  it('builds a headless call with no tools and the model after the prefix', () => {
    const { args, stdin } = buildGrokCliCall('grok-cli/grok-4.7-build-fast', [
      { role: 'system', content: 'Be brief' },
      { role: 'user', content: 'Hi' },
    ])
    expect(args).toContain('--output-format')
    expect(args).toContain('stream-json')
    expect(args).toContain('--model')
    expect(args[args.indexOf('--model') + 1]).toBe('grok-4.7-build-fast')
    expect(args).toContain('--disallowed-tools')
    expect(args[args.indexOf('--disallowed-tools') + 1]).toContain('read_file')
    expect(args).toContain('--no-plan')
    expect(args).not.toContain('plan')
    expect(args[args.indexOf('--max-turns') + 1]).not.toBe('1')
    expect(args.at(-1)).toBe('-p')
    expect(args).toContain('--system-prompt-override')
    expect(stdin).toBe('Hi')
  })

  it('defaults a bare grok-cli id to grok-4.7', () => {
    const { args } = buildGrokCliCall('grok-cli', [{ role: 'user', content: 'Hi' }])
    expect(args[args.indexOf('--model') + 1]).toBe('grok-4.7')
  })

  it('parses the result line and its camelCase usage', () => {
    const out = [
      '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"OK"}]}}',
      '{"type":"result","subtype":"success","is_error":false,"result":"OK","usage":{"inputTokens":10,"outputTokens":2,"cacheReadTokens":4,"reasoningTokens":1}}',
    ].join('\n')
    expect(parseGrokCliOutput(out)).toEqual({ content: 'OK', tokensUsed: 17 })
  })

  it('surfaces a failed result', () => {
    expect(() => parseGrokCliOutput('{"type":"result","subtype":"error","is_error":true,"result":"Not logged in"}'))
      .toThrow(/Not logged in/)
  })

  it('resumes one session and keeps tools off', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const { args } = buildGrokCliCall('grok-cli/grok-4.7', [{ role: 'user', content: 'Hi' }], {
      resumeSessionId: id, cwd: '/tmp/aiw-session',
    })
    expect(args[args.indexOf('--resume') + 1]).toBe(id)
    expect(args).not.toContain('--session-id')
    expect(args).not.toContain('--always-approve')
    expect(args).toContain('--no-memory')
    expect(args).toContain('--no-plan')
    expect(args[args.indexOf('--disallowed-tools') + 1]).toContain('read_file')
    expect(args[args.indexOf('--cwd') + 1]).toBe('/tmp/aiw-session')
    expect(args.at(-1)).toBe('-p')
  })

  it('ignores a session id that is not a UUID', () => {
    const { args } = buildGrokCliCall('grok-cli/grok-4.7', [{ role: 'user', content: 'Hi' }], { resumeSessionId: 'not-a-uuid' })
    expect(args).not.toContain('--resume')
  })

  it('routes grok-cli separately from the xAI API', () => {
    expect(getProvider('grok-cli/grok-4.7').providerName).toBe('grok-cli')
    expect(getProvider('grok-4.7').providerName).toBe('xai')
  })
})
