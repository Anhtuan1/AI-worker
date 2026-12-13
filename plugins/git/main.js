// Git plugin — browser side: a Source Control view, a diff editor and a branch status item.
const ICON = '<svg viewBox="0 0 24 24"><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="9" r="2.2"/><path d="M6 7.2v9.6M18 11.2c0 4-6 3-11 6"/></svg>'

export function activate(api) {
  const { esc } = api.ui
  let project = api.workspace.currentProject() || api.workspace.projects()[0]?.name || ''
  let status = null
  let log = []
  let busy = ''
  let diffFor = null // { path, staged }
  const q = (p) => `?project=${encodeURIComponent(project)}${p ? `&${p}` : ''}`
  const status$ = api.statusBar.add({ id: 'branch', text: '', tooltip: 'Git branch — open Source Control', align: 'left', priority: 10, onClick: () => api.commands.execute('git.show') })

  const label = { M: 'M', A: 'A', D: 'D', R: 'R', C: 'C', U: 'U', '?': 'U' }
  const color = { M: '#e2c08d', A: '#73c991', D: '#c74e39', R: '#73c991', U: '#73c991', '?': '#73c991' }

  async function refresh() {
    if (!project) return
    try {
      status = await api.server(`/status${q()}`)
      log = status.repo ? (await api.server(`/log${q()}`)).commits : []
    } catch (e) { status = { repo: false, error: e.message } }
    status$.update({ text: status?.repo ? `⎇ ${status.branch}${status.ahead ? ` ↑${status.ahead}` : ''}${status.behind ? ` ↓${status.behind}` : ''}${status.files.length ? ' *' : ''}` : '' })
    render()
  }

  let root = null
  function render() {
    if (!root) return
    const projects = api.workspace.projects()
    const staged = status?.repo ? status.files.filter((f) => f.index !== ' ' && f.index !== '?') : []
    const changes = status?.repo ? status.files.filter((f) => f.work !== ' ' || f.index === '?') : []
    const row = (f, isStaged) => {
      const code = isStaged ? f.index : (f.index === '?' ? '?' : f.work)
      const name = f.path.split('/').pop()
      const dir = f.path.split('/').slice(0, -1).join('/')
      return `<div class="git-row" data-diff="${esc(f.path)}" data-staged="${isStaged ? 1 : 0}" title="${esc(f.path)}">
        <span class="git-name">${esc(name)}</span><span class="tdim">${esc(dir)}</span>
        <span class="git-acts">
          <button data-open="${esc(f.path)}" title="Open file">↗</button>
          ${isStaged ? `<button data-unstage="${esc(f.path)}" title="Unstage">−</button>` : `${f.index !== '?' ? `<button data-discard="${esc(f.path)}" title="Discard changes">↶</button>` : ''}<button data-stage="${esc(f.path)}" title="Stage">＋</button>`}
        </span><b class="git-code" style="color:${color[code] ?? '#ccc'}">${label[code] ?? code}</b></div>`
    }
    root.innerHTML = `<div class="git">
      <div class="sv"><select data-proj>${projects.map((p) => `<option ${p.name === project ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      ${!status ? '<div class="sb-empty">Loading…</div>' : !status.repo ? `<div class="sb-empty">${esc(status.error ?? 'This project folder is not a git repository.')}</div>` : `
      <div class="sv"><textarea data-msg rows="3" placeholder="Message (Ctrl+Enter to commit on '${esc(status.branch)}')"></textarea>
        <div class="git-bar"><button class="sb-btn primary" data-commit ${busy ? 'disabled' : ''}>✓ Commit${staged.length ? '' : ' all'}</button>
        <button class="sb-btn" data-pull title="Pull (fast-forward only)" ${busy ? 'disabled' : ''}>↓ Pull${status.behind ? ` ${status.behind}` : ''}</button>
        <button class="sb-btn" data-push title="Push" ${busy ? 'disabled' : ''}>↑ Push${status.ahead ? ` ${status.ahead}` : ''}</button>
        <button class="sb-btn" data-refresh title="Refresh">⟳</button></div>
        ${busy ? `<div class="tdim">${esc(busy)}…</div>` : ''}</div>
      ${staged.length ? `<div class="sb-section"><div class="sb-sec-head">STAGED CHANGES <span class="sb-count">${staged.length}</span><button class="git-h" data-unstage-all title="Unstage all">−</button></div>${staged.map((f) => row(f, true)).join('')}</div>` : ''}
      <div class="sb-section"><div class="sb-sec-head">CHANGES <span class="sb-count">${changes.length}</span>${changes.length ? '<button class="git-h" data-stage-all title="Stage all">＋</button>' : ''}</div>${changes.map((f) => row(f, false)).join('') || '<div class="sb-empty">No changes.</div>'}</div>
      <div class="sb-section"><div class="sb-sec-head">HISTORY</div>${log.map((c) => `<div class="git-log" title="${esc(c.hash)} · ${esc(c.author)}"><span>${esc(c.subject)}</span><span class="tdim">${esc(c.when)}</span></div>`).join('') || '<div class="sb-empty">No commits.</div>'}</div>`}
    </div>`
  }

  async function act(path, body, what) {
    busy = what; render()
    try {
      const r = await api.server(path, { project, ...body })
      if (r?.out && /pull|push|commit/i.test(path)) api.notify(`${what}: ${String(r.out).trim().split('\n').slice(-2).join(' ').slice(0, 200) || 'done'}`)
    } catch (e) { api.notify(`${what} failed: ${e.message}`, 'error') }
    busy = ''
    await refresh()
  }

  api.views.registerSidebar({
    id: 'scm', title: 'Source Control', icon: ICON, order: 2,
    actions: [{ icon: '⟳', title: 'Refresh', run: () => void refresh() }, { icon: '✓', title: 'Commit', run: () => root?.querySelector('[data-commit]')?.click() }],
    render(el) {
      root = el
      el.addEventListener('click', (e) => {
        const t = e.target
        const d = (a) => t.closest(`[${a}]`)?.getAttribute(a)
        if (d('data-open') !== null && d('data-open') !== undefined) { e.stopPropagation(); api.workspace.openFile(project, d('data-open')); return }
        if (d('data-stage')) { e.stopPropagation(); void act('/stage', { paths: [d('data-stage')] }, 'Stage'); return }
        if (d('data-unstage')) { e.stopPropagation(); void act('/unstage', { paths: [d('data-unstage')] }, 'Unstage'); return }
        if (d('data-discard')) { e.stopPropagation(); if (confirm(`Discard your changes to ${d('data-discard')}? This cannot be undone.`)) void act('/discard', { path: d('data-discard') }, 'Discard'); return }
        if (t.closest('[data-stage-all]')) { void act('/stage', { paths: [] }, 'Stage all'); return }
        if (t.closest('[data-unstage-all]')) { void act('/unstage', { paths: [] }, 'Unstage all'); return }
        if (t.closest('[data-refresh]')) { void refresh(); return }
        if (t.closest('[data-pull]')) { void act('/pull', {}, 'Pull'); return }
        if (t.closest('[data-push]')) { if (confirm(`Push ${project} (${status?.branch}) to its remote?`)) void act('/push', {}, 'Push'); return }
        if (t.closest('[data-commit]')) { commit(); return }
        const diff = t.closest('[data-diff]')
        if (diff) { diffFor = { path: diff.dataset.diff, staged: diff.dataset.staged === '1' }; api.storage.set('diff', { project, ...diffFor }); api.views.openEditor('diff', project); api.events.emit('diff') }
      })
      el.addEventListener('change', (e) => { if (e.target.matches('[data-proj]')) { project = e.target.value; status = null; render(); void refresh() } })
      el.addEventListener('keydown', (e) => { if (e.target.matches('[data-msg]') && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit() } })
      render()
      void refresh()
    },
  })
  function commit() {
    const msg = root?.querySelector('[data-msg]')?.value?.trim()
    if (!msg) { api.notify('Write a commit message first', 'warn'); root?.querySelector('[data-msg]')?.focus(); return }
    const staged = status.files.filter((f) => f.index !== ' ' && f.index !== '?').length
    if (!staged && !confirm('Nothing is staged. Stage all changes and commit them?')) return
    void act('/commit', { message: msg, all: !staged }, 'Commit')
  }

  api.views.registerEditor({
    id: 'diff', title: 'Diff', icon: '±',
    render(el) {
      const draw = async () => {
        const d = api.storage.get('diff')
        if (!d) { el.innerHTML = '<div class="wb-empty">Click a changed file in Source Control.</div>'; return }
        el.innerHTML = '<div class="wb-empty">Loading diff…</div>'
        let text = ''
        try { text = (await api.server(`/diff?project=${encodeURIComponent(d.project)}&path=${encodeURIComponent(d.path)}&staged=${d.staged ? 1 : 0}`)).diff } catch (e) { text = e.message }
        const lines = text.split('\n')
        el.innerHTML = `<div class="git-diff"><div class="git-diff-h"><b>${esc(d.path)}</b> <span class="tdim">${d.staged ? 'staged' : 'working tree'} · ${esc(d.project)}</span>
          <button class="sb-btn" data-open-file>Open file</button></div>
          <pre>${lines.map((l) => `<span class="${l.startsWith('+++') || l.startsWith('---') ? 'dh' : l.startsWith('+') ? 'da' : l.startsWith('-') ? 'dd' : l.startsWith('@@') ? 'dc' : ''}">${esc(l)}</span>`).join('\n') || '(no differences)'}</pre></div>`
        el.querySelector('[data-open-file]')?.addEventListener('click', () => api.workspace.openFile(d.project, d.path))
      }
      api.events.on('git:diff', () => void draw())
      void draw()
    },
  })

  api.commands.register({ id: 'git.show', title: 'Git: Show Source Control', key: 'Ctrl+Shift+G', run: () => api.views.showSidebar('scm') })
  api.commands.register({ id: 'git.refresh', title: 'Git: Refresh', run: () => void refresh() })
  api.commands.register({ id: 'git.pull', title: 'Git: Pull', run: () => void act('/pull', {}, 'Pull') })
  api.commands.register({ id: 'git.push', title: 'Git: Push', run: () => { if (confirm(`Push ${project}?`)) void act('/push', {}, 'Push') } })
  api.commands.register({ id: 'git.commitAll', title: 'Git: Commit All…', run: () => { const m = prompt('Commit message'); if (m) void act('/commit', { message: m, all: true }, 'Commit') } })

  // keep it current: after a run, after a save, when the project changes
  api.events.on('queueFinished', () => void refresh())
  api.events.on('fileSaved', () => void refresh())
  api.events.on('route', (r) => { if (r.project && r.project !== project) { project = r.project; void refresh() } })

  const style = document.createElement('style')
  style.textContent = `
    .git textarea { width: 100%; box-sizing: border-box; background: #313131; border: 1px solid #3c3c3c; color: var(--text-primary); font: inherit; padding: 5px 6px; resize: vertical; }
    .git textarea:focus { outline: 1px solid var(--accent); }
    .git-bar { display: flex; gap: 4px; flex-wrap: wrap; } .git-bar .primary { flex: 1; }
    .git-row { display: flex; align-items: center; gap: 4px; padding: 2px 10px 2px 20px; cursor: pointer; white-space: nowrap; }
    .git-row:hover { background: var(--bg-hover); }
    .git-name { overflow: hidden; text-overflow: ellipsis; }
    .git-row .tdim { flex: 1; min-width: 0; }
    .git-acts { display: none; gap: 2px; } .git-row:hover .git-acts { display: flex; }
    .git-acts button, .git-h { background: none; border: 0; color: var(--text-primary); cursor: pointer; padding: 0 3px; font-size: 13px; }
    .git-h { margin-left: auto; }
    .git-code { width: 14px; text-align: center; font-size: 12px; }
    .git-log { display: flex; gap: 6px; padding: 2px 10px 2px 20px; white-space: nowrap; overflow: hidden; } .git-log span:first-child { overflow: hidden; text-overflow: ellipsis; flex: 1; }
    .git-diff { display: flex; flex-direction: column; flex: 1; min-height: 0; width: 100%; }
    .git-diff-h { display: flex; gap: 10px; align-items: center; padding: 8px 14px; border-bottom: 1px solid var(--border); } .git-diff-h .sb-btn { margin-left: auto; }
    .git-diff pre { margin: 0; padding: 8px 0; overflow: auto; flex: 1; font: 13px/1.5 var(--font-mono); }
    .git-diff pre span { display: inline-block; min-width: 100%; padding: 0 14px; box-sizing: border-box; }
    .git-diff .da { background: #23863633; color: #b5e8b5; } .git-diff .dd { background: #da363333; color: #f5b5b5; } .git-diff .dc { color: #4fc1ff; } .git-diff .dh { color: var(--text-dim); }`
  style.id = 'git-plugin-style'
  document.head.append(style)
}

export function deactivate() { document.getElementById('git-plugin-style')?.remove() }
