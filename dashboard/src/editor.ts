// dashboard/src/editor.ts
// Code editor tabs (CodeMirror 6). Each open file gets its own pane and editor state; Ctrl+S saves
// (the server keeps the previous version), a changed-on-disk check protects work an agent did meanwhile.
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection, crosshairCursor, dropCursor } from '@codemirror/view'
import { EditorState, Compartment, type Extension } from '@codemirror/state'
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
import { notify, prefs, reg, isLightTheme } from './ext.js'

interface Open { key: string; project: string; path: string; pane: HTMLElement; view?: EditorView; mtime?: number; saved: string; dirty: boolean; kind: 'text' | 'image' | 'binary' | 'large'; timer?: number }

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
      this.gutter.of(p.lineNumbers ? [lineNumbers(), highlightActiveLineGutter(), foldGutter()] : []),
      history(), drawSelection(), dropCursor(), EditorState.allowMultipleSelections.of(true), indentOnInput(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }), bracketMatching(), closeBrackets(), autocompletion(),
      rectangularSelection(), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(),
      keymap.of([
        { key: 'Mod-s', preventDefault: true, run: () => { void this.save(o.key); return true } },
        indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap,
      ]),
      this.look.of(isLightTheme() ? [] : oneDark),
      this.wrap.of(p.wordWrap ? EditorView.lineWrapping : []),
      this.size.of(EditorView.theme({ '&': { fontSize: `${p.fontSize}px`, height: '100%' }, '.cm-scroller': { fontFamily: "'Cascadia Code', Consolas, monospace" } })),
      this.tabs.of([EditorState.tabSize.of(p.tabSize), indentUnit.of(' '.repeat(p.tabSize))]),
      langFor(o.path),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return
        const dirty = u.state.doc.toString() !== o.saved
        if (dirty !== o.dirty) { o.dirty = dirty; this.onState() }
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
  async show(project: string, path: string, line?: number): Promise<HTMLElement> {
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
    if (line && o.view) {
      const ln = o.view.state.doc.line(Math.min(Math.max(1, line), o.view.state.doc.lines))
      o.view.dispatch({ selection: { anchor: ln.from, head: ln.to }, effects: EditorView.scrollIntoView(ln.from, { y: 'center' }) })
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
      o.saved = f.content; o.mtime = f.mtime; o.dirty = false
      o.pane.innerHTML = '<div class="cm-host"></div>'
      o.view = new EditorView({ state: EditorState.create({ doc: f.content, extensions: this.extensions(o) }), parent: o.pane.querySelector('.cm-host')! })
    } catch (e) { o.pane.innerHTML = `<div class="wb-empty">${esc((e as Error).message)}</div>` }
  }

  async save(key: string, force = false): Promise<boolean> {
    const o = this.open.get(key)
    if (!o?.view) return false
    const content = o.view.state.doc.toString()
    try {
      const r = await api<{ mtime: number }>(`/api/projects/${encodeURIComponent(o.project)}/file`, { path: o.path, content, mtime: o.mtime, force })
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
  cursorInfo(project: string, path: string): string {
    const v = this.open.get(FileEditors.key(project, path))?.view
    if (!v) return ''
    const pos = v.state.selection.main.head
    const l = v.state.doc.lineAt(pos)
    return `Ln ${l.number}, Col ${pos - l.from + 1}`
  }
}
