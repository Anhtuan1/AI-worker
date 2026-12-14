import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectIntegration } from './integration-connect.js'

describe('integration connect', () => {
  const prev = process.env.GITHUB_TOKEN
  afterEach(() => {
    if (prev === undefined) delete process.env.GITHUB_TOKEN
    else process.env.GITHUB_TOKEN = prev
  })

  it('checks GitHub before saving the CLI token, and does not put the token in the message', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'aiw-ig-')), '.env')
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ login: 'josh' }), { status: 200 }))
    const r = await connectIntegration(
      { id: 'github', useCli: true },
      { fetch: fetchFn as unknown as typeof fetch, ghToken: async () => 'gho_secret_token', file },
    )
    expect(r.message).toBe('GitHub connected as josh.')
    expect(r.message).not.toContain('gho_secret')
    expect(readFileSync(file, 'utf8')).toBe('GITHUB_TOKEN=gho_secret_token\n')
    expect(fetchFn).toHaveBeenCalledOnce()
    const init = fetchFn.mock.calls[0][1] as RequestInit
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gho_secret_token')
  })

  it('does not save a token the service rejects', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'aiw-ig-')), '.env')
    writeFileSync(file, '')
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 }))
    await expect(connectIntegration(
      { id: 'github', values: { GITHUB_TOKEN: 'gho_nope' } },
      { fetch: fetchFn as unknown as typeof fetch, file },
    )).rejects.toThrow(/refused the token/)
    expect(readFileSync(file, 'utf8')).toBe('')
    expect(process.env.GITHUB_TOKEN).toBe(prev)
  })

  it('rejects a sample value and an unknown field', async () => {
    await expect(connectIntegration({ id: 'slack', values: { SLACK_BOT_TOKEN: 'your_token_here' } }))
      .rejects.toThrow(/sample/)
    await expect(connectIntegration({ id: 'slack', values: { PATH: '/tmp' } }))
      .rejects.toThrow(/cannot be saved/)
    await expect(connectIntegration({ id: 'nope' })).rejects.toThrow(/Unknown integration/)
  })
})
