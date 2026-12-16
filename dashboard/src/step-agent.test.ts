import { describe, expect, it } from 'vitest'
import { stepAgent } from './step-agent.js'

describe('step agent id', () => {
  it('reads the agent from a step file, including a revision', () => {
    expect(stepAgent('03-next-js-react-native-developer.md')).toBe('next-js-react-native-developer')
    expect(stepAgent('11-next-js-react-native-developer-rev1.md')).toBe('next-js-react-native-developer')
    expect(stepAgent('14-tester-rev2.md')).toBe('tester')
    expect(stepAgent('SUMMARY.md')).toBeNull()
  })
})
