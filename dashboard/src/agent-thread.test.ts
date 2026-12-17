import { describe, it, expect } from 'vitest'
import type { PipelineState } from '../../packages/shared/src/types.js'
import { threadHtml } from './agent-thread.js'

function pipeline(partial: Partial<PipelineState>): PipelineState {
  return {
    id: 'run', preset: 'custom', task: 't', status: 'running', startedAt: 1,
    agents: {
      writer: { agentId: 'writer', status: 'done', tokensUsed: 0, logs: [], name: 'Writer', color: '#0088ff' },
      editor: { agentId: 'editor', status: 'idle', tokensUsed: 0, logs: [], name: 'Editor', color: '#ff6600' },
    },
    pendingQuestions: [],
    ...partial,
  }
}

describe('threadHtml', () => {
  it('shows each reply in order, hides file bodies, and marks who is writing', () => {
    const html = threadHtml(pipeline({
      chat: [
        { agentId: 'writer', name: 'Writer', text: 'Here is the opening.\nDelivered `posts/a.md`.', revision: 0, at: Date.UTC(2026, 11, 16, 2, 5, 6) },
        { agentId: 'editor', name: 'Editor', text: 'The rent figure is missing.\nVERDICT: REJECT', revision: 1, at: Date.UTC(2026, 11, 16, 2, 6, 7) },
      ],
      agents: {
        writer: { agentId: 'writer', status: 'done', tokensUsed: 0, logs: [], name: 'Writer', color: '#0088ff' },
        editor: { agentId: 'editor', status: 'running', tokensUsed: 0, logs: [], name: 'Editor', color: '#ff6600' },
      },
    }), 'writer')
    expect(html.indexOf('Here is the opening.')).toBeLessThan(html.indexOf('VERDICT: REJECT'))
    expect(html).toContain('revision 1')
    expect(html).toContain('data-agent="writer"')
    expect(html).toContain('chat-msg selected')
    expect(html).toContain('Editor is writing…')
    expect(html).toContain('class="chat-av"')
    expect(html).not.toContain('<script>')
  })

  it('shows the owner as a person and who the message is for', () => {
    const html = threadHtml(pipeline({
      chat: [{ agentId: 'owner', name: 'You', text: 'Look in modules/auth', to: 'writer', revision: 0, at: 1 }],
    }))
    expect(html).toContain('chat-msg mine')
    expect(html).toContain('to Writer')
    expect(html).toContain('Look in modules/auth')
    expect(html).toContain('title="You"')
  })

  it('escapes a reply and shows the empty line when nobody has spoken', () => {
    const html = threadHtml(pipeline({
      chat: [{ agentId: 'writer', name: 'Writer', text: '<script>alert(1)</script>', revision: 0, at: 1 }],
    }))
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
    expect(threadHtml(pipeline({ chat: [], status: 'running', agents: {
      writer: { agentId: 'writer', status: 'idle', tokensUsed: 0, logs: [], name: 'Writer' },
    } }))).toContain('The team talks here.')
  })
})
