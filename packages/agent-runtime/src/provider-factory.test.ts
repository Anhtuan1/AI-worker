import { describe, it, expect } from 'vitest'
import { getProvider } from './provider-factory.js'

describe('getProvider', () => {
  it('returns anthropic provider for claude models', () => {
    const p = getProvider('claude-sonnet-4-6')
    expect(p.providerName).toBe('anthropic')
  })

  it('returns openai provider for gpt models', () => {
    const p = getProvider('gpt-4o')
    expect(p.providerName).toBe('openai')
  })

  it('returns google provider for gemini models', () => {
    const p = getProvider('gemini-2.0-flash')
    expect(p.providerName).toBe('google')
  })

  it('returns ollama provider for ollama/ prefixed models', () => {
    const p = getProvider('ollama/llama3')
    expect(p.providerName).toBe('ollama')
  })

  it('returns xai provider for grok models', () => {
    expect(getProvider('grok-4.7').providerName).toBe('xai')
  })

  it('throws for unknown model', () => {
    expect(() => getProvider('unknown-model-xyz')).toThrow()
  })
})
