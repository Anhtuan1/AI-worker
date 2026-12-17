import type { DashboardState } from './state.js'
import type { AgentChatLine, AgentId, AgentStateEntry, PipelineState } from '../../packages/shared/src/types.js'
import { colorOf, emojiOf, nameOf } from './agent-style.js'

/** Zoom-style conversation on the Live tab. Each agent is a person. The owner can write into it. */
export class AgentThread {
  private stick = true
  private log: HTMLElement
  private box: HTMLTextAreaElement
  private sendBtn: HTMLButtonElement
  private to: HTMLSelectElement
  private peopleKey = '\u0000'

  constructor(private el: HTMLElement, private state: DashboardState, private onSay: (text: string, to?: string) => void) {
    this.el.innerHTML = `<div class="chat-head"><span>Conversation</span><span class="chat-people"></span></div>
      <div class="chat-log"></div>
      <form class="chat-compose">
        <select aria-label="Who this message is for"></select>
        <textarea rows="2" maxlength="2000" placeholder="Message the team. The next agent reads it."></textarea>
        <button type="submit">Send</button>
      </form>`
    this.log = this.el.querySelector('.chat-log')!
    this.box = this.el.querySelector('textarea')!
    this.sendBtn = this.el.querySelector('button')!
    this.to = this.el.querySelector('select')!
    this.log.addEventListener('scroll', () => {
      this.stick = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 48
    })
    this.el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.chat-compose')) return
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-agent]')?.dataset.agent
      if (!id || id === 'owner' || !this.state.pipeline?.agents[id]) return
      this.to.value = id
      this.state.update({ selectedAgent: id as AgentId })
    })
    this.el.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault()
      this.send()
    })
    this.box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        this.send()
      }
    })
    this.render()
    state.subscribe(() => this.render())
  }

  private send(): void {
    const text = this.box.value.trim()
    if (!text || this.box.disabled) return
    this.onSay(text, this.to.value || undefined)
    this.box.value = ''
  }

  private render(): void {
    const pipeline = this.state.pipeline
    this.renderPeople(pipeline)
    this.log.innerHTML = threadHtml(pipeline, this.state.selectedAgent)
    const live = !!pipeline && (pipeline.status === 'running' || pipeline.status === 'paused')
    this.box.disabled = !live
    this.sendBtn.disabled = !live
    this.to.disabled = !live
    this.box.placeholder = live
      ? 'Message the team. The next agent reads it.'
      : 'Start a task to talk to the team.'
    if (this.stick) this.log.scrollTop = this.log.scrollHeight
  }

  private renderPeople(pipeline: PipelineState | null): void {
    const agents = Object.values(pipeline?.agents ?? {})
    const key = agents.map((a) => a.agentId).join('|')
    const host = this.el.querySelector('.chat-people')!
    host.innerHTML = agents.map((a) => avatar(a.agentId, a, pipeline)).join('')
    if (key === this.peopleKey) return
    const keep = this.to.value
    this.peopleKey = key
    const options = ['<option value="">Everyone</option>']
    for (const a of agents) options.push(`<option value="${escapeHtml(a.agentId)}">${escapeHtml(nameOf(a.agentId, a))}</option>`)
    this.to.innerHTML = options.join('')
    if ([...this.to.options].some((o) => o.value === keep)) this.to.value = keep
  }
}

/** The same bubbles as Live, for a finished run that only has the saved lines. */
export function conversationHtml(chat: AgentChatLine[] | undefined): string {
  const lines = chat ?? []
  if (!lines.length) return '<div class="chat-empty">No conversation was saved for this run.</div>'
  const agents = {} as PipelineState['agents']
  for (const line of lines) {
    if (agents[line.agentId]) continue
    agents[line.agentId] = {
      agentId: line.agentId, status: 'done', tokensUsed: 0, logs: [], name: line.name,
      ...(line.emoji ? { emoji: line.emoji } : {}),
    }
  }
  return threadHtml({
    id: 'result', preset: 'custom', task: '', status: 'done', startedAt: lines[0]?.at ?? 0,
    agents, chat: lines, pendingQuestions: [],
  })
}

export function threadHtml(pipeline: PipelineState | null, selected: string | null = null): string {
  const lines = pipeline?.chat ?? []
  const running = pipeline ? Object.values(pipeline.agents).find((a) => a.status === 'running') : undefined
  if (!lines.length && !running) {
    return '<div class="chat-empty">The team talks here. Write a request below.</div>'
  }
  const msgs = lines.map((line) => bubble(pipeline, line, selected)).join('')
  const typing = running
    ? `<div class="chat-typing">${avatar(running.agentId, running, pipeline)}<span>${escapeHtml(nameOf(running.agentId, running))} is writing…</span></div>`
    : ''
  return msgs + typing
}

function bubble(pipeline: PipelineState | null, line: AgentChatLine, selected: string | null): string {
  const mine = line.agentId === 'owner'
  const agent = pipeline?.agents[line.agentId]
  const name = mine ? 'You' : (line.name || nameOf(line.agentId, agent))
  const rev = !mine && line.revision > 0 ? `<i>revision ${line.revision}</i>` : ''
  const toName = line.to ? nameOf(line.to, pipeline?.agents[line.to]) : ''
  const to = toName ? `<i>to ${escapeHtml(toName)}</i>` : ''
  const on = !mine && selected === line.agentId ? ' selected' : ''
  return `<article class="chat-msg${mine ? ' mine' : ''}${on}" data-agent="${escapeHtml(line.agentId)}">
    ${avatar(line.agentId, agent, pipeline, line.emoji)}
    <div class="chat-body">
      <header><b>${escapeHtml(name)}</b>${to}${rev}<time>${clock(line.at)}</time></header>
      <div class="bubble">${escapeHtml(line.text)}</div>
    </div>
  </article>`
}

function avatar(id: string, agent: AgentStateEntry | undefined, pipeline: PipelineState | null, emoji?: string): string {
  const known = agent ?? pipeline?.agents[id]
  const color = id === 'owner' ? '#0e72c7' : colorOf(id, known)
  const face = id === 'owner' ? '🙂' : (emoji || emojiOf(id, known))
  const label = id === 'owner' ? 'You' : nameOf(id, known)
  return `<span class="chat-av" style="background:${color}" title="${escapeHtml(label)}">${escapeHtml(face)}</span>`
}

function clock(at: number): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}
