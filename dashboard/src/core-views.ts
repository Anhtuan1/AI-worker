// dashboard/src/core-views.ts
// Built-in views registered like plugin views: Search, Extensions (side bar), Terminal (panel),
// Keyboard Shortcuts, Preferences and Extension details (editor).
import { api, apiBase, esc } from './api.js'
import { markdown } from './markdown.js'
import { reg, host, notify, plugins, syncPlugins, applyTheme, currentTheme, prefs, setPrefs, parseProblems, setProblems, type PluginInfo, type Prefs } from './ext.js'

const SVG = {
  search: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>',
  ext: '<svg viewBox="0 0 24 24"><rect x="3" y="11" width="10" height="10" rx="1"/><rect x="11" y="3" width="10" height="10" rx="1" transform="rotate(0)"/><path d="M3 11V5a2 2 0 0 1 2-2h4"/></svg>',
}
const enc = encodeURIComponent

// ================= Search =================
export function registerSearch(): void {
  let state = { q: '', regex: false, cs: false, word: false, include: '', project: '' }
  let busy = false
  let result: { files: Array<{ path: string; matches: Array<{ line: number; col: number; text: string }> }>; total: number; truncated: boolean } | null = null
  const collapsed = new Set<string>()
  reg.sidebar({
    id: 'search', title: 'Search', icon: SVG.search, order: 1,
    render(el) {
      const draw = () => {
        const projects = host.projects()
        if (!state.project) state.project = host.currentProject() ?? projects[0]?.name ?? ''
        const hl = (text: string) => {
          try {
            const src = state.regex ? state.q : state.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            const re = new RegExp(state.word ? `\\b${src}\\b` : src, state.cs ? 'g' : 'gi')
            return esc(text.trim()).replace(new RegExp(re.source.replace(/&/g, '&amp;'), re.flags), (m) => `<mark>${m}</mark>`)
          } catch { return esc(text.trim()) }
        }
        el.innerHTML = `<div class="sv">
          <div class="sv-row"><input id="sv-q" placeholder="Search" value="${esc(state.q)}" spellcheck="false">
            <span class="sv-tg"><button class="${state.cs ? 'on' : ''}" data-tg="cs" title="Match case">Aa</button><button class="${state.word ? 'on' : ''}" data-tg="word" title="Match whole word"><u>ab</u></button><button class="${state.regex ? 'on' : ''}" data-tg="regex" title="Use regular expression">.*</button></span></div>
          <input id="sv-inc" placeholder="files to include (e.g. *.php, src/**)" value="${esc(state.include)}" spellcheck="false">
          <select id="sv-proj">${projects.map((p) => `<option ${p.name === state.project ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
          <div class="sv-sum">${busy ? 'Searching…' : result ? `${result.total} result${result.total === 1 ? '' : 's'} in ${result.files.length} file${result.files.length === 1 ? '' : 's'}${result.truncated ? ' (stopped early — refine the search)' : ''}` : ''}</div>
          <div class="sv-res">${(result?.files ?? []).map((f) => `<div class="sv-file"><button class="sv-fh" data-fold="${esc(f.path)}"><span class="tw">${collapsed.has(f.path) ? '▸' : '▾'}</span><b>${esc(f.path.split('/').pop()!)}</b><span class="tdim">${esc(f.path.split('/').slice(0, -1).join('/'))}</span><i class="pt-n">${f.matches.length}</i></button>
            ${collapsed.has(f.path) ? '' : f.matches.map((m) => `<button class="sv-m" data-open="${esc(f.path)}" data-line="${m.line}"><span class="sv-ln">${m.line}</span>${hl(m.text)}</button>`).join('')}</div>`).join('')}</div></div>`
        const q = el.querySelector<HTMLInputElement>('#sv-q')!
        if (document.activeElement === document.body || !document.activeElement?.closest('.sv')) { /* keep focus where it is */ }
        q.addEventListener('keydown', (e) => { if (e.key === 'Enter') void run() })
        el.querySelector<HTMLInputElement>('#sv-inc')!.addEventListener('keydown', (e) => { if (e.key === 'Enter') void run() })
      }
      const run = async () => {
        state.q = el.querySelector<HTMLInputElement>('#sv-q')?.value ?? state.q
        state.include = el.querySelector<HTMLInputElement>('#sv-inc')?.value ?? state.include
        state.project = el.querySelector<HTMLSelectElement>('#sv-proj')?.value ?? state.project
        if (!state.q.trim() || !state.project) { result = null; draw(); return }
        busy = true; draw()
        try { result = await api(`/api/projects/${enc(state.project)}/search?q=${enc(state.q)}&regex=${+state.regex}&case=${+state.cs}&word=${+state.word}&include=${enc(state.include)}`) }
        catch (e) { notify((e as Error).message, 'error', { source: 'Search' }); result = null }
        busy = false; draw()
        el.querySelector<HTMLInputElement>('#sv-q')?.focus()
      }
      el.addEventListener('click', (e) => {
        const t = e.target as HTMLElement
        const tg = t.closest<HTMLElement>('[data-tg]')?.dataset.tg as 'cs' | 'word' | 'regex' | undefined
        if (tg) { state[tg] = !state[tg]; void run(); return }
        const fold = t.closest<HTMLElement>('[data-fold]')?.dataset.fold
        if (fold) { if (collapsed.has(fold)) collapsed.delete(fold); else collapsed.add(fold); draw(); return }
        const op = t.closest<HTMLElement>('[data-open]')
        if (op) host.openFile(state.project, op.dataset.open!, Number(op.dataset.line))
      })
      el.addEventListener('change', (e) => { if ((e.target as HTMLElement).id === 'sv-proj') void run() })
      reg.on('search:focus', (q?: string) => { if (q) state.q = q; state.project = host.currentProject() ?? state.project; draw(); const i = el.querySelector<HTMLInputElement>('#sv-q'); i?.focus(); i?.select() })
      draw()
    },
  })
}

// ================= Extensions =================
interface CatalogItem extends PluginInfo { installedVersion?: string }
export function registerExtensions(): void {
  let filter = ''
  let catalog: CatalogItem[] = []
  reg.sidebar({
    id: 'extensions', title: 'Extensions', icon: SVG.ext, order: 9,
    actions: [{ icon: '⇩', title: 'Install from folder, .zip URL or git URL…', run: () => installFrom() }, { icon: '⟳', title: 'Refresh', run: () => reg.emit('ext:refresh') }],
    render(el) {
      const load = async () => { try { catalog = await api<CatalogItem[]>('/api/plugins/catalog') } catch { catalog = [] } draw() }
      const item = (p: CatalogItem | PluginInfo, inst: boolean) => {
        const i = plugins.find((x) => x.id === p.id)
        const btns = !i ? `<button class="sb-btn primary" data-act="install" data-id="${esc(p.id)}" data-src="${esc((p as CatalogItem).source ?? '')}">Install</button>`
          : `${i.latest ? `<button class="sb-btn primary" data-act="install" data-id="${esc(p.id)}" data-src="${esc(i.source ?? `bundled:${p.id}`)}">Update ${esc(i.latest)}</button>` : ''}
             <button class="sb-btn" data-act="${i.enabled ? 'disable' : 'enable'}" data-id="${esc(p.id)}">${i.enabled ? 'Disable' : 'Enable'}</button>
             <button class="sb-btn" data-act="uninstall" data-id="${esc(p.id)}" title="Uninstall">🗑</button>`
        return `<div class="ex-item ${i && !i.enabled ? 'off' : ''}" data-detail="${esc(p.id)}"><span class="ex-ic">${esc(p.icon ?? '🧩')}</span>
          <span class="ex-main"><span class="ex-name">${esc(p.name)} <span class="tdim">v${esc(i?.version ?? p.version)}</span></span>
          <span class="ex-desc">${esc(p.description ?? '')}</span>
          <span class="ex-meta">${esc(p.author ?? '')}${i?.error ? ` · <span class="bad">⚠ ${esc(i.error)}</span>` : ''}${inst && i?.serverActive ? ' · server ✓' : ''}</span>
          <span class="ex-acts">${btns}</span></span></div>`
      }
      const draw = () => {
        const f = filter.toLowerCase()
        const match = (p: { name: string; description?: string; id: string }) => !f || `${p.name} ${p.description ?? ''} ${p.id}`.toLowerCase().includes(f)
        const inst = plugins.filter(match)
        const avail = catalog.filter((c) => !c.installed).filter(match)
        el.innerHTML = `<div class="sv"><input id="ex-q" placeholder="Search extensions" value="${esc(filter)}" spellcheck="false"></div>
          <div class="sb-section"><div class="sb-sec-head">INSTALLED <span class="sb-count">${plugins.length}</span></div>${inst.map((p) => item(p, true)).join('') || '<div class="sb-empty">No extensions installed.</div>'}</div>
          <div class="sb-section"><div class="sb-sec-head">AVAILABLE <span class="sb-count">${avail.length}</span></div>${avail.map((p) => item(p, false)).join('') || '<div class="sb-empty">Everything in the catalog is installed.</div>'}</div>
          <div class="sb-help">Extensions run with your rights on this computer. Install only ones you trust. Build your own: see <code>plugins/README.md</code>.</div>`
        const q = el.querySelector<HTMLInputElement>('#ex-q')!
        q.addEventListener('input', () => { filter = q.value; const pos = q.selectionStart; draw(); const n = el.querySelector<HTMLInputElement>('#ex-q')!; n.focus(); n.setSelectionRange(pos, pos) })
      }
      el.addEventListener('click', async (e) => {
        const t = e.target as HTMLElement
        const b = t.closest<HTMLElement>('[data-act]')
        if (b) {
          e.stopPropagation()
          const { act, id, src } = b.dataset
          if (act === 'uninstall' && !confirm(`Uninstall ${id}?`)) return
          if (act === 'install' && !src?.startsWith('bundled:') && !confirm(`Install "${id}" from ${src}? It will run with your rights on this computer.`)) return
          b.textContent = '…'
          try {
            if (act === 'install') await api('/api/plugins/install', { source: src })
            else await api(`/api/plugins/${enc(id!)}/${act}`, {})
            await syncPlugins(); await load()
            notify(`${id}: ${act === 'install' ? 'installed' : act === 'uninstall' ? 'uninstalled' : `${act}d`}`, 'info', { source: 'Extensions' })
          } catch (err) { notify((err as Error).message, 'error', { source: 'Extensions' }); draw() }
          return
        }
        const d = t.closest<HTMLElement>('[data-detail]')?.dataset.detail
        if (d) { localStorage.setItem('aiw.extDetail', d); host.go(null, 'ext:core.ext-detail'); reg.emit('ext:detail', d) }
      })
      reg.on('plugins', () => { void load() })
      reg.on('ext:refresh', () => { void syncPlugins().then(load) })
      void load()
    },
  })

  reg.editor({
    id: 'core.ext-detail', title: 'Extension', icon: '🧩',
    render(el) {
      const draw = async () => {
        const id = localStorage.getItem('aiw.extDetail') ?? ''
        const p: (PluginInfo | CatalogItem) | undefined = plugins.find((x) => x.id === id) ?? catalog.find((x) => x.id === id)
        if (!p) { el.innerHTML = '<div class="wb-empty">Pick an extension in the Extensions view.</div>'; return }
        let readme = ''
        try { readme = (await api<{ text: string }>(`/api/plugins/${enc(id)}/readme`)).text } catch { /* none */ }
        el.innerHTML = `<div class="exd"><div class="exd-head"><span class="exd-ic">${esc(p.icon ?? '🧩')}</span><div><h1>${esc(p.name)}</h1>
          <div class="wb-note">${esc(p.id)} · v${esc(p.version)} · ${esc(p.author ?? '')}</div><p>${esc(p.description ?? '')}</p>
          <div class="wb-note">${p.main ? 'Adds to the dashboard' : ''}${p.main && p.server ? ' · ' : ''}${p.server ? 'Runs a server part' : ''}${p.contributes?.themes?.length ? ` · ${p.contributes.themes.length} color theme(s)` : ''}</div></div></div>
          <div class="md exd-body">${readme ? markdown(readme) : '<p class="wb-note">No README.</p>'}</div></div>`
      }
      reg.on('ext:detail', () => void draw())
      reg.on('plugins', () => void draw())
      void draw()
    },
  })

  async function installFrom(): Promise<void> {
    const src = prompt('Install an extension from:\n• a folder on this computer (C:\\path\\to\\my-plugin)\n• a .zip URL (https://…/plugin.zip)\n• a git URL (https://github.com/user/repo)')?.trim()
    if (!src) return
    if (!confirm(`Install from ${src}? It will run with your rights on this computer.`)) return
    try { const p = await api<PluginInfo>('/api/plugins/install', { source: src }); await syncPlugins(); reg.emit('ext:refresh'); notify(`Installed ${p?.name ?? src}`, 'info', { source: 'Extensions' }) }
    catch (e) { notify((e as Error).message, 'error', { source: 'Extensions' }) }
  }
  reg.command({ id: 'extensions.install', title: 'Extensions: Install from folder, .zip or git URL…', run: () => void installFrom() })
}

// ================= Terminal (real shell in the project folder) =================
export function registerTerminal(): void {
  reg.panel({
    id: 'shell', title: 'TERMINAL',
    render(el) {
      const hist: string[] = JSON.parse(localStorage.getItem('aiw.termHist') ?? '[]')
      let hi = hist.length
      let job: string | null = null
      let project = host.currentProject() ?? host.projects()[0]?.name ?? ''
      el.innerHTML = `<div class="term"><div class="term-out" tabindex="0"></div>
        <div class="term-in"><select class="term-proj" title="Folder">${host.projects().map((p) => `<option ${p.name === project ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <span class="term-ps">PS&gt;</span><input class="term-cmd" spellcheck="false" autocomplete="off" placeholder="Type a command and press Enter (runs in the project folder; Ctrl+C stops it)">
        <button class="sb-btn" data-clear title="Clear">⌫</button></div></div>`
      const out = el.querySelector<HTMLElement>('.term-out')!
      const input = el.querySelector<HTMLInputElement>('.term-cmd')!
      const sel = el.querySelector<HTMLSelectElement>('.term-proj')!
      const write = (s: string, cls = '') => { const span = document.createElement('span'); if (cls) span.className = cls; span.textContent = s; const follow = out.scrollHeight - out.scrollTop - out.clientHeight < 40; out.append(span); if (follow) out.scrollTop = out.scrollHeight }
      write('AI-Worker terminal — commands run in the selected project folder on this computer (PowerShell on Windows).\n', 'term-dim')
      const runCmd = async (cmd: string) => {
        hist.push(cmd); localStorage.setItem('aiw.termHist', JSON.stringify(hist.slice(-200))); hi = hist.length
        write(`\n${project}> ${cmd}\n`, 'term-cmdline')
        let all = ''
        const ranIn = project
        try {
          const r = await fetch(`${apiBase}/api/projects/${enc(project)}/exec`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd }) })
          if (!r.ok || !r.body) { write(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`, 'bad'); return }
          job = r.headers.get('X-Job-Id')
          const reader = r.body.getReader(); const dec = new TextDecoder()
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            const text = dec.decode(value, { stream: true })
            all += text
            const i = text.indexOf('\u0000exit:')
            if (i >= 0) { write(text.slice(0, i)); const code = text.slice(i + 6).trim(); write(`[exit ${code}]\n`, code === '0' ? 'term-dim' : 'bad') } else write(text)
          }
        } catch (e) { write(`\n${(e as Error).message}\n`, 'bad') }
        job = null
        // compiler / linter errors → Problems panel, and clickable here
        const root = host.projects().find((p) => p.name === ranIn)?.path ?? ''
        const probs = parseProblems(all.replace(/\u0000exit:.*$/, ''), ranIn, root, `Terminal: ${cmd.slice(0, 60)}`)
        setProblems(`terminal:${ranIn}:${cmd}`, probs)
        if (probs.length) {
          const box = document.createElement('div')
          box.className = 'term-probs'
          box.innerHTML = `<span class="bad">${probs.length} problem${probs.length === 1 ? '' : 's'} found</span> — click to open: ` + probs.slice(0, 30).map((p, i) => `<button data-prob="${i}" title="${esc(p.message)}">${esc(p.path)}:${p.line}</button>`).join(' ')
          box.addEventListener('click', (e) => { const i = (e.target as HTMLElement).closest<HTMLElement>('[data-prob]')?.dataset.prob; if (i !== undefined) { const p = probs[+i]; host.openFile(p.project, p.path, p.line) } })
          out.append(box); out.scrollTop = out.scrollHeight
        }
        reg.emit('terminal:done', { project: ranIn, cmd, problems: probs.length })
      }
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && input.value.trim()) { const c = input.value; input.value = ''; if (c.trim() === 'cls' || c.trim() === 'clear') { out.replaceChildren(); return } void runCmd(c) }
        else if (e.key === 'ArrowUp') { e.preventDefault(); hi = Math.max(0, hi - 1); input.value = hist[hi] ?? '' }
        else if (e.key === 'ArrowDown') { e.preventDefault(); hi = Math.min(hist.length, hi + 1); input.value = hist[hi] ?? '' }
        else if (e.key === 'c' && e.ctrlKey && job) { e.preventDefault(); void api(`/api/exec/${job}/kill`, {}); write('^C\n', 'term-dim') }
        else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); out.replaceChildren() }
      })
      sel.addEventListener('change', () => { project = sel.value })
      el.querySelector('[data-clear]')!.addEventListener('click', () => out.replaceChildren())
      el.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('select, button') && !window.getSelection()?.toString()) input.focus() })
      reg.on('route', () => { const p = host.currentProject(); if (p && p !== project && !job) { project = p; sel.value = p } })
      reg.on('terminal:run', (arg: string | { cmd: string; project?: string }) => {
        const cmd = typeof arg === 'string' ? arg : arg.cmd
        if (typeof arg !== 'string' && arg.project && !job) { project = arg.project; sel.value = arg.project }
        input.focus()
        if (!cmd) return
        if (job) { notify('A command is still running in the terminal; stop it first (Ctrl+C).', 'warn', { source: 'Terminal' }); return }
        void runCmd(cmd)
      })
    },
  })
}

// ================= Keyboard shortcuts & Preferences (editor views) =================
export function registerPages(): void {
  reg.editor({
    id: 'core.keys', title: 'Keyboard Shortcuts', icon: '⌨',
    render(el) {
      let f = ''
      const draw = () => {
        const all = [...reg.commands.values()].filter((c) => !f || `${c.title} ${c.key ?? ''} ${c.id}`.toLowerCase().includes(f)).sort((a, b) => (a.key ? 0 : 1) - (b.key ? 0 : 1) || a.title.localeCompare(b.title))
        el.innerHTML = `<div class="kb"><h1>Keyboard Shortcuts</h1><input id="kb-q" placeholder="Type to search in commands and keys" value="${esc(f)}">
          <table class="kb-t"><thead><tr><th>Command</th><th>Keybinding</th><th>Source</th></tr></thead><tbody>
          ${all.map((c) => `<tr data-run="${esc(c.id)}"><td>${esc(c.title)}</td><td>${c.key ? c.key.split(' ').map((k) => `<kbd>${esc(k)}</kbd>`).join(' ') : '<span class="tdim">—</span>'}</td><td class="tdim">${esc(c.plugin ?? 'Built-in')}</td></tr>`).join('')}
          </tbody></table><p class="wb-note">Double-click a row to run the command.</p></div>`
        const q = el.querySelector<HTMLInputElement>('#kb-q')!
        q.addEventListener('input', () => { f = q.value.toLowerCase(); const pos = q.selectionStart; draw(); const n = el.querySelector<HTMLInputElement>('#kb-q')!; n.focus(); n.setSelectionRange(pos, pos) })
      }
      el.addEventListener('dblclick', (e) => { const id = (e.target as HTMLElement).closest<HTMLElement>('[data-run]')?.dataset.run; if (id) reg.run(id) })
      reg.onChange(() => { if (!el.contains(document.activeElement)) draw() })
      draw()
    },
  })

  reg.editor({
    id: 'core.prefs', title: 'Preferences', icon: '🛠',
    render(el) {
      const draw = () => {
        const p = prefs()
        const themes = [...reg.themes.values()]
        const row = (label: string, help: string, ctl: string) => `<div class="pf-row"><div><b>${label}</b><div class="wb-note">${help}</div></div><div>${ctl}</div></div>`
        el.innerHTML = `<div class="kb"><h1>Preferences</h1><p class="wb-note">Editor and workbench settings for this browser. Server settings (AI, runs at once, remote access) are under ⚙ Settings.</p>
          <h3>Workbench</h3>
          ${row('Color theme', 'Ctrl+K Ctrl+T to switch quickly. Extensions can add more.', `<select data-pf="theme">${themes.map((t) => `<option value="${esc(t.id)}" ${t.id === currentTheme() ? 'selected' : ''}>${esc(t.label)}${t.plugin ? ` (${esc(t.plugin)})` : ''}</option>`).join('')}</select>`)}
          ${row('Zoom', 'Size of the whole interface.', `<select data-pf="uiScale">${[80, 90, 100, 110, 125, 150].map((z) => `<option ${z === p.uiScale ? 'selected' : ''} value="${z}">${z}%</option>`).join('')}</select>`)}
          ${row('Confirm before closing an unsaved file', '', `<label class="switch sm"><input type="checkbox" data-pf="confirmClose" ${p.confirmClose ? 'checked' : ''}><span></span></label>`)}
          <h3>Editor</h3>
          ${row('Font size', '', `<input type="number" min="9" max="28" data-pf="fontSize" value="${p.fontSize}">`)}
          ${row('Tab size', '', `<select data-pf="tabSize">${[2, 4, 8].map((n) => `<option ${n === p.tabSize ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
          ${row('Word wrap', 'Wrap long lines (Alt+Z).', `<label class="switch sm"><input type="checkbox" data-pf="wordWrap" ${p.wordWrap ? 'checked' : ''}><span></span></label>`)}
          ${row('Line numbers', '', `<label class="switch sm"><input type="checkbox" data-pf="lineNumbers" ${p.lineNumbers ? 'checked' : ''}><span></span></label>`)}
          ${row('Auto save', 'Save a second after you stop typing. The previous version is always kept on the server.', `<select data-pf="autoSave"><option value="off" ${p.autoSave === 'off' ? 'selected' : ''}>Off</option><option value="afterDelay" ${p.autoSave === 'afterDelay' ? 'selected' : ''}>After delay</option></select>`)}
          </div>`
      }
      el.addEventListener('change', (e) => {
        const t = e.target as HTMLInputElement
        const k = t.dataset.pf
        if (!k) return
        if (k === 'theme') { applyTheme(t.value); return }
        const v: unknown = t.type === 'checkbox' ? t.checked : t.type === 'number' || k === 'tabSize' || k === 'uiScale' ? Number(t.value) : t.value
        setPrefs({ [k]: v } as Partial<Prefs>)
      })
      reg.on('theme', draw)
      draw()
    },
  })
}

// ================= Tasks (npm / composer / make / .ai-worker/tasks.json) =================
export function registerTasks(): void {
  const recent: string[] = JSON.parse(localStorage.getItem('aiw.recentTasks') ?? '[]')
  const run = async () => {
    const project = host.currentProject() ?? host.projects()[0]?.name
    if (!project) { notify('Open a project first', 'warn'); return }
    let tasks: Array<{ id: string; label: string; command: string; group: string; detail?: string }> = []
    try { tasks = await api(`/api/projects/${enc(project)}/tasks`) } catch (e) { notify((e as Error).message, 'error', { source: 'Tasks' }); return }
    if (!tasks.length) { notify(`No tasks found in ${project}. Add package.json scripts, or .ai-worker/tasks.json: {"tasks":[{"label":"Lint","command":"php -l index.php"}]}`, 'info', { source: 'Tasks' }); return }
    tasks.sort((a, b) => (recent.indexOf(b.id) + 1 || -1) - (recent.indexOf(a.id) + 1 || -1) || 0)
    const id = await host.quickPick(tasks.map((t) => ({ id: t.id, label: `${recent.includes(t.id) ? '↻ ' : ''}${t.label}`, hint: `${t.group}${t.detail ? ` · ${t.detail.slice(0, 70)}` : ''}` })), `Run a task in ${project}`)
    const t = tasks.find((x) => x.id === id)
    if (!t) return
    localStorage.setItem('aiw.recentTasks', JSON.stringify([t.id, ...recent.filter((r) => r !== t.id)].slice(0, 10)))
    host.showPanel('shell')
    setTimeout(() => reg.emit('terminal:run', { cmd: t.command, project }), 60)
  }
  reg.command({ id: 'tasks.run', title: 'Tasks: Run Task…', key: 'Ctrl+Shift+B', run: () => void run() })
  reg.command({ id: 'tasks.configure', title: 'Tasks: Configure Project Tasks (.ai-worker/tasks.json)', run: async () => {
    const project = host.currentProject(); if (!project) return
    try { await api(`/api/projects/${enc(project)}/file?path=.ai-worker%2Ftasks.json`) }
    catch { await api(`/api/projects/${enc(project)}/file`, { path: '.ai-worker/tasks.json', content: JSON.stringify({ tasks: [{ label: 'Example: list files', command: 'Get-ChildItem', group: 'Project' }] }, null, 2) + '\n' }).catch(() => {}) }
    host.openFile(project, '.ai-worker/tasks.json')
  } })
}

// ================= AI panel: explain code, ask follow-ups =================
export function registerAI(): void {
  const log: Array<{ q: string; ctx: string; a?: string; err?: string }> = []
  let last: { project: string; path: string; code: string } | null = null
  reg.panel({
    id: 'ai', title: 'AI',
    render(el) {
      el.innerHTML = '<div class="aip"><div class="aip-log"></div><div class="aip-in"><input placeholder="Ask about the code you selected (Enter)…" spellcheck="false"><button class="sb-btn" data-clear title="Clear">⌫</button></div></div>'
      const logEl = el.querySelector<HTMLElement>('.aip-log')!
      const input = el.querySelector<HTMLInputElement>('input')!
      const draw = () => {
        logEl.innerHTML = log.length ? log.map((x) => `<div class="aip-q">💬 ${esc(x.q)} <span class="tdim">${esc(x.ctx)}</span></div><div class="aip-a md">${x.err ? `<span class="bad">${esc(x.err)}</span>` : x.a ? markdown(x.a) : '<span class="tdim"><span class="spin"></span> Thinking…</span>'}</div>`).join('')
          : '<div class="sb-empty">Select code in the editor and run <b>AI: Explain Selection</b> (Ctrl+Alt+E), or press <b>Ctrl+I</b> to have the AI change it.</div>'
        logEl.scrollTop = logEl.scrollHeight
      }
      const ask = async (q: string, project: string, path: string, code: string, ctx: string) => {
        last = { project, path, code }
        const item: { q: string; ctx: string; a?: string; err?: string } = { q, ctx }
        log.push(item); draw()
        try { item.a = (await api<{ text: string }>(`/api/projects/${enc(project)}/ai/explain`, { path, code, question: q })).text } catch (e) { item.err = (e as Error).message }
        draw()
      }
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !input.value.trim()) return
        const q = input.value.trim(); input.value = ''
        if (!last) { notify('Select some code in the editor first', 'warn', { source: 'AI' }); return }
        void ask(q, last.project, last.path, last.code, `${last.path}`)
      })
      el.querySelector('[data-clear]')!.addEventListener('click', () => { log.length = 0; draw() })
      reg.on('ai:explain', (d: { project: string; path: string; code: string; line1: number; line2: number; question?: string }) =>
        void ask(d.question || 'Explain this code.', d.project, d.path, d.code, `${d.path}:${d.line1}${d.line2 !== d.line1 ? `-${d.line2}` : ''}`))
      draw()
    },
  })
}
