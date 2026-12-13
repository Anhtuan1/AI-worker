// dashboard/src/diff.ts
// Side-by-side compare editor (CodeMirror merge view): a file against HEAD, a kept version, or what an agent delivered.
// "Restore" writes the left side into the project file (the current file is kept in the file history first).
import { MergeView } from '@codemirror/merge'
import { EditorView, lineNumbers } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language'
import { oneDark } from '@codemirror/theme-one-dark'
import { api, esc } from './api.js'
import { reg, host, notify, isLightTheme, prefs } from './ext.js'
import { langFor } from './editor.js'

export interface CompareSide { label: string; content: string }
export interface CompareRequest {
  project: string
  path: string
  left: CompareSide
  right: CompareSide
  /** Offer "Restore": write the left side to the project file */
  restorable?: boolean
  /** Offer "Use this": write the right side to the project file (e.g. what an agent delivered) */
  takeRight?: boolean
}

let current: CompareRequest | null = null

/** Open the compare editor with two versions. */
export function openCompare(req: CompareRequest): void {
  current = req
  host.go(req.project, 'ext:core.diff')
  reg.emit('diff:show')
}

/** Compare the file on disk with another version of it (ref: HEAD, a commit hash, or local:<stamp>). */
export async function compareWithVersion(project: string, path: string, ref: string, label: string): Promise<void> {
  const enc = encodeURIComponent
  try {
    const [old, cur] = await Promise.all([
      api<{ content: string }>(`/api/projects/${enc(project)}/version?path=${enc(path)}&ref=${enc(ref)}`),
      api<{ content: string }>(`/api/projects/${enc(project)}/file?path=${enc(path)}`),
    ])
    openCompare({ project, path, left: { label, content: old.content }, right: { label: 'Working copy (on disk)', content: cur.content }, restorable: true })
  } catch (e) { notify((e as Error).message, 'warn', { source: 'Compare' }) }
}

/** Compare two committed versions (e.g. "abc123^" against "abc123"). A side where the file does not exist shows empty. */
export async function compareRefs(project: string, path: string, left: { ref: string; label: string; path?: string }, right: { ref: string; label: string }): Promise<void> {
  const enc = encodeURIComponent
  const get = (p: string, ref: string) => api<{ content: string }>(`/api/projects/${enc(project)}/version?path=${enc(p)}&ref=${enc(ref)}`).then((r) => r.content).catch(() => '')
  const [a, b] = await Promise.all([get(left.path ?? path, left.ref), get(path, right.ref)])
  openCompare({ project, path, left: { label: left.label, content: a }, right: { label: right.label, content: b } })
}

export function registerDiff(): void {
  reg.editor({
    id: 'core.diff', title: 'Compare', icon: '⇆',
    render(el) {
      let view: MergeView | null = null
      let collapse = true
      const write = async (content: string, what: string) => {
        if (!current) return
        if (!confirm(`${what}\n\nWrite this into ${current.project}/${current.path}? The current file is kept in the file history.`)) return
        try {
          await api(`/api/projects/${encodeURIComponent(current.project)}/file`, { path: current.path, content, force: true })
          notify(`${current.path} updated`, 'info', { source: 'Compare' })
          reg.emit('files:changed', { project: current.project, paths: [current.path] })
          reg.emit('fileSaved', { project: current.project, path: current.path })
        } catch (e) { notify((e as Error).message, 'error', { source: 'Compare' }) }
      }
      const draw = () => {
        view?.destroy(); view = null
        const c = current
        if (!c) { el.innerHTML = '<div class="wb-empty">Nothing to compare. Use Timeline in the Explorer, “Compare with HEAD”, or a run’s delivered file.</div>'; return }
        const same = c.left.content === c.right.content
        el.innerHTML = `<div class="cmp"><div class="cmp-h"><b>${esc(c.path.split('/').pop()!)}</b><span class="tdim">${esc(c.project)} › ${esc(c.path)}</span>
          <span class="cmp-acts">
            <label class="tdim"><input type="checkbox" data-collapse ${collapse ? 'checked' : ''}> hide unchanged</label>
            ${c.restorable ? '<button class="sb-btn" data-restore title="Write the left version into the file">↶ Restore left version</button>' : ''}
            ${c.takeRight ? '<button class="sb-btn primary" data-take title="Write the right version into the project file">Use right version</button>' : ''}
            <button class="sb-btn" data-open>Open file</button></span></div>
          <div class="cmp-labels"><span>◀ ${esc(c.left.label)}</span><span>${esc(c.right.label)} ▶</span></div>
          ${same ? '<div class="wb-note cmp-same">The two versions are identical.</div>' : ''}<div class="cmp-body"></div></div>`
        const ext = (ro: boolean) => [
          lineNumbers(), syntaxHighlighting(defaultHighlightStyle, { fallback: true }), langFor(c.path),
          isLightTheme() ? [] : oneDark, EditorView.editable.of(!ro), EditorState.readOnly.of(ro),
          EditorView.theme({ '&': { fontSize: `${prefs().fontSize}px` }, '.cm-scroller': { fontFamily: "'Cascadia Code', Consolas, monospace" } }),
        ]
        view = new MergeView({
          a: { doc: c.left.content, extensions: ext(true) },
          b: { doc: c.right.content, extensions: ext(true) },
          parent: el.querySelector('.cmp-body')!,
          collapseUnchanged: collapse ? { margin: 3, minSize: 6 } : undefined,
          gutter: true,
        })
      }
      el.addEventListener('click', (e) => {
        const t = e.target as HTMLElement
        if (!current) return
        if (t.closest('[data-restore]')) void write(current.left.content, `Restore “${current.left.label}”.`)
        else if (t.closest('[data-take]')) void write(current.right.content, `Use “${current.right.label}”.`)
        else if (t.closest('[data-open]')) host.openFile(current.project, current.path)
      })
      el.addEventListener('change', (e) => { if ((e.target as HTMLElement).matches('[data-collapse]')) { collapse = (e.target as HTMLInputElement).checked; draw() } })
      reg.on('diff:show', draw)
      reg.on('theme', draw)
      draw()
    },
  })
}
