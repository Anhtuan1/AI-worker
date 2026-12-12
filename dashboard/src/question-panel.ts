// dashboard/src/question-panel.ts
import type { DashboardState } from './state.js'
import type { WsClient } from './ws-client.js'

export class QuestionPanel {
  private el: HTMLElement
  private ws: WsClient
  private shown: string | null = null

  constructor(el: HTMLElement, state: DashboardState, ws: WsClient) {
    this.el = el
    this.ws = ws
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  show(): void  { this.el.classList.remove('hidden') }
  hide(): void  { this.el.classList.add('hidden') }
  toggle(): void {
    this.el.classList.contains('hidden') ? this.show() : this.hide()
  }

  private render(state: DashboardState): void {
    const questions = state.pendingQuestions
    // Re-render only when the list changes: other updates must not wipe a half-typed answer
    const key = questions.map((q) => q.id).join()
    if (key === this.shown) return
    this.shown = key
    if (questions.length === 0) {
      this.hide()
      return
    }

    this.el.innerHTML = `
      <div class="qp-header">
        <span class="qp-title">⚡ Questions (${questions.length})</span>
        <span class="qp-close" id="qp-close">✕</span>
      </div>
      <div class="qp-body">
        ${questions.map((q) => `
          <div class="qp-item">
            <div class="qp-agent">[${q.agentId.toUpperCase()}] asks:</div>
            <div class="qp-question">${escapeHtml(q.question)}</div>
            ${q.context ? `<div class="qp-context">Context: ${escapeHtml(q.context)}</div>` : ''}
            <span class="qp-priority ${q.priority}">${q.priority} priority</span>
            <div class="qp-answer-row">
              <input class="qp-input" placeholder="Your answer..." data-qid="${q.id}" />
              <button class="qp-submit" data-qid="${q.id}">Send</button>
            </div>
          </div>
        `).join('')}
      </div>
    `

    this.el.querySelector('#qp-close')?.addEventListener('click', () => this.hide())

    this.el.querySelectorAll('.qp-submit').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-qid')!
        const input = this.el.querySelector(`.qp-input[data-qid="${id}"]`) as HTMLInputElement
        const answer = input?.value.trim()
        if (!answer) return
        this.ws.answer(id, answer)
        state.removeQuestion(id)
      })
    })

    this.el.querySelectorAll('.qp-input').forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if ((e as KeyboardEvent).key === 'Enter') {
          const id = (input as HTMLElement).getAttribute('data-qid')!
          const val = (input as HTMLInputElement).value.trim()
          if (!val) return
          this.ws.answer(id, val)
          state.removeQuestion(id)
        }
      })
    })
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
