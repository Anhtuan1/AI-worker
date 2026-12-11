import { describe, it, expect } from 'vitest'
import { resolveClaudeRoute } from './proxy-config.js'

describe('resolveClaudeRoute', () => {
  it('uses the direct Anthropic API when no proxy is set', () => {
    expect(resolveClaudeRoute({ ANTHROPIC_API_KEY: 'sk-ant-x' })).toEqual({
      kind: 'anthropic', baseURL: undefined, apiKey: 'sk-ant-x', authToken: undefined,
    })
  })

  it('ignores .env.example placeholders', () => {
    const r = resolveClaudeRoute({ ANTHROPIC_API_KEY: 'your_key_here', AI_PROXY_BASE_URL: 'your_proxy_url' })
    expect(r).toMatchObject({ kind: 'anthropic', apiKey: undefined, baseURL: undefined })
  })

  it('routes through an Anthropic-format proxy, stripping a trailing /v1', () => {
    expect(resolveClaudeRoute({ AI_PROXY_BASE_URL: 'http://localhost:8317/v1/', AI_PROXY_API_KEY: 'k' })).toEqual({
      kind: 'anthropic', baseURL: 'http://localhost:8317', apiKey: 'k',
    })
  })

  it('routes through an OpenAI-compatible proxy and adds /v1', () => {
    expect(resolveClaudeRoute({ AI_PROXY_BASE_URL: 'http://localhost:8317', AI_PROXY_FORMAT: 'openai', AI_PROXY_API_KEY: 'k' })).toEqual({
      kind: 'openai', baseURL: 'http://localhost:8317/v1', apiKey: 'k',
    })
  })

  it('keeps an explicit version path for OpenAI-compatible proxies', () => {
    expect(resolveClaudeRoute({ AI_PROXY_BASE_URL: 'https://p.example.com/api/v1', AI_PROXY_FORMAT: 'OpenAI' })).toEqual({
      kind: 'openai', baseURL: 'https://p.example.com/api/v1', apiKey: 'not-needed',
    })
  })
})
