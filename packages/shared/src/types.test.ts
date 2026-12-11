import { describe, it, expect } from 'vitest'
import { PRESETS, DEFAULT_MODELS } from './constants.js'

describe('constants', () => {
  it('dev preset includes pm, planner, coder, reviewer', () => {
    expect(PRESETS.dev).toEqual(
      expect.arrayContaining(['pm', 'planner', 'coder', 'reviewer'])
    )
  })

  it('DEFAULT_MODELS has entry for each provider', () => {
    expect(DEFAULT_MODELS.anthropic).toBeDefined()
    expect(DEFAULT_MODELS.openai).toBeDefined()
    expect(DEFAULT_MODELS.google).toBeDefined()
    expect(DEFAULT_MODELS.ollama).toBeDefined()
  })
})
