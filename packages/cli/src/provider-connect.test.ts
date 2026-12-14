import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { saveEnvSecret, startProviderLogin } from './provider-connect.js'

describe('provider sign-in', () => {
  const prev = process.env.OPENAI_API_KEY
  afterEach(() => {
    if (prev === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prev
  })

  it('writes one env line and does not echo the key in an error', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'aiw-env-')), '.env')
    saveEnvSecret('OPENAI_API_KEY', 'sk-test-value', file)
    expect(readFileSync(file, 'utf8')).toBe('OPENAI_API_KEY=sk-test-value\n')
    expect(process.env.OPENAI_API_KEY).toBe('sk-test-value')
    saveEnvSecret('OPENAI_API_KEY', 'sk-next', file)
    expect(readFileSync(file, 'utf8')).toBe('OPENAI_API_KEY=sk-next\n')
    expect(() => saveEnvSecret('OPENAI_API_KEY', 'line\nINJECTED=1', file)).toThrow(/new line/)
    expect(readFileSync(file, 'utf8')).toBe('OPENAI_API_KEY=sk-next\n')
    expect(() => saveEnvSecret('PATH', 'x', file)).toThrow(/does not use a key/)
  })

  it('refuses to open a sign-in window for an API-key provider', async () => {
    await expect(startProviderLogin('xai')).rejects.toThrow(/Save key/)
  })
})
