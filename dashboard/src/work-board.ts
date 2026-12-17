// Durable tasks: one assignee, a thread, and a wake that runs only that agent.
import type { Workflow } from './api.js'

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

export interface WorkView {
  id: string
  title: string
  status: 'open' | 'assigned' | 'done'
  assignee?: string
  comments: Array<{ id: string; authorName: string; text: string }>
  files: Array<{ path: string }>
  runs: Array<{ runId: string; verdict: string }>
}

export function agentsForTrade(
  workflows: Array<{ id: string; pipeline: string[]; agents: Array<{ id: string; name: string; emoji: string }> }>,
  tradeId: string,
): Array<{ id: string; name: string; emoji: string }> {
  const trade = (tradeId && workflows.find((w) => w.id === tradeId))
    || workflows.find((w) => w.pipeline.length)
    || workflows[0]
  if (!trade) return []
  return trade.pipeline.map((id) => trade.agents.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a)
}

export function workBoardHtml(items: WorkView[], agents: Array<{ id: string; name: string; emoji: string }>, fallback?: string): string {
  const head = `<h3>Open work</h3><p class="wb-note">A task stays here after the run. One assignee. <b>Wake</b> runs only that agent and gives them this thread. Start the whole team above when a tester must send a UI fix back. Wake is a button or a comment you tick. It does not run on a clock.</p>`
  if (fallback) return `${head}<p class="wb-note">${esc(fallback)}</p>`
  if (!items.length) return `${head}<p class="wb-note">No open work yet. A team run saves one here.</p>`
  const options = agents.map((a) => `<option value="${esc(a.id)}">${esc(a.emoji)} ${esc(a.name)}</option>`).join('')
  const cards = items.slice(0, 12).map((it) => {
    const who = agents.find((a) => a.id === it.assignee)
    const comments = it.comments.slice(-6).map((c) => `<p><b>${esc(c.authorName)}</b> ${esc(c.text)}</p>`).join('') || '<p class="wb-note">No comments yet.</p>'
    const files = it.files.length ? `<p class="wk-meta">Files: ${it.files.slice(-6).map((f) => esc(f.path)).join(', ')}</p>` : ''
    const runs = it.runs.length ? `<p class="wk-meta">Runs: ${it.runs.slice(-4).map((r) => `${esc(r.runId)} ${esc(r.verdict)}`).join(' · ')}</p>` : ''
    return `<article class="wk-item" data-work="${esc(it.id)}">
      <h4>${esc(it.title)}</h4>
      <p class="wk-meta">${esc(it.status)}${who ? ` · ${esc(who.emoji)} ${esc(who.name)}` : ''}</p>
      <div class="wk-log">${comments}</div>
      ${files}${runs}
      <div class="wb-actions">
        <select class="wk-agent" aria-label="Assignee"><option value="">Assignee</option>${options}</select>
        <button type="button" class="wb-btn sm" data-assign>Assign</button>
        <button type="button" class="wb-btn sm primary" data-wake>Wake</button>
        <button type="button" class="wb-btn sm" data-release>Release</button>
      </div>
      <label class="wk-note-line">Comment<textarea class="wk-text" rows="2" placeholder="Write to the thread"></textarea></label>
      <div class="wb-actions"><label class="wk-wake"><input type="checkbox" class="wk-also"> Wake the assignee</label><button type="button" class="wb-btn sm" data-comment>Add comment</button></div>
    </article>`
  }).join('')
  return `${head}${cards}`
}

export class WorkBoard {
  private project = ''
  private trade = ''
  private host: HTMLElement | null = null
  private agents: Array<{ id: string; name: string; emoji: string }> = []

  mount(host: HTMLElement, project: string, trade = ''): void {
    if (this.host !== host) {
      this.host = host
      host.addEventListener('click', (e) => { void this.onClick(e) })
    }
    this.project = project
    this.trade = trade
    host.className = 'wk-wrap'
    void this.load()
  }

  async load(): Promise<void> {
    const host = this.host
    if (!host || !this.project) return
    try {
      const { api } = await import('./api.js')
      const [work, workflows] = await Promise.all([
        api<{ items: WorkView[] }>(`/api/projects/${encodeURIComponent(this.project)}/work`),
        api<Workflow[]>(`/api/projects/${encodeURIComponent(this.project)}/workflows`).catch(() => [] as Workflow[]),
      ])
      this.agents = agentsForTrade(workflows, this.trade)
      host.innerHTML = workBoardHtml(work.items, this.agents)
    } catch {
      host.innerHTML = workBoardHtml([], [], 'Open work is in this build. Restart the workbench after the current run finishes to use it.')
    }
  }

  private async onClick(e: Event): Promise<void> {
    const t = e.target as HTMLElement
    const card = t.closest<HTMLElement>('[data-work]')
    if (!card || !this.project) return
    const id = card.dataset.work!
    const agent = card.querySelector<HTMLSelectElement>('.wk-agent')?.value || ''
    const base = `/api/projects/${encodeURIComponent(this.project)}/work/${encodeURIComponent(id)}`
    try {
      const { api } = await import('./api.js')
      if (t.closest('[data-assign]')) {
        if (!agent) return
        await api(`${base}/assign`, { agentId: agent })
      } else if (t.closest('[data-release]')) {
        await api(`${base}/release`, {})
      } else if (t.closest('[data-wake]')) {
        const name = this.agents.find((a) => a.id === agent)?.name || 'the assignee'
        if (!confirm(`Wake ${name}? Only that agent runs. The rest of the team stays idle.`)) return
        await api(`${base}/wake`, { agentId: agent || undefined, trade: this.trade || undefined })
      } else if (t.closest('[data-comment]')) {
        const text = card.querySelector<HTMLTextAreaElement>('.wk-text')?.value.trim() || ''
        if (!text) return
        const wake = !!card.querySelector<HTMLInputElement>('.wk-also')?.checked
        if (wake && !confirm('Wake the assignee with this comment? Only that agent runs.')) return
        await api(`${base}/comment`, { text, wake, agentId: agent || undefined, trade: this.trade || undefined })
      } else return
      await this.load()
    } catch (err) { alert((err as Error).message) }
  }
}
