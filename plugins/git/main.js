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
      <div class="sb-section"><div class="sb-sec-head">HISTORY <button class="git-h" data-history title="Commit graph (Ctrl+Alt+H)">◉ Graph</button></div>${log.map((c) => `<div class="git-log" data-log="${esc(c.hash)}" title="${esc(c.hash)} · ${esc(c.author)} (click: open in History)"><span>${esc(c.subject)}</span><span class="tdim">${esc(c.when)}</span></div>`).join('') || '<div class="sb-empty">No commits.</div>'}</div>`}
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
        const lg = t.closest('[data-log]'); if (lg) { showHistory(lg.dataset.log); return }
        if (t.closest('[data-history]')) { showHistory(); return }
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

  // ---- History: commit graph of the project; a commit opens its changed files; a file opens a side-by-side compare ----
  const LANE = ['#4fc1ff', '#c586c0', '#dcdcaa', '#4ec9b0', '#ce9178', '#f48771']
  const graphHtml = (g) => [...g].map((ch, i) => {
    const color = LANE[Math.floor(i / 2) % LANE.length]
    if (ch === '*') return `<b class="gg-dot" style="color:${color}">●</b>`
    if (ch === ' ') return ' '
    return `<span style="color:${color}">${esc(ch)}</span>`
  }).join('')
  const STATUS = { A: ['added', 'da'], M: ['modified', ''], D: ['deleted', 'dd'], R: ['renamed', 'dc'], C: ['copied', 'dc'] }
  api.views.registerEditor({
    id: 'history', title: 'Git History', icon: '◉',
    render(el) {
      let lines = [], open = null, detail = null, all = false, skip = 0, more = false, forProject = '', seq = 0, query = ''
      const load = async (append = false) => {
        const p = api.storage.get('historyProject') ?? project
        if (!p) { el.innerHTML = '<div class="wb-empty">Pick a project first.</div>'; return }
        const my = ++seq // a newer load wins; an older reply is dropped (no doubled list)
        const from = append ? skip : 0
        forProject = p
        try {
          const r = await api.server(`/graph?project=${encodeURIComponent(p)}&skip=${from}&all=${all ? 1 : 0}&q=${encodeURIComponent(query)}`)
          if (my !== seq) return
          if (!append) { lines = []; skip = 0 }
          lines = lines.concat(r.lines); more = r.more; skip += r.lines.filter((l) => l.hash).length
        } catch (e) { el.innerHTML = `<div class="wb-empty">${esc(e.message)}</div>`; return }
        const want = api.storage.get('historyOpen')
        if (want && !append) { api.storage.set('historyOpen', null); await select(want) } else draw()
      }
      const select = async (hash) => {
        if (open === hash) { open = null; detail = null; draw(); return }
        open = hash; detail = null; draw()
        try { detail = await api.server(`/show?project=${encodeURIComponent(forProject)}&hash=${encodeURIComponent(hash)}`) } catch (e) { detail = { error: e.message } }
        draw()
      }
      // bound on the input itself after each draw: the workbench may stop key events before they reach the editor element
      const onKey = (e) => {
        e.stopPropagation()
        if (e.key === 'Enter') { query = e.target.value.trim(); open = null; detail = null; void load() }
        if (e.key === 'Escape' && query) { query = ''; void load() }
      }
      const draw = () => {
        const commits = lines.filter((l) => l.hash).length
        el.innerHTML = `<div class="gh"><div class="gh-head"><b>${esc(forProject)}</b><input class="gh-q" data-q placeholder="Search message or author… (Enter)" value="${esc(query)}"><span class="tdim">${commits} ${query ? 'matching ' : ''}commits shown</span>
          <label class="tdim"><input type="checkbox" data-all ${all ? 'checked' : ''}> all branches</label><button class="sb-btn" data-reload>⟳</button></div>
          <div class="gh-list">${lines.map((l) => {
            if (!l.hash) return `<div class="gh-row gh-only"><span class="gh-g">${graphHtml(l.graph)}</span></div>`
            const refs = l.refs.map((r) => `<span class="gh-ref ${r.startsWith('HEAD') ? 'head' : r.startsWith('tag:') ? 'tag' : r.includes('/') ? 'remote' : ''}">${esc(r.replace('HEAD -> ', '⮕ '))}</span>`).join('')
            const row = `<div class="gh-row ${open === l.hash ? 'on' : ''}" data-hash="${esc(l.hash)}"><span class="gh-g">${graphHtml(l.graph)}</span><span class="gh-s">${refs}${esc(l.subject)}</span><span class="tdim gh-a">${esc(l.author)}</span><span class="tdim gh-w">${esc(l.when)}</span><code class="tdim">${esc(l.hash)}</code></div>`
            if (open !== l.hash) return row
            const d = detail
            const body = !d ? '<div class="tdim">Loading…</div>' : d.error ? `<div class="bad">${esc(d.error)}</div>`
              : `<pre class="gh-msg">${esc(d.message)}</pre><div class="tdim">${esc(d.author)} · ${esc(new Date(d.date).toLocaleString())} · ${d.files.length} files${d.parents.length > 1 ? ' · merge (compared with the first parent)' : ''}</div>
                 <div class="gh-files">${d.files.map((f) => `<button class="gh-file" data-gh-file="${esc(f.path)}" data-from="${esc(f.from ?? '')}" title="Compare with the version before this commit"><span class="gh-st ${STATUS[f.status]?.[1] ?? ''}">${esc(f.status)}</span>${esc(f.path)}${f.from ? ` <span class="tdim">← ${esc(f.from)}</span>` : ''}</button>`).join('')}</div>`
            return row + `<div class="gh-detail">${body}</div>`
          }).join('') || `<div class="wb-empty">${query ? `No commit message or author contains “${esc(query)}”.` : 'No commits (or not a git repository).'}</div>`}
          ${more ? '<button class="sb-btn gh-more" data-more>Load more…</button>' : ''}</div></div>`
        el.querySelector('[data-q]')?.addEventListener('keydown', onKey)
        if (query) { const q = el.querySelector('[data-q]'); q?.focus(); q?.setSelectionRange(q.value.length, q.value.length) }
      }
      el.addEventListener('click', (e) => {
        const t = e.target
        if (t.closest('[data-reload]')) { void load(); return }
        if (t.closest('[data-more]')) { void load(true); return }
        const f = t.closest('[data-gh-file]')
        if (f && detail && !detail.error) {
          const short = detail.hash.slice(0, 7)
          api.workspace.compareRefs(forProject, f.dataset.ghFile,
            { ref: `${detail.hash}^`, label: `Before ${short}`, path: f.dataset.from || undefined },
            { ref: detail.hash, label: `${short} · ${detail.message.split('\n')[0].slice(0, 60)}` })
          return
        }
        const h = t.closest('[data-hash]')
        if (h) void select(h.dataset.hash)
      })
      el.addEventListener('change', (e) => { if (e.target.matches('[data-all]')) { all = e.target.checked; void load() } })
      api.events.on('git:history', () => void load())
      void load()
    },
  })
  const showHistory = (hash) => {
    if (!project) { api.notify('Pick a project first', 'warn'); return }
    api.storage.set('historyProject', project)
    api.storage.set('historyOpen', hash ?? null)
    api.views.openEditor('history', project)
    api.events.emit('history')
  }

  api.commands.register({ id: 'git.history', title: 'Git: Show History (commit graph)', key: 'Ctrl+Alt+H', run: () => showHistory() })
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
    .git-log { display: flex; gap: 6px; padding: 2px 10px 2px 20px; white-space: nowrap; overflow: hidden; cursor: pointer; } .git-log:hover { background: var(--bg-hover); }
    .gh { display: flex; flex-direction: column; flex: 1; min-height: 0; width: 100%; }
    .gh-head { display: flex; gap: 12px; align-items: center; padding: 6px 14px; border-bottom: 1px solid var(--border); }
    .gh-q { width: 260px; background: var(--input-bg); border: 1px solid var(--input-border); color: var(--text-primary); font: 12.5px var(--font-ui); padding: 3px 6px; border-radius: 2px; } .gh-q:focus { outline: 1px solid var(--accent); } .gh-head .sb-btn { margin-left: auto; }
    .gh-list { flex: 1; overflow: auto; padding: 4px 0; }
    .gh-row { display: flex; align-items: center; gap: 10px; padding: 0 14px; height: 24px; white-space: nowrap; cursor: pointer; font-size: 13px; }
    .gh-row:hover { background: var(--bg-hover); } .gh-row.on { background: var(--bg-selected, var(--bg-hover)); }
    .gh-only { cursor: default; } .gh-only:hover { background: none; }
    .gh-g { font: 13px/24px var(--font-mono); white-space: pre; flex-shrink: 0; }
    .gh-dot { font-size: 11px; }
    .gh-s { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--text-bright); }
    .gh-a { width: 120px; overflow: hidden; text-overflow: ellipsis; } .gh-w { width: 110px; text-align: right; }
    .gh-ref { display: inline-block; font-size: 11px; padding: 0 6px; margin-right: 6px; border-radius: 9px; border: 1px solid var(--border); color: var(--text-primary); }
    .gh-ref.head { border-color: var(--accent); color: var(--accent); } .gh-ref.remote { color: #c586c0; } .gh-ref.tag { color: #dcdcaa; }
    .gh-detail { margin: 2px 14px 8px 40px; padding: 8px 12px; border-left: 2px solid var(--accent); background: var(--bg-card); }
    .gh-msg { margin: 0 0 6px; white-space: pre-wrap; font: 13px var(--font-ui); color: var(--text-bright); }
    .gh-files { display: flex; flex-direction: column; margin-top: 6px; }
    .gh-file { display: flex; gap: 8px; background: none; border: 0; color: var(--text-primary); text-align: left; padding: 2px 4px; cursor: pointer; font: 12.5px var(--font-mono); }
    .gh-file:hover { background: var(--bg-hover); }
    .gh-st { width: 14px; font-weight: 600; } .gh-st.da { color: #73c991; } .gh-st.dd { color: #f48771; } .gh-st.dc { color: #4fc1ff; } .gh-st:not(.da):not(.dd):not(.dc) { color: #e2c08d; }
    .gh-more { margin: 8px 14px; }
     .git-log span:first-child { overflow: hidden; text-overflow: ellipsis; flex: 1; }
    .git-diff { display: flex; flex-direction: column; flex: 1; min-height: 0; width: 100%; }
    .git-diff-h { display: flex; gap: 10px; align-items: center; padding: 8px 14px; border-bottom: 1px solid var(--border); } .git-diff-h .sb-btn { margin-left: auto; }
    .git-diff pre { margin: 0; padding: 8px 0; overflow: auto; flex: 1; font: 13px/1.5 var(--font-mono); }
    .git-diff pre span { display: inline-block; min-width: 100%; padding: 0 14px; box-sizing: border-box; }
    .git-diff .da { background: #23863633; color: #b5e8b5; } .git-diff .dd { background: #da363333; color: #f5b5b5; } .git-diff .dc { color: #4fc1ff; } .git-diff .dh { color: var(--text-dim); }`
  style.id = 'git-plugin-style'
  document.head.append(style)
}

export function deactivate() { document.getElementById('git-plugin-style')?.remove() }
