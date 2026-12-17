// "Results" tab: run list → verdict, checks, agent reports, delivered files (diff, preview, apply).
import { api, apiBase, esc, runBadge, type RunDetail, type RunInfo } from './api.js'
import { markdown, diffLines } from './markdown.js'
import { conversationHtml } from './agent-thread.js'
import { openCompare } from './diff.js'
import { host } from './ext.js'
import { stepAgent } from './step-agent.js'
import { isImagePath, resultShots } from './result-shots.js'

const FILE_STATE = { new: 'new', changed: 'changed', same: 'in project', locked: 'stays in run' }
const fileName = (path: string) => { const i = path.lastIndexOf('/'); return i < 0 ? path : path.slice(i + 1) }
const fileDir = (path: string) => { const i = path.lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i) }
function grouped(files: RunDetail['files']): Array<{ dir: string; files: RunDetail['files'] }> {
  const map = new Map<string, RunDetail['files']>()
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const dir = fileDir(f.path)
    const list = map.get(dir) ?? []
    list.push(f)
    map.set(dir, list)
  }
  return [...map.keys()].sort((a, b) => a.localeCompare(b)).map((dir) => ({ dir, files: map.get(dir)! }))
}
function lineStat(f: RunDetail['files'][number]): string {
  if (f.added == null && f.removed == null) return ''
  const a = f.added ?? 0, d = f.removed ?? 0
  if (!a && !d) return ''
  return `<span class="rs-stat">${a ? `<span class="add">+${a}</span>` : ''}${d ? `<span class="del">−${d}</span>` : ''}</span>`
}
/** Files the Apply button copies: not what is already there, nor the agents' reports and tests. */
const applicable = (f: RunDetail['files'][number]) =>
  (f.state === 'new' || f.state === 'changed') && !/^[^/]+\.md$/i.test(f.path) && !f.path.startsWith('tests/')

type Mode = 'diff' | 'code' | 'preview'

export class Results {
  runs: RunInfo[] = []
  private run: RunDetail | null = null
  private view = 'summary' // 'summary' | 'steps/…' | 'deliverables/…'
  private mode: Mode = 'diff'
  private viewing: { path: string; content: string; current: string | null; truncated: boolean } | null = null
  private token = 0
  /** Project workspace: only this project's runs */
  private only: string | null = null

  setProject(name: string | null): void {
    if (this.only === name) return
    this.only = name
    if (this.run && name && this.run.project !== name) { this.run = null; this.el.classList.remove('has-run'); this.el.querySelector('#rs-detail')!.innerHTML = '<div class="wb-empty">Pick a run on the left.</div>' }
    this.renderList()
  }

  private get shown(): RunInfo[] { return this.only ? this.runs.filter((r) => r.project === this.only) : this.runs }

  constructor(private el: HTMLElement, private onRuns: (runs: RunInfo[]) => void, private canDeploy: (project: string) => string | null = () => null,
    private followUp: (r: RunDetail) => void = () => {}) {
    el.innerHTML = `<div class="rs-list" id="rs-list"></div><div class="rs-detail" id="rs-detail"><div class="wb-empty">Pick a run on the left.</div></div>`
    el.addEventListener('click', (e) => this.click(e.target as HTMLElement))
  }

  async refresh(): Promise<void> {
    const before = JSON.stringify(this.runs)
    try { this.runs = await api<RunInfo[]>('/api/runs') } catch { return }
    if (JSON.stringify(this.runs) !== before) { this.onRuns(this.runs); this.renderList() }
    if (!this.run) { if (!before.includes('{')) this.renderList(); return }
    const now = this.runs.find((r) => r.id === this.run!.id && r.project === this.run!.project)
    // A live run gains steps and files; a finished one only needs reloading once
    if (now && (now.status === 'running' || now.status !== this.run.status)) await this.open(now.project, now.id, true)
  }

  async openLatest(): Promise<void> {
    await this.refresh()
    if (this.shown[0]) await this.open(this.shown[0].project, this.shown[0].id)
  }

  async open(project: string, id: string, keepView = false): Promise<void> {
    const t = ++this.token
    const run = await api<RunDetail>(`/api/runs/${encodeURIComponent(project)}/${encodeURIComponent(id)}`)
    if (t !== this.token) return
    const old = this.run
    const changed = !old || old.id !== run.id || old.status !== run.status || old.steps.length !== run.steps.length || old.files.length !== run.files.length
    this.run = run
    if (!keepView) this.view = 'summary'
    if (!keepView || changed) { this.renderList(); this.renderDetail(); await this.renderView() }
  }

  private renderList(): void {
    this.el.querySelector('#rs-list')!.innerHTML = this.shown.map((r) => {
      const b = runBadge(r)
      return `<button class="rs-run ${this.run?.id === r.id ? 'active' : ''}" data-project="${esc(r.project)}" data-run="${esc(r.id)}">
        <span class="wb-badge ${b.cls}">${b.text}</span>
        <span class="rs-task">${esc((r.task || r.trade).slice(0, 110))}</span>
        <span class="rs-meta">${esc(r.project)} · ${new Date(r.startedAt).toLocaleString('en-GB')}</span></button>`
    }).join('') || '<div class="wb-empty">No runs yet.</div>'
  }

  private renderDetail(): void {
    const r = this.run!
    const b = runBadge(r)
    const open = r.files.filter(applicable)
    const mins = r.finishedAt ? ` · ${Math.max(1, Math.round((r.finishedAt - r.startedAt) / 60000))} min` : ''
    const nav = (key: string, label: string, tag = '') =>
      `<button class="rs-nav ${key === this.view ? 'active' : ''}" data-view="${esc(key)}"><span>${label}</span>${tag}</button>`
    this.el.classList.add('has-run')
    this.el.querySelector('#rs-detail')!.innerHTML = `
      <button class="rs-back" data-rs-back>← All runs</button>
      <div class="rs-head">
        <span class="wb-badge ${b.cls}">${b.text}</span>
        <span class="rs-meta">${esc(r.project)} · ${esc(r.trade)}${mins}</span>
        <div class="rs-checks">${r.checks.map((c) => `<span class="wb-badge ${c.status === 'pass' ? 'ok' : c.status === 'fail' ? 'bad' : 'warn'}" title="${esc(c.detail)}">${c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '?'} ${esc(c.id)}</span>`).join('')}</div>
        ${r.status !== 'running' && open.length ? `<button class="wb-btn" data-apply>⇩ Apply ${open.length} files to the project</button>` : ''}
        ${r.status !== 'running' && r.trade !== 'deploy' ? `<button class="wb-btn" data-rerun="team" title="Queue this same request again">↻ Run again</button>` : ''}
        ${r.status !== 'running' && r.trade !== 'deploy' ? `<button class="wb-btn" data-followup title="Give a follow-up task based on this result">↪ Follow up</button>` : ''}
        ${r.status === 'done' && r.trade !== 'deploy' && r.verdict === 'approved' && this.canDeploy(r.project) && r.files.some((f) => f.deployable) ? `<button class="wb-btn primary" data-deploy>⬆ Deploy</button>` : ''}
      </div>
      <div class="rs-body">
        <nav class="rs-side">
          ${nav('summary', 'Summary')}
          ${nav('conversation', 'Conversation', r.chat?.length ? `<em>${r.chat.length}</em>` : '')}
          <h4>Where the code changed (${r.files.length})</h4>
          ${r.files.length ? grouped(r.files).map((g) => `<div class="rs-dir" title="${esc(g.dir || 'project root')}">${esc(g.dir || 'project root')}</div>${g.files.map((f) => nav(`deliverables/${f.path}`, esc(fileName(f.path)), `<em class="st-${f.state}">${FILE_STATE[f.state]}</em>`)).join('')}`).join('') : '<div class="wb-note">None yet</div>'}
          <h4>Agent reports</h4>
          ${r.steps.map((s) => nav(`steps/${s}`, esc(s.replace(/\.md$/, '')))).join('') || '<div class="wb-note">None yet</div>'}
        </nav>
        <div class="rs-view" id="rs-view"></div>
      </div>`
  }

  private async renderView(): Promise<void> {
    const r = this.run!
    const view = this.view
    const el = () => this.el.querySelector<HTMLElement>('#rs-view')!
    if (view === 'summary') {
      const summary = r.summary.replace(/^\*\*Task:\*\*[\s\S]*?(?=\n\*\*Trade:)/m, '')
      const rows = grouped(r.files).map((g) => `<div class="rs-dir">${esc(g.dir || 'project root')}</div>${g.files.map((f) => `<button class="rs-file" data-view="deliverables/${esc(f.path)}" title="${esc(f.path)}"><span class="name">${esc(fileName(f.path))}</span>${lineStat(f)}<em class="st-${f.state}">${FILE_STATE[f.state]}</em>${f.state === 'changed' || f.state === 'same' ? `<span class="rs-jump" data-open-path="${esc(f.path)}" title="Open the file in the project">↗</span>` : ''}</button>`).join('')}`).join('')
      const shots = resultShots(r, apiBase)
      el().innerHTML = `<div class="rs-map">
        <h3>Conversation</h3>
        <div class="rs-convo chat-log">${conversationHtml(r.chat)}</div>
        <h3>Where the code changed</h3>
        <p class="wb-note">The folder name is the path inside <b>${esc(r.project)}</b>. <b>New</b> and <b>changed</b> files are still only in this run, at <code>.ai-worker/output/${esc(r.id)}/deliverables</code>, until you Apply. The written report is <code>SUMMARY.md</code> in <code>.ai-worker/output/${esc(r.id)}</code>.</p>
        ${r.files.length ? rows : '<p class="wb-note">This run did not deliver any files.</p>'}
        ${r.uiReport ? `<h3>UI report</h3><p class="wb-note">Screenshots and the pass or fail note are in the project at <code>${esc(r.uiReport)}</code>.</p>` : ''}
        ${shots.length ? `<div class="rs-shots">${shots.map((s) => `<a href="${esc(s.src)}" target="_blank" rel="noreferrer" title="${esc(s.label)}"><img src="${esc(s.src)}" alt="${esc(s.label)}"></a>`).join('')}</div>` : ''}
      </div><div class="md"><h3>Request</h3><p>${esc(r.task)}</p>${summary ? markdown(summary) : `<p>${r.status === 'running' ? 'Running. Each agent\'s report appears in the side column as it finishes.' : 'No summary.'}</p>`}
        <p class="wb-note">Run folder on this computer: <code>${esc(r.dir)}</code></p></div>`
      return
    }
    if (view === 'conversation') {
      el().innerHTML = `<div class="rs-convo chat-log rs-convo-fill">${conversationHtml(r.chat)}</div>`
      return
    }
    if (isImagePath(view)) {
      const src = `${apiBase}/api/runs/${encodeURIComponent(r.project)}/${encodeURIComponent(r.id)}/raw?path=${encodeURIComponent(view)}`
      el().innerHTML = `<div class="rs-loc">Run image <code>${esc(view)}</code></div><div class="rs-shot"><a href="${esc(src)}" target="_blank" rel="noreferrer"><img src="${esc(src)}" alt="${esc(fileName(view))}"></a></div>`
      return
    }
    let f: { content: string; truncated: boolean; current: string | null }
    try {
      f = await api(`/api/runs/${encodeURIComponent(r.project)}/${encodeURIComponent(r.id)}/file?path=${encodeURIComponent(view)}`)
    } catch (e) { el().textContent = (e as Error).message; return }
    if (view !== this.view || r.id !== this.run?.id) return
    if (view.startsWith('steps/')) {
      const agent = stepAgent(view.slice('steps/'.length))
      const again = agent && r.status !== 'running' && r.trade !== 'deploy'
        ? `<p class="rs-stepbar"><button type="button" class="wb-btn sm" data-rerun="step" data-agent="${esc(agent)}">↻ Run this step again</button></p>`
        : ''
      el().innerHTML = `${again}<div class="md">${markdown(f.content)}</div>`
      return
    }

    const isHtml = /\.html?$/i.test(view), isMd = /\.md$/i.test(view)
    const modes: Array<[Mode, string]> = []
    if (f.current !== null) modes.push(['diff', 'Diff with current file'])
    modes.push(['code', 'Content'])
    if (isHtml || isMd) modes.push(['preview', 'Preview'])
    const mode: Mode = modes.some(([m]) => m === this.mode) ? this.mode : isMd || isHtml ? 'preview' : 'code'
    const rel = view.replace(/^deliverables\//, '')
    const meta = r.files.find((file) => file.path === rel)
    this.viewing = { path: rel, content: f.content, current: f.current, truncated: f.truncated }
    el().innerHTML = `<div class="rs-loc">Project <code>${esc(rel)}</code> · run copy <code>.ai-worker/output/${esc(r.id)}/deliverables/${esc(rel)}</code>${meta ? ` · ${FILE_STATE[meta.state]}` : ''}${meta ? lineStat(meta) : ''}</div><div class="rs-modes">${modes.map(([m, label]) => `<button data-mode="${m}" class="${m === mode ? 'active' : ''}">${label}</button>`).join('')}
      <span class="rs-edit">${f.current !== null && !f.truncated ? '<button data-compare title="Side-by-side compare in the editor">⇆ Compare in editor</button>' : ''}${f.current !== null ? '<button data-open-editor title="Open the project file in the code editor">✎ Open project file</button>' : ''}</span>${f.truncated ? '<span class="wb-note">Long file, showing the beginning only</span>' : ''}</div><div class="rs-content"></div>`
    const box = el().querySelector<HTMLElement>('.rs-content')!
    if (mode === 'preview' && isMd) { box.innerHTML = `<div class="md">${markdown(f.content)}</div>`; return }
    if (mode === 'preview') {
      const frame = document.createElement('iframe')
      frame.setAttribute('sandbox', '') // agent-written page: no scripts, no access to the dashboard
      frame.srcdoc = f.content
      box.append(frame)
      return
    }
    const diff = mode === 'diff' ? diffLines(f.current!, f.content) : null
    if (!diff) { const pre = document.createElement('pre'); pre.textContent = f.content; box.append(pre); return }
    const near = new Set<number>()
    diff.forEach((d, i) => { if (d.t !== ' ') for (let k = i - 3; k <= i + 3; k++) near.add(k) })
    if (!near.size) { box.innerHTML = '<div class="wb-empty">Identical to the project\'s current file.</div>'; return }
    let skipped = false
    box.innerHTML = '<pre class="diff">' + diff.map((d, i) => {
      if (!near.has(i)) { const first = !skipped; skipped = true; return first ? '<span class="d-skip">⋯</span>' : '' }
      skipped = false
      return `<span class="${d.t === '+' ? 'd-add' : d.t === '-' ? 'd-del' : ''}">${d.t} ${esc(d.s)}</span>`
    }).join('') + '</pre>'
  }

  private click(t: HTMLElement): void {
    // Phones show the list or one run; this goes back to the list
    if (t.closest('[data-rs-back]')) { this.el.classList.remove('has-run'); return }
    const run = t.closest<HTMLElement>('[data-run]')
    if (run) { void this.open(run.dataset.project!, run.dataset.run!); return }
    const jump = t.closest<HTMLElement>('[data-open-path]')
    if (jump && this.run) { host.openFile(this.run.project, jump.dataset.openPath!); return }
    const nav = t.closest<HTMLElement>('[data-view]')
    if (nav) { this.view = nav.dataset.view!; this.renderDetail(); void this.renderView(); return }
    if (t.closest('[data-open-editor]') && this.viewing && this.run) { host.openFile(this.run.project, this.viewing.path); return }
    if (t.closest('[data-compare]') && this.viewing && this.run && this.viewing.current !== null) {
      openCompare({ project: this.run.project, path: this.viewing.path, left: { label: 'Project file now', content: this.viewing.current }, right: { label: `Delivered by run ${this.run.id}`, content: this.viewing.content } })
      return
    }
    const mode = t.closest<HTMLElement>('[data-mode]')
    if (mode) { this.mode = mode.dataset.mode as Mode; void this.renderView(); return }
    if (t.closest('[data-apply]')) void this.apply()
    if (t.closest('[data-deploy]')) void this.deploy()
    if (t.closest('[data-followup]') && this.run) this.followUp(this.run)
    const again = t.closest<HTMLElement>('[data-rerun]')
    if (again && this.run) void this.rerun(again.dataset.rerun === 'step' ? again.dataset.agent : undefined)
  }

  /** Queue the same request. With an agent id, that step runs and the reviewers after it check. */
  private async rerun(agent?: string): Promise<void> {
    const r = this.run!
    const who = agent
      ? `the ${agent} step again? Reviewers after that step still check the work.`
      : 'the whole team again with the same request?'
    if (!confirm(`Queue ${who}`)) return
    try {
      await api('/api/runs', { project: r.project, trade: r.trade, task: r.task, ...(agent ? { agent } : {}) })
      alert('Queued. It runs when this project is free. The queue is on the New task tab.')
    } catch (e) { alert((e as Error).message) }
  }

  private async deploy(): Promise<void> {
    const r = this.run!
    const files = r.files.filter((f) => f.deployable).map((f) => f.path)
    if (!confirm(`Deploy ${files.length} files to the server (${this.canDeploy(r.project)})?\n\n${files.join('\n')}\n\nThe files are copied into the project first. The server's copies are backed up and restored automatically if the site breaks. This is queued and runs when the team is free.`)) return
    try {
      await api(`/api/runs/${encodeURIComponent(r.project)}/${encodeURIComponent(r.id)}/deploy`, { approved: true })
      alert('Queued. Follow it in the New task tab under Queue; the outcome shows in Results.')
    } catch (e) { alert((e as Error).message) }
  }

  private async apply(): Promise<void> {
    const r = this.run!
    const paths = r.files.filter(applicable).map((f) => f.path)
    if (!confirm(`Copy ${paths.length} files to the project "${r.project}"?\n\n${paths.join('\n')}\n\nOld versions are kept in this run's folder. The live website is not changed.`)) return
    try {
      const res = await api<{ applied: string[]; backup: string | null }>(`/api/runs/${encodeURIComponent(r.project)}/${encodeURIComponent(r.id)}/apply`, { paths })
      alert(`Applied ${res.applied.length} file.${res.backup ? `\nOld versions: ${res.backup}` : ''}`)
    } catch (e) { alert((e as Error).message) }
    await this.open(r.project, r.id)
  }
}
