// Project Notes — a per-project Markdown scratchpad in <project>/.ai-worker/notes.md
const PATH = '.ai-worker/notes.md'

export function activate(api) {
  const { esc } = api.ui
  const open = () => api.views.openEditor('notes', api.workspace.currentProject() || api.workspace.projects()[0]?.name)
  api.commands.register({ id: 'open', title: 'Notes: Open Project Notes', run: open })
  api.views.registerSidebar({
    id: 'side', title: 'Notes', icon: '🗒', order: 8,
    render(el) {
      const draw = () => { el.innerHTML = `<div class="sv"><div class="tdim" style="margin:0">Notes are kept per project in <code>${PATH}</code>.</div>${api.workspace.projects().map((p) => `<button class="sb-btn" style="text-align:left" data-p="${esc(p.name)}">🗒 ${esc(p.name)}</button>`).join('')}</div>` }
      el.addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) api.views.openEditor('notes', b.dataset.p) })
      draw()
      api.events.on('route', draw)
    },
  })
  api.views.registerEditor({
    id: 'notes', title: 'Notes', icon: '🗒', projectScoped: true,
    render(el) {
      let project = null, timer = 0, saved = '', preview = false
      const load = async () => {
        project = api.workspace.currentProject()
        if (!project) { el.innerHTML = '<div class="wb-empty">Open a project first.</div>'; return }
        let text = ''
        try { text = await api.workspace.readFile(project, PATH) } catch { text = '' }
        saved = text
        el.innerHTML = `<div class="notes"><div class="notes-h"><b>🗒 ${esc(project)}</b><span class="tdim">${PATH}</span><span class="notes-st tdim"></span>
          <button class="sb-btn" data-prev>Preview</button><button class="sb-btn" data-send title="Give the selected text (or all) to the team as a task">🤖 Send to team</button></div>
          <textarea spellcheck="false" placeholder="Ideas, decisions, things to remember about this project… (Markdown)">${esc(text)}</textarea><div class="notes-pv md" hidden></div></div>`
        const ta = el.querySelector('textarea'), st = el.querySelector('.notes-st'), pv = el.querySelector('.notes-pv')
        const save = async () => {
          if (ta.value === saved) return
          try { await api.workspace.writeFile(project, PATH, ta.value); saved = ta.value; st.textContent = 'Saved' } catch (e) { st.textContent = `Not saved: ${e.message}` }
        }
        ta.addEventListener('input', () => { st.textContent = 'Editing…'; clearTimeout(timer); timer = setTimeout(save, 1000) })
        ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); e.stopPropagation(); void save() } })
        el.querySelector('[data-prev]').addEventListener('click', () => {
          preview = !preview
          pv.hidden = !preview; ta.hidden = preview
          if (preview) pv.innerHTML = renderMd(ta.value)
        })
        el.querySelector('[data-send]').addEventListener('click', () => {
          const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim() || ta.value.trim()
          if (!sel) return
          api.navigate(project, 'task')
          setTimeout(() => { const t = document.querySelector('#tab-task textarea'); if (t) { t.value = sel; t.dispatchEvent(new Event('input')); t.focus() } }, 400)
        })
      }
      api.events.on('route', (r) => { if (r.tab === 'ext:project-notes.notes' && r.project !== project) void load() })
      void load()
    },
  })
  const style = document.createElement('style')
  style.id = 'notes-plugin-style'
  style.textContent = `.notes { display: flex; flex-direction: column; flex: 1; min-height: 0; width: 100%; }
    .notes-h { display: flex; gap: 10px; align-items: center; padding: 8px 14px; border-bottom: 1px solid var(--border); } .notes-st { margin-left: auto; }
    .notes textarea { flex: 1; resize: none; border: 0; outline: none; background: var(--bg-deep); color: var(--text-primary); font: 14px/1.6 var(--font-mono); padding: 14px 18px; }
    .notes-pv { flex: 1; overflow: auto; padding: 14px 24px; line-height: 1.6; }`
  document.head.append(style)
}
export function deactivate() { document.getElementById('notes-plugin-style')?.remove() }

function renderMd(src) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  return esc(src).split(/\n{2,}/).map((b) => {
    if (/^#{1,6} /.test(b)) { const n = b.match(/^#+/)[0].length; return `<h${n}>${b.slice(n + 1)}</h${n}>` }
    if (/^[-*] /m.test(b)) return `<ul>${b.split('\n').filter((l) => /^[-*] /.test(l)).map((l) => `<li>${l.slice(2)}</li>`).join('')}</ul>`
    return `<p>${b.replace(/\n/g, '<br>')}</p>`
  }).join('').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>')
}
