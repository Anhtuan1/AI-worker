import { describe, expect, it } from 'vitest'
import { describeChange } from './audit.js'

describe('audit labels', () => {
  it('records that a key was saved and leaves the key out', () => {
    const d = describeChange('/api/settings/secret', { provider: 'xai', value: 'super-secret-key' })
    expect(d).toEqual({ action: 'Saved an AI key', detail: 'xai' })
    expect(JSON.stringify(d)).not.toContain('super-secret')
  })

  it('records an integration connect and leaves the token out', () => {
    const d = describeChange('/api/integrations/connect', { id: 'github', values: { GITHUB_TOKEN: 'gho_secret' } })
    expect(d).toEqual({ action: 'Connected an integration', detail: 'github' })
    expect(JSON.stringify(d)).not.toContain('gho_secret')
  })

  it('records a CLI sign-in without extra body fields', () => {
    expect(describeChange('/api/settings/login', { provider: 'grok-cli' })).toEqual({
      action: 'Started AI sign-in', detail: 'grok-cli',
    })
  })
})
