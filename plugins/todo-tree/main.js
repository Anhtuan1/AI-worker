// TODO Tree — lists TODO/FIXME/HACK/BUG comments using the workspace search API.
const ICON = '<svg viewBox="0 0 24 24"><path d="M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2" /></svg>'
const RE = '\\b(TODO|FIXME|HACK|BUG|XXX)\\b[:(]?'

export function activate(api) {
  const { esc } = api.ui
  let project = api.workspace.currentProject() || api.workspace.projects()[0]?.name || ''
  let files = null
  let root = null
  const item = api.statusBar.add({ id: 'count', text: '', tooltip: 'TODO comments in this project', align: 'right', onClick: () => api.views.showSidebar('todos') })

  async function scan() {
    if (!project) return
    files = null; render()
    try { files = (await api.workspace.search(project, RE, { regex: true, caseSensitive: true })).files } catch (e) { files = []; api.notify(e.message, 'error') }
    const n = files.reduce((a, f) => a + f.matches.length, 0)
    item.update({ text: n ? `☑ ${n}` : '' })
    render()
  }
  function render() {
    if (!root) return
    const tag = (t) => { const m = /\b(TODO|FIXME|HACK|BUG|XXX)\b/.exec(t); return m ? m[1] : 'TODO' }
    const col = { TODO: '#4fc1ff', FIXME: '#f48771', BUG: '#f14c4c', HACK: '#cca700', XXX: '#c586c0' }
    const n = (files ?? []).reduce((a, f) => a + f.matches.length, 0)
    root.innerHTML = `<div class="sv"><select data-proj>${api.workspace.projects().map((p) => `<option ${p.name === project ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <div class="sv-sum">${files === null ? 'Scanning…' : `${n} item${n === 1 ? '' : 's'} in ${files.length} file${files.length === 1 ? '' : 's'}`}</div>
      ${n ? '<button class="sb-btn" data-ask>🤖 Ask the team to work through these</button>' : ''}</div>
      <div class="sv-res">${(files ?? []).map((f) => `<div class="sv-file"><div class="sv-fh"><b>${esc(f.path.split('/').pop())}</b><span class="tdim">${esc(f.path.split('/').slice(0, -1).join('/'))}</span><i class="pt-n">${f.matches.length}</i></div>
        ${f.matches.map((m) => { const t = tag(m.text); return `<button class="sv-m" data-open="${esc(f.path)}" data-line="${m.line}"><b style="color:${col[t]}">${t}</b> ${esc(m.text.trim().replace(/^.*?\b(TODO|FIXME|HACK|BUG|XXX)\b[:(]?\s*/, '').slice(0, 160))} <span class="sv-ln">:${m.line}</span></button>` }).join('')}</div>`).join('')}</div>`
  }
  api.views.registerSidebar({
    id: 'todos', title: 'TODOs', icon: ICON, order: 7,
    actions: [{ icon: '⟳', title: 'Scan again', run: () => void scan() }],
    render(el) {
      root = el
      el.addEventListener('click', (e) => {
        const o = e.target.closest('[data-open]')
        if (o) { api.workspace.openFile(project, o.dataset.open, Number(o.dataset.line)); return }
        if (e.target.closest('[data-ask]')) {
          const list = files.flatMap((f) => f.matches.map((m) => `- ${f.path}:${m.line} — ${m.text.trim().slice(0, 200)}`)).slice(0, 60).join('\n')
          api.navigate(project, 'task')
          setTimeout(() => { const t = document.querySelector('#tab-task textarea'); if (t) { t.value = `Work through these TODO/FIXME comments. Fix what is clear; list what needs a decision from me.\n\n${list}`; t.dispatchEvent(new Event('input')); t.focus() } }, 400)
        }
      })
      el.addEventListener('change', (e) => { if (e.target.matches('[data-proj]')) { project = e.target.value; void scan() } })
      void scan()
    },
  })
  api.commands.register({ id: 'scan', title: 'TODO Tree: Scan Project', run: () => { api.views.showSidebar('todos'); void scan() } })
  api.events.on('fileSaved', (f) => { if (f.project === project) void scan() })
  api.events.on('queueFinished', (it) => { if (it.project === project) void scan() })
  api.events.on('route', (r) => { if (r.project && r.project !== project) { project = r.project; if (root) void scan() } })
}
