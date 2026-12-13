// dashboard/src/editor.ts
// Code editor tabs (CodeMirror 6). Each open file gets its own pane and editor state; Ctrl+S saves
// (the server keeps the previous version), a changed-on-disk check protects work an agent did meanwhile.
import { EditorView, keymap, gutter, GutterMarker, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection, crosshairCursor, dropCursor } from '@codemirror/view'
import { EditorState, Compartment, StateField, StateEffect, RangeSet, RangeSetBuilder, type Extension } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { foldGutter, foldKeymap, indentOnInput, bracketMatching, syntaxHighlighting, defaultHighlightStyle, indentUnit } from '@codemirror/language'
import { lintKeymap } from '@codemirror/lint'
import { oneDark } from '@codemirror/theme-one-dark'
import { javascript } from '@codemirror/lang-javascript'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { json } from '@codemirror/lang-json'
import { markdown as mdLang } from '@codemirror/lang-markdown'
import { php } from '@codemirror/lang-php'
import { python } from '@codemirror/lang-python'
import { api, apiBase, esc } from './api.js'
import { diffLines } from './markdown.js'
import { notify, prefs, reg, isLightTheme } from './ext.js'

interface Open { key: string; project: string; path: string; pane: HTMLElement; view?: EditorView; mtime?: number; saved: string; dirty: boolean; /** the file's line ending, kept on save (the editor works with \n) */ eol?: '\n' | '\r\n'; kind: 'text' | 'image' | 'binary' | 'large'; timer?: number; base?: string | null; baseAt?: number; gitTimer?: number }

// ---- Git change markers in the gutter (added / modified / deleted lines vs. the last commit) ----
class GitMark extends GutterMarker {
  constructor(readonly kind: 'add' | 'mod' | 'del') { super() }
  eq(o: GitMark): boolean { return o.kind === this.kind }
  toDOM(): Node { const d = document.createElement('div'); d.className = `git-m git-${this.kind}`; d.title = this.kind === 'add' ? 'Added since the last commit' : this.kind === 'mod' ? 'Changed since the last commit' : 'Lines deleted here'; return d }
}
const MARK = { add: new GitMark('add'), mod: new GitMark('mod'), del: new GitMark('del') }
const setGit = StateEffect.define<RangeSet<GutterMarker>>()
const gitField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(v, tr) { for (const e of tr.effects) if (e.is(setGit)) return e.value; return tr.docChanged ? v.map(tr.changes) : v },
})
const gitGutter: Extension = [gitField, gutter({ class: 'cm-git-gutter', markers: (v) => v.state.field(gitField) })]

/** Which lines of `doc` are added / modified, and where lines were deleted, compared with `base`. */
export function gitMarks(base: string, doc: string): Array<{ line: number; kind: 'add' | 'mod' | 'del' }> {
  const d = diffLines(base, doc)
  if (!d) return []
  const out: Array<{ line: number; kind: 'add' | 'mod' | 'del' }> = []
  let line = 1
  for (let i = 0; i < d.length;) {
    if (d[i].t === ' ') { line++; i++; continue }
    let dels = 0, adds = 0
    const start = line
    while (i < d.length && d[i].t !== ' ') { if (d[i].t === '-') dels++; else { adds++; line++ } i++ }
    if (adds) for (let k = 0; k < adds; k++) out.push({ line: start + k, kind: dels ? 'mod' : 'add' })
    else out.push({ line: Math.max(1, start), kind: 'del' })
  }
  return out
}

const IMG = /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i
export function langFor(path: string): Extension {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (['js', 'mjs', 'cjs', 'jsx'].includes(ext)) return javascript({ jsx: ext === 'jsx' })
  if (['ts', 'mts', 'cts', 'tsx'].includes(ext)) return javascript({ typescript: true, jsx: ext === 'tsx' })
  if (['html', 'htm', 'vue', 'svelte'].includes(ext)) return html()
  if (['css', 'scss', 'less'].includes(ext)) return css()
  if (['json', 'webmanifest'].includes(ext)) return json()
  if (['md', 'markdown'].includes(ext)) return mdLang()
  if (ext === 'php') return php()
  if (ext === 'py') return python()
  return []
}
export function fileIcon(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const m: Record<string, string> = { ts: '🟦', tsx: '🟦', js: '🟨', mjs: '🟨', json: '🧾', md: '📝', html: '🌐', htm: '🌐', css: '🎨', scss: '🎨', php: '🐘', py: '🐍', png: '🖼', jpg: '🖼', jpeg: '🖼', webp: '🖼', svg: '🖼', gif: '🖼', sql: '🗃', sh: '⚙', ps1: '⚙', yml: '⚙', yaml: '⚙', env: '🔒', txt: '📄' }
  return m[ext] ?? '📄'
}

export class FileEditors {
  private open = new Map<string, Open>()
  private wrap = new Compartment()
  private size = new Compartment()
  private tabs = new Compartment()
  private gutter = new Compartment()
  private look = new Compartment()
  private symTimer = 0

  constructor(private container: HTMLElement, private onState: () => void) {
    reg.on('prefs', () => this.applyPrefs())
    reg.on('theme', () => { for (const o of this.open.values()) o.view?.dispatch({ effects: this.look.reconfigure(isLightTheme() ? [] : oneDark) }) })
  }

  static key(project: string, path: string): string { return `${project}|file:${path}` }
  isDirty(project: string, path: string): boolean { return !!this.open.get(FileEditors.key(project, path))?.dirty }
  dirtyCount(): number { return [...this.open.values()].filter((o) => o.dirty).length }
  paneFor(project: string, path: string): HTMLElement | undefined { return this.open.get(FileEditors.key(project, path))?.pane }

  private extensions(o: Open): Extension[] {
    const p = prefs()
    return [
      gitGutter,
      this.gutter.of(p.lineNumbers ? [lineNumbers(), highlightActiveLineGutter(), foldGutter()] : []),
      history(), drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true), indentOnInput(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }), bracketMatching(), closeBrackets(), autocompletion(),
      rectangularSelection(), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(),
      keymap.of([
        { key: 'Mod-s', preventDefault: true, run: () => { void this.save(o.key); return true } },
        { key: 'Mod-i', preventDefault: true, run: () => { this.aiEdit(o.project, o.path); return true } },
        indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap,
      ]),
      this.look.of(isLightTheme() ? [] : oneDark),
      this.wrap.of(p.wordWrap ? EditorView.lineWrapping : []),
      this.size.of(EditorView.theme({ '&': { fontSize: `${p.fontSize}px`, height: '100%' }, '.cm-scroller': { fontFamily: "'Cascadia Code', Consolas, monospace" } })),
      this.tabs.of([EditorState.tabSize.of(p.tabSize), indentUnit.of(' '.repeat(p.tabSize))]),
      langFor(o.path),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet && !u.docChanged) reg.emit('cursor')
        if (!u.docChanged) return
        clearTimeout(this.symTimer); this.symTimer = window.setTimeout(() => reg.emit('doc:changed', { project: o.project, path: o.path }), 600)
        const dirty = u.state.doc.toString() !== o.saved
        if (dirty !== o.dirty) { o.dirty = dirty; this.onState() }
        clearTimeout(o.gitTimer); o.gitTimer = window.setTimeout(() => this.paintGit(o), 400)
        if (dirty && prefs().autoSave === 'afterDelay') { clearTimeout(o.timer); o.timer = window.setTimeout(() => void this.save(o.key), 1200) }
      }),
    ]
  }

  private applyPrefs(): void {
    const p = prefs()
    for (const o of this.open.values()) {
      o.view?.dispatch({ effects: [
        this.wrap.reconfigure(p.wordWrap ? EditorView.lineWrapping : []),
        this.size.reconfigure(EditorView.theme({ '&': { fontSize: `${p.fontSize}px`, height: '100%' }, '.cm-scroller': { fontFamily: "'Cascadia Code', Consolas, monospace" } })),
        this.tabs.reconfigure([EditorState.tabSize.of(p.tabSize), indentUnit.of(' '.repeat(p.tabSize))]),
        this.gutter.reconfigure(p.lineNumbers ? [lineNumbers(), highlightActiveLineGutter(), foldGutter()] : []),
      ] })
    }
  }

  /** Show a file (opening it if needed). Returns its pane. */
  async show(project: string, path: string, line?: number, col?: number): Promise<HTMLElement> {
    const key = FileEditors.key(project, path)
    let o = this.open.get(key)
    if (!o) {
      const pane = document.createElement('section')
      pane.className = 'tab-pane file-pane'
      pane.dataset.key = key
      pane.innerHTML = '<div class="wb-empty">Opening…</div>'
      this.container.append(pane)
      o = { key, project, path, pane, saved: '', dirty: false, kind: 'text' }
      this.open.set(key, o)
      await this.load(o)
    }
    else if (o.view && Date.now() - (o.baseAt ?? 0) > 20_000) void this.loadBase(o) // a commit may have happened meanwhile
    if (line && o.view) {
      const ln = o.view.state.doc.line(Math.min(Math.max(1, line), o.view.state.doc.lines))
      // with a column: put the cursor there; without: select the line so it is easy to spot
      const sel = col ? { anchor: Math.min(ln.to, ln.from + Math.max(0, col - 1)) } : { anchor: ln.from, head: ln.to }
      o.view.dispatch({ selection: sel, effects: EditorView.scrollIntoView(ln.from, { y: 'center' }) })
    }
    setTimeout(() => o!.view?.focus(), 30)
    return o.pane
  }

  private async load(o: Open): Promise<void> {
    const enc = encodeURIComponent
    if (IMG.test(o.path)) {
      o.kind = 'image'
      o.pane.innerHTML = `<div class="img-preview"><img src="${apiBase}/api/projects/${enc(o.project)}/raw?path=${enc(o.path)}&t=${Date.now()}" alt="${esc(o.path)}"><div class="wb-note">${esc(o.path)}</div></div>`
      return
    }
    try {
      const f = await api<{ content: string; mtime: number; binary?: boolean; tooLarge?: boolean; size: number }>(`/api/projects/${enc(o.project)}/file?path=${enc(o.path)}`)
      if (f.binary || f.tooLarge) {
        o.kind = f.binary ? 'binary' : 'large'
        o.pane.innerHTML = `<div class="wb-empty">${f.binary ? 'This file is binary and cannot be shown as text.' : `This file is too large to open here (${(f.size / 1048576).toFixed(1)} MB).`}</div>`
        return
      }
      o.eol = f.content.includes('\r\n') ? '\r\n' : '\n'
      const text = f.content.replace(/\r\n/g, '\n') // CodeMirror stores \n; compare and save against that
      o.saved = text; o.mtime = f.mtime; o.dirty = false
      o.pane.innerHTML = '<div class="cm-host"></div>'
      o.view = new EditorView({ state: EditorState.create({ doc: text, extensions: this.extensions(o) }), parent: o.pane.querySelector('.cm-host')! })
      void this.loadBase(o)
    } catch (e) { o.pane.innerHTML = `<div class="wb-empty">${esc((e as Error).message)}</div>` }
  }

  private async loadBase(o: Open): Promise<void> {
    o.baseAt = Date.now()
    try {
      const r = await api<{ tracked: boolean; content?: string }>(`/api/projects/${encodeURIComponent(o.project)}/git-base?path=${encodeURIComponent(o.path)}`)
      o.base = r.tracked ? (r.content ?? '').replace(/\r\n/g, '\n') : null
    } catch { o.base = null }
    this.paintGit(o)
  }
  private paintGit(o: Open): void {
    const v = o.view
    if (!v) return
    const b = new RangeSetBuilder<GutterMarker>()
    if (o.base !== null && o.base !== undefined) {
      const doc = v.state.doc
      let last = 0
      for (const m of gitMarks(o.base, doc.toString())) {
        if (m.line > doc.lines || m.line <= last) continue
        last = m.line
        const pos = doc.line(m.line).from
        b.add(pos, pos, MARK[m.kind])
      }
    }
    v.dispatch({ effects: setGit.of(b.finish()) })
  }

  /** Format the file with Prettier (on the server). Returns false when there is no formatter for it. */
  async format(project: string, path: string, quiet = false): Promise<boolean> {
    const o = this.open.get(FileEditors.key(project, path))
    const v = o?.view
    if (!o || !v) return false
    const before = v.state.doc.toString()
    try {
      const r = await api<{ content: string }>('/api/format', { path, content: before, tabSize: prefs().tabSize })
      if (v.state.doc.toString() !== before) return false // typed meanwhile
      if (r.content === before) { if (!quiet) notify('Already formatted', 'info', { source: 'Format' }); return true }
      const head = Math.min(v.state.selection.main.head, r.content.length)
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: r.content }, selection: { anchor: head } })
      return true
    } catch (e) { if (!quiet) notify((e as Error).message, 'warn', { source: 'Format' }); return false }
  }

  async save(key: string, force = false): Promise<boolean> {
    const o = this.open.get(key)
    if (!o?.view) return false
    if (prefs().formatOnSave && !force) await this.format(o.project, o.path, true)
    const content = o.view.state.doc.toString()
    try {
      const onDisk = o.eol === '\r\n' ? content.replace(/\n/g, '\r\n') : content // keep the file's CRLF / LF
      const r = await api<{ mtime: number }>(`/api/projects/${encodeURIComponent(o.project)}/file`, { path: o.path, content: onDisk, mtime: o.mtime, force })
      o.mtime = r.mtime; o.saved = content; o.dirty = o.view.state.doc.toString() !== content
      this.onState()
      reg.emit('fileSaved', { project: o.project, path: o.path })
      return true
    } catch (e) {
      const msg = (e as Error).message
      if (/changed on disk/.test(msg)) {
        notify(`${o.path} changed on disk since you opened it.`, 'warn', { source: 'Editor', actions: [
          { title: 'Overwrite', run: () => void this.save(key, true) },
          { title: 'Reload from disk', run: () => void this.revert(key) },
        ] })
      } else notify(`Could not save ${o.path}: ${msg}`, 'error', { source: 'Editor' })
      return false
    }
  }
  async saveAll(): Promise<void> { for (const o of this.open.values()) if (o.dirty) await this.save(o.key) }
  async revert(key: string): Promise<void> {
    const o = this.open.get(key)
    if (!o) return
    o.view?.destroy(); o.view = undefined
    await this.load(o); this.onState()
  }
  /** Close a file tab; asks first when it has unsaved changes. Returns false when the user keeps it. */
  close(project: string, path: string): boolean {
    const key = FileEditors.key(project, path)
    const o = this.open.get(key)
    if (!o) return true
    if (o.dirty && !confirm(`${path} has unsaved changes. Close without saving?`)) return false
    o.view?.destroy(); o.pane.remove(); this.open.delete(key); this.onState()
    return true
  }
  /** An agent or a plugin wrote a file that is open and unchanged here: reload it. */
  async refreshIfClean(project: string, path: string): Promise<void> {
    const o = this.open.get(FileEditors.key(project, path))
    if (o && !o.dirty) await this.revert(o.key)
  }
  /** Path renamed / deleted in the explorer: drop or re-key open tabs. */
  forget(project: string, path: string): void {
    for (const o of [...this.open.values()]) if (o.project === project && (o.path === path || o.path.startsWith(path + '/'))) { o.view?.destroy(); o.pane.remove(); this.open.delete(o.key) }
    this.onState()
  }
  /** The selected text (or, with nothing selected, the whole file) and where it is. */
  selection(project: string, path: string, wholeIfEmpty = true): { code: string; from: number; to: number; line1: number; line2: number; empty: boolean } | null {
    const v = this.open.get(FileEditors.key(project, path))?.view
    if (!v) return null
    const s = v.state.selection.main
    const empty = s.empty
    const from = empty && wholeIfEmpty ? 0 : s.from, to = empty && wholeIfEmpty ? v.state.doc.length : s.to
    return { code: v.state.sliceDoc(from, to), from, to, line1: v.state.doc.lineAt(from).number, line2: v.state.doc.lineAt(to).number, empty }
  }

  /** Functions, classes, headings… of a file, found by simple patterns (no language server). */
  symbols(project: string, path: string): Array<{ name: string; kind: string; line: number; depth: number }> {
    const v = this.open.get(FileEditors.key(project, path))?.view
    if (!v) return []
    const ext = path.split('.').pop()?.toLowerCase() ?? ''
    const out: Array<{ name: string; kind: string; line: number; depth: number }> = []
    const doc = v.state.doc
    const skip = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'else', 'new', 'await', 'typeof', 'super'])
    for (let i = 1; i <= doc.lines && out.length < 400; i++) {
      const l = doc.line(i).text
      const indent = (/^\s*/.exec(l)?.[0].length ?? 0)
      let m: RegExpExecArray | null
      if (ext === 'md' || ext === 'markdown') {
        if ((m = /^(#{1,6})\s+(.+)/.exec(l))) out.push({ name: m[2].trim(), kind: 'H' + m[1].length, line: i, depth: m[1].length - 1 })
      } else if (ext === 'json' || ext === 'webmanifest') {
        if ((m = /^(\s*)"([^"]+)"\s*:/.exec(l)) && m[1].length <= 4) out.push({ name: m[2], kind: 'type', line: i, depth: Math.max(0, Math.floor(m[1].length / 2) - 1) })
      } else if (ext === 'py') {
        if ((m = /^(\s*)(def|class)\s+(\w+)/.exec(l))) out.push({ name: m[3], kind: m[2] === 'class' ? 'class' : 'fn', line: i, depth: Math.floor(m[1].length / 4) })
      } else if (ext === 'css' || ext === 'scss' || ext === 'less') {
        if ((m = /^([^\s{}@/][^{]*?)\s*\{/.exec(l))) out.push({ name: m[1].slice(0, 80), kind: 'sel', line: i, depth: 0 })
        else if ((m = /^(@media[^{]*)\{/.exec(l))) out.push({ name: m[1].trim(), kind: '@', line: i, depth: 0 })
      } else {
        if ((m = /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+|final\s+)?(class|interface|enum|trait)\s+(\w+)/.exec(l))) out.push({ name: m[2], kind: m[1] === 'class' ? 'class' : m[1], line: i, depth: indent ? 1 : 0 })
        else if ((m = /^\s*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|protected\s+|static\s+)*(?:async\s+)?function\s*\*?\s*(\w+)/.exec(l))) out.push({ name: m[1], kind: 'fn', line: i, depth: indent ? 1 : 0 })
        else if ((m = /^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>/.exec(l))) out.push({ name: m[1], kind: 'fn', line: i, depth: indent ? 1 : 0 })
        else if ((m = /^\s*(?:export\s+)?type\s+(\w+)\s*=/.exec(l))) out.push({ name: m[1], kind: 'type', line: i, depth: 0 })
        else if (indent > 0 && indent <= 4 && (m = /^\s+(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|async\s+|get\s+|set\s+)*(\w+)\s*(?:<[^>]*>)?\([^)]*\)?\s*(?::\s*[^{=]+)?\{\s*$/.exec(l)) && !skip.has(m[1])) out.push({ name: m[1], kind: 'method', line: i, depth: 1 })
      }
    }
    return out
  }

  /** Markdown files: show a live preview next to the code. */
  togglePreview(project: string, path: string, render: (src: string) => string): boolean {
    const o = this.open.get(FileEditors.key(project, path))
    if (!o?.view) return false
    let pv = o.pane.querySelector<HTMLElement>('.md-preview')
    if (pv) { pv.remove(); o.pane.classList.remove('split'); return false }
    pv = document.createElement('div')
    pv.className = 'md-preview md'
    o.pane.append(pv)
    o.pane.classList.add('split')
    const draw = () => { if (pv!.isConnected && o.view) pv!.innerHTML = render(o.view.state.doc.toString()) }
    draw()
    let t = 0
    o.view.dom.addEventListener('keyup', () => { clearTimeout(t); t = window.setTimeout(draw, 250) })
    return true
  }

  /** Ctrl+I: ask the AI to rewrite the selection (or write code at the cursor), then accept or reject the change. */
  aiEdit(project: string, path: string): void {
    const o = this.open.get(FileEditors.key(project, path))
    const v = o?.view
    if (!o || !v) return
    o.pane.querySelector('.ai-box')?.remove()
    const sel = v.state.selection.main
    const from = sel.from, to = sel.to
    const original = v.state.sliceDoc(from, to)
    const box = document.createElement('div')
    box.className = 'ai-box'
    const coords = v.coordsAtPos(from)
    const paneTop = o.pane.getBoundingClientRect().top
    box.style.top = `${Math.max(6, Math.min((coords?.top ?? paneTop + 40) - paneTop + 22, o.pane.clientHeight - 160))}px`
    box.innerHTML = `<div class="ai-row"><span class="ai-ic">✨</span><input class="ai-in" placeholder="${sel.empty ? 'Describe the code to insert here' : `Edit the ${v.state.doc.lineAt(to).number - v.state.doc.lineAt(from).number + 1} selected line(s): what should change?`}" spellcheck="false">
      <button class="sb-btn primary ai-go">Generate</button><button class="sb-btn ai-x" title="Close (Esc)">×</button></div><div class="ai-out"></div>`
    o.pane.append(box)
    const input = box.querySelector<HTMLInputElement>('.ai-in')!
    const outEl = box.querySelector<HTMLElement>('.ai-out')!
    let result: string | null = null
    let busy = false
    const close = () => { box.remove(); v.focus() }
    const accept = () => {
      if (result === null) return
      if (v.state.sliceDoc(from, to) !== original) { notify('The code changed while the AI was working; nothing was replaced.', 'warn', { source: 'AI' }); return }
      v.dispatch({ changes: { from, to, insert: result }, selection: { anchor: from, head: from + result.length } })
      notify('AI change applied — review it and save (Ctrl+S). Ctrl+Z undoes it.', 'info', { source: 'AI' })
      close()
    }
    const go = async () => {
      const instruction = input.value.trim()
      if (!instruction || busy) return
      busy = true; result = null
      outEl.innerHTML = '<div class="ai-wait"><span class="spin"></span> Thinking… (uses the project\'s AI)</div>'
      try {
        const r = await api<{ code: string }>(`/api/projects/${encodeURIComponent(project)}/ai/edit`, {
          path, code: original, instruction,
          before: v.state.sliceDoc(Math.max(0, from - 3000), from), after: v.state.sliceDoc(to, Math.min(v.state.doc.length, to + 2000)),
        })
        result = r.code
        const d = diffLines(original, result)
        const lines = d ? d.filter((x, i, a) => x.t !== ' ' || a.slice(Math.max(0, i - 2), i + 3).some((y) => y.t !== ' ')) : result.split('\n').map((s) => ({ t: '+' as const, s }))
        outEl.innerHTML = `<pre class="ai-diff">${lines.map((x) => `<span class="${x.t === '+' ? 'da' : x.t === '-' ? 'dd' : ''}">${x.t === ' ' ? ' ' : x.t} ${esc(x.s)}</span>`).join('\n') || '(no change)'}</pre>
          <div class="ai-acts"><button class="sb-btn primary ai-ok">Accept <kbd>Ctrl+Enter</kbd></button><button class="sb-btn ai-no">Reject <kbd>Esc</kbd></button><span class="tdim">Edit the request above and press Enter to try again.</span></div>`
        outEl.querySelector('.ai-ok')!.addEventListener('click', accept)
        outEl.querySelector('.ai-no')!.addEventListener('click', close)
      } catch (e) { outEl.innerHTML = `<div class="bad">${esc((e as Error).message)}</div>` }
      busy = false
      input.focus()
    }
    box.querySelector('.ai-go')!.addEventListener('click', () => void go())
    box.querySelector('.ai-x')!.addEventListener('click', close)
    box.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Escape') { e.preventDefault(); close() }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); accept() }
      else if (e.key === 'Enter' && (e.target as HTMLElement) === input) { e.preventDefault(); void go() }
    })
    input.focus()
  }

  cursorInfo(project: string, path: string): string {
    const v = this.open.get(FileEditors.key(project, path))?.view
    if (!v) return ''
    const pos = v.state.selection.main.head
    const l = v.state.doc.lineAt(pos)
    return `Ln ${l.number}, Col ${pos - l.from + 1}`
  }
}
