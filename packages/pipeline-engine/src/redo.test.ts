import { describe, expect, it } from 'vitest'
import { followUpTask, mergeNotes, rejectionNotes } from './redo.js'

describe('follow-up after a rejection', () => {
  it('keeps the request and the latest feedback, and asks for another pass', () => {
    const notes = rejectionNotes({
      analyst: 'The screen is the preferences page.\nVERDICT: APPROVE',
      'tester#1': '- The button vanishes on the first paint.\nVERDICT: REJECT',
      'tester#2': '- The button is still missing after refresh.\nVERDICT: REJECT',
    })
    expect(notes).toEqual(['The button is still missing after refresh.'])
    const task = followUpTask('Keep the preferences button on the page.', notes, { round: 2, rounds: 4 })
    expect(task.startsWith('Round 2 of 4.')).toBe(true)
    expect(task).toContain('The reviewer rejected the previous attempt.')
    expect(task).toContain('Analyze the request and the feedback, then do the work again.')
    expect(task).toContain('# Request\nKeep the preferences button on the page.')
    expect(task).toContain('- The button is still missing after refresh.')
    expect(task).not.toContain('first paint')
  })

  it('still asks for another pass when the review named nothing', () => {
    expect(rejectionNotes({ tester: 'VERDICT: REJECT' })).toEqual([])
    expect(followUpTask('Keep the button.', [])).toContain('named no specific point')
  })

  it('adds the new reason without dropping an earlier one', () => {
    const first = followUpTask('Keep the preferences button on the page.', ['The button is still missing after refresh.'], { round: 2, rounds: 4 })
    const second = followUpTask(first, ['The saved color does not match the choice.'], { round: 3, rounds: 4 })
    expect(second).toContain('Round 3 of 4.')
    expect(second).toContain('- The button is still missing after refresh.')
    expect(second).toContain('- The saved color does not match the choice.')
    expect(second.match(/# Request/g)).toHaveLength(1)
    expect(mergeNotes(['The button is still missing after refresh.'], ['The button is still missing after refresh.', 'The label is clipped.'])).toEqual([
      'The button is still missing after refresh.',
      'The label is clipped.',
    ])
  })

  it('keeps going after an acceptance when the owner asked for continuous work', () => {
    const task = followUpTask('Keep optimizing the preferences screen.', ['The button is still missing after refresh.'], { round: 3, continuous: true, approved: true })
    expect(task).toContain('Add one more improvement or a new idea.')
    expect(task).toContain('until the owner stops it')
    expect(task).toContain('- The button is still missing after refresh.')
    expect(task).toContain('# Request\nKeep optimizing the preferences screen.')
  })
})
