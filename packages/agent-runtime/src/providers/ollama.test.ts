import { afterEach, describe, expect, it, vi } from 'vitest'
import { ollamaProvider, ollamaReachable } from './ollama.js'

describe('ollama', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('is not reachable when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    expect(await ollamaReachable({ OLLAMA_BASE_URL: 'http://127.0.0.1:9' }, 50)).toBe(false)
  })

  it('says Ollama is not running instead of fetch failed', async () => {
    const prev = process.env.OLLAMA_BASE_URL
    delete process.env.OLLAMA_BASE_URL
    const cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed', { cause }) }))
    try {
      await expect(ollamaProvider.complete('ollama/llama3', [{ role: 'user', content: 'OK' }]))
        .rejects.toThrow(/Ollama is not running at http:\/\/localhost:11434/)
    } finally {
      if (prev === undefined) delete process.env.OLLAMA_BASE_URL
      else process.env.OLLAMA_BASE_URL = prev
    }
  })
})
