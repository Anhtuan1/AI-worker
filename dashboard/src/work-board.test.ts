import { describe, expect, it } from 'vitest'
import { agentsForTrade, workBoardHtml, type WorkView } from './work-board.js'

const item: WorkView = {
  id: 'w1',
  title: 'Keep the button',
  status: 'assigned',
  assignee: 'coder',
  comments: [{ id: 'c1', authorName: 'Coder', text: 'nearest folder is app/src' }],
  files: [{ path: 'notes/a.md' }],
  runs: [{ runId: '202612170101-team-aaaa', verdict: 'rejected' }],
}

describe('work board', () => {
  it('shows the thread and does not treat Wake as a form submit', () => {
    const html = workBoardHtml([item], [{ id: 'coder', name: 'Coder', emoji: '💻' }])
    expect(html).toContain('Keep the button')
    expect(html).toContain('nearest folder is app/src')
    expect(html).toContain('notes/a.md')
    expect(html).toContain('type="button"')
    expect(html).toContain('data-wake')
    expect(html).toContain('Wake the assignee')
    expect(html).not.toContain('checked')
    expect(html).not.toContain('<script>')
  })

  it('uses the workflow the owner selected, not the first pack', () => {
    const workflows = [
      { id: 'software', pipeline: ['coder'], agents: [{ id: 'coder', name: 'Coder', emoji: '⚡' }] },
      { id: 'team', pipeline: ['tester'], agents: [{ id: 'tester', name: 'Tester', emoji: '🧪' }] },
    ]
    expect(agentsForTrade(workflows, 'team').map((a) => a.id)).toEqual(['tester'])
    expect(agentsForTrade(workflows, '').map((a) => a.id)).toEqual(['coder'])
  })

  it('explains a missing API without hiding the heading', () => {
    const html = workBoardHtml([], [], 'Restart the workbench after the current run finishes to use it.')
    expect(html).toContain('Open work')
    expect(html).toContain('Restart the workbench')
  })
})
