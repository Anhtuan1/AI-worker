# AI-Worker extensions (plugins)

Extensions add features to the dashboard, like VS Code extensions: side bar views, editor tabs, panel tabs, commands (Ctrl+Shift+P), status bar items, color themes, and optional server routes.

## Install

Open the **Extensions** view (Ctrl+Shift+X):

- **Available**: the bundled extensions in this folder. Click **Install**.
- **⇩ Install from…**: a folder on this computer, a `.zip` URL, or a git URL (`https://github.com/user/repo`).

Installed extensions live in `~/.ai-worker/plugins/<id>/`, and their on/off state is kept in `~/.ai-worker/plugins.json`. Installing, enabling and removing work only from this computer.

> An extension runs with your rights on this computer. Its browser code can call any dashboard API, and its server part runs inside the AI-Worker server. Install only extensions you trust.

## Make one

A folder with a `plugin.json`:

```json
{
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0",
  "description": "Says hello",
  "author": "You",
  "icon": "👋",
  "main": "main.js",
  "server": "server.mjs"
}
```

- `id`: lower-case letters, digits, `.`, `_` and `-`.
- `main`: optional. A browser ES module.
- `server`: optional. A Node ES module.
- `contributes.themes`: optional. Color themes, with no code needed (see `theme-pack/`).

### Browser part (`main.js`)

```js
export function activate(api) {
  api.commands.register({ id: 'hi', title: 'Hello: Say Hi', run: () => api.notify('Hi!') })

  api.views.registerSidebar({
    id: 'side', title: 'Hello', icon: '👋', order: 20,
    render(el) { el.innerHTML = '<div class="sv">Hello from a plugin</div>' },
  })

  api.views.registerEditor({ id: 'page', title: 'Hello page', icon: '👋', render(el) { el.textContent = 'An editor tab' } })
  api.views.registerPanel({ id: 'log', title: 'HELLO', render(el) { el.textContent = 'A panel tab' } })

  const s = api.statusBar.add({ id: 'st', text: '👋 0', align: 'right', command: 'hello.hi' })
  api.events.on('queueFinished', (item) => s.update({ text: `👋 ${item.project}` }))
}

export function deactivate() { /* optional cleanup */ }
```

Everything a plugin registers is removed automatically when it is disabled or uninstalled.

**The `api` object:**

| | |
|---|---|
| `commands.register({id, title, key?, run})`, `commands.execute(id)` | Commands appear in the palette (Ctrl+Shift+P) and the shortcut list. |
| `views.registerSidebar({id, title, icon, order?, actions?, render(el)})` | Adds an activity bar icon and a side bar view. `icon` is an emoji or an `<svg>`. |
| `views.registerEditor({id, title, icon, render(el)})`, `views.openEditor(id, project?)` | An editor tab. |
| `views.registerPanel({id, title, render(el)})`, `views.showSidebar(id)`, `views.showPanel(id)` | A bottom panel tab, and showing your views. |
| `statusBar.add({id, text, tooltip?, align?, command?, onClick?})` | Returns `{update, remove}`. |
| `themes.register({id, label, type, vars, css?})` | `vars` are CSS variables (`--bg-deep`, `--accent`, …). |
| `notify(message, 'info' \| 'warn' \| 'error', actions?)` | A notification toast. |
| `workspace.projects()`, `currentProject()`, `openFile(project, path, line?)` | Projects and files. |
| `workspace.readFile`, `writeFile`, `search(project, q, {regex, caseSensitive, include})` | File access (writing works only from this computer). |
| `http(path, body?)` | Any dashboard API (`/api/...`). |
| `server(path, body?)` | This plugin's own server routes. |
| `events.on(name, fn)` | Built-in events are listed below. Your own events: `events.emit(name)` is heard as `<id>:<name>`. |
| `storage.get(key, default)`, `storage.set(key, value)` | Kept in this browser. |
| `navigate(project, tab)` | Open a view. |
| `ui.esc(text)` | Escape text for HTML. |
| `ui.quickPick(items, placeholder)` | Let the user pick from a list; resolves with the item `id`, or `null`. |
| `problems.set([{project, path, line, col, message, severity}])`, `problems.clear()` | Show your findings in the Problems panel; each one opens the file at its line. |

Built-in events: `route`, `queueFinished`, `fileSaved`, `doc:changed`, `problems`, `theme`, `prefs`, `plugins`, `toast`, `panel:show`, `terminal:done`.

A command's `key` (for example `Ctrl+Alt+H`) works as a shortcut.

The dashboard's CSS classes work in your views: `sv`, `sb-section`, `sb-sec-head`, `sb-empty`, `sb-btn`, `sb-btn primary`, `tree-row`, `tdim`, `wb-empty`, `md`.

### Server part (`server.mjs`)

```js
export function activate(ctx) {
  ctx.router.get('/hello', (req, res) => res.json({ projects: ctx.projects().map((p) => p.name) }))
}
```

- Routes are served at `/api/plugins/<id>/x/...`. The browser side calls them with `api.server('/hello')`.
- `ctx` also gives:
  - `resolve(project, relPath)`: a path inside a project.
  - `isLocal(req)`: guard routes that change things.
  - `dataDir`: a folder for this plugin's data.
  - `log(msg)`.
  - `broadcast(data)`: the browser receives it as the event `plugin:<id>`.

See `git/` for a full example: it has a server part, a side bar view, an editor tab, commands and a status bar item.

## Publish

To share an extension:

- Put the folder in a git repository, or zip it so that `plugin.json` is at the top or one folder down.
- Others install it with **⇩ Install from…**.

To list it in everyone's **Available** section, add an entry to `registry.json`:

```json
{ "id": "hello", "name": "Hello", "version": "1.0.0", "description": "…", "icon": "👋", "source": "https://github.com/you/aiw-hello" }
```
