// Backlog → "Ask the PO": talk to the project's PO (reads the code read-only), and turn an answer into a backlog idea.
import { api, esc, type ChatMessage, type ControlProject } from './api.js'
import { markdown as renderMarkdown } from './markdown.js'

const enc = encodeURIComponent

export class PoChat {
  private chat: ChatMessage[] = []
  private sending = false
  private open = false

  constructor(private el: HTMLElement, private p: ControlProject, private onIdea: () => void) {
    el.addEventListener('click', (e) => void this.click(e.target as HTMLElement))
    el.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter' && (e as KeyboardEvent).ctrlKey) { e.preventDefault(); void this.send() } })
    this.render()
  }

  private get url() { return `/api/projects/${enc(this.p.name)}/chat/po/po` }

  private render(): void {
    if (!this.open) {
      this.el.innerHTML = `<div class="wb-actions"><button class="wb-btn sm" data-po-open>💬 Ask the PO</button>
        <span class="wb-note">Ask the PO about the product: what to do next, why a proposal matters, effort estimates… The PO reads the code to answer.</span></div>`
      return
    }
    this.el.innerHTML = `<section class="pj-card chat">
      <div class="bl-head"><h3>💬 Ask the PO</h3>
        <button class="wb-btn sm" data-po-idea title="Put the last question and the PO's answer into the backlog">＋ Make it an idea</button>
        <button class="wb-btn sm" data-po-clear>Clear conversation</button><button class="wb-btn sm" data-po-close>Close</button></div>
      <div class="ch-log">${this.chat.map((m) => `<div class="ch-msg ${m.role}">
        ${m.role === 'assistant' ? `<div class="md">${renderMarkdown(m.content)}</div>` : `<div class="ch-text">${esc(m.content)}</div>`}
        ${m.commands?.length ? `<details class="wb-note"><summary>The PO read ${m.commands.length} places in the project</summary>${m.commands.map((c) => `<div><code>${esc(c.cmd.replace(/^node \S+peek\.mjs /, ''))}</code>${c.refused ? ' (blocked)' : ''}</div>`).join('')}</details>` : ''}
      </div>`).join('') || '<div class="wb-note">VD: "Of the open proposals, which should come first to win more customers?" or "What is the home page missing on mobile?"</div>'}
      ${this.sending ? '<div class="ch-msg assistant"><span class="dot run"></span>The PO is reading the project and answering… (1–3 minutes)</div>' : ''}</div>
      <div class="ch-input"><textarea id="po-text" rows="3" placeholder="Ask the PO… (Ctrl+Enter to send)" ${this.sending ? 'disabled' : ''}></textarea>
        <button class="wb-btn primary" data-po-send ${this.sending ? 'disabled' : ''}>Send</button></div>
    </section>`
    const log = this.el.querySelector('.ch-log')
    if (log) log.scrollTop = log.scrollHeight
  }

  private async click(t: HTMLElement): Promise<void> {
    try {
      if (t.closest('[data-po-open]')) { this.open = true; this.chat = await api<ChatMessage[]>(this.url); this.render(); this.el.querySelector<HTMLTextAreaElement>('#po-text')?.focus(); return }
      if (t.closest('[data-po-close]')) { this.open = false; this.render(); return }
      if (t.closest('[data-po-send]')) { await this.send(); return }
      if (t.closest('[data-po-clear]')) { if (!confirm('Clear the conversation with the PO?')) return; this.chat = await api<ChatMessage[]>(`${this.url}/clear`, {}); this.render(); return }
      if (t.closest('[data-po-idea]')) {
        const q = [...this.chat].reverse().find((m) => m.role === 'user')?.content
        const a = [...this.chat].reverse().find((m) => m.role === 'assistant')?.content
        if (!q) { alert('No questions yet'); return }
        const title = prompt('Idea title for the backlog:', q.split('\n')[0].slice(0, 100))
        if (!title) return
        await api(`/api/projects/${enc(this.p.name)}/backlog`, { title, task: `${q}${a ? `\n\n---\nPO answer:\n${a.slice(0, 4000)}` : ''}` })
        this.onIdea()
      }
    } catch (e) { alert((e as Error).message) }
  }

  private async send(): Promise<void> {
    const text = this.el.querySelector<HTMLTextAreaElement>('#po-text')?.value.trim()
    if (!text || this.sending) return
    this.sending = true
    this.chat = [...this.chat, { role: 'user', content: text, at: Date.now() }]
    this.render()
    try { this.chat = await api<ChatMessage[]>(this.url, { text }) }
    catch (e) { this.chat = [...this.chat, { role: 'assistant', content: `⚠ ${(e as Error).message}`, at: Date.now() }] }
    this.sending = false
    this.render()
    this.el.querySelector<HTMLTextAreaElement>('#po-text')?.focus()
  }
}
