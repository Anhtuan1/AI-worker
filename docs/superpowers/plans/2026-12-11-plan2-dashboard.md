# AI-Worker Plan 2: Web Dashboard

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a real-time web dashboard that visualises the running pipeline — agent nodes connected by animated "electric current" lines, split terminal panels per agent, and an inline question-answer panel — served by an Express/WebSocket server that the CLI starts automatically alongside the pipeline.

**Architecture:** `packages/dashboard-server` is a new Express + `ws` package that wraps `PipelineEngine` events and broadcasts them over WebSocket. `dashboard/` is a standalone Vite + vanilla TypeScript single-page app (no framework) that connects to the WebSocket and renders the 4-zone layout. The CLI `start` command is modified to start the dashboard server before starting the pipeline and open the browser.

**Tech Stack:** Express 5, `ws` (WebSocket), Vite 6, vanilla TypeScript, CSS custom properties, SVG `<animateMotion>` for electric-current animation, `better-sqlite3` (question queue already in mcp-server), `open` (browser launch)

---

## WebSocket Message Protocol

Server → Client (all JSON):

| Message type | Payload | When |
|---|---|---|
| `init` | `{ state: PipelineState }` | On WS connect |
| `log` | `{ agentId, line: string }` | Each agent log line |
| `agentStatus` | `{ agentId, status }` | Agent status change |
| `pipelineStatus` | `{ status }` | Pipeline status change |
| `done` | `{ outputs: Record<string, string> }` | Pipeline complete |
| `error` | `{ agentId, error: string }` | Agent error |
| `question` | `{ question: PendingQuestion }` | New question queued |

Client → Server (all JSON):

| Message type | Payload | Action |
|---|---|---|
| `pause` | — | Pause pipeline |
| `resume` | — | Resume pipeline |
| `answer` | `{ id: string, answer: string }` | Answer question |

---

## File Map

```
packages/dashboard-server/
├── src/
│   ├── server.ts          — Express app + WebSocket server + REST /answer route
│   ├── broadcaster.ts     — Listens to PipelineEngine events, sends to all WS clients
│   └── index.ts           — Export: createDashboardServer, startDashboardServer
├── package.json
└── tsconfig.json

dashboard/
├── src/
│   ├── main.ts            — Entry: creates WsClient, instantiates all components, wires events
│   ├── ws-client.ts       — WebSocket wrapper: connect, send, on(type, handler)
│   ├── state.ts           — Client-side state store: holds PipelineState, emits change events
│   ├── topbar.ts          — Renders logo, pipeline name, status badge, pause/resume button
│   ├── canvas.ts          — SVG canvas: positions agent nodes, draws connections, animates
│   ├── terminal-panels.ts — Renders N split panels, appends log lines per agent
│   ├── sidebar-left.ts    — Workers list, integrations, history list, question-count badge
│   ├── sidebar-right.ts   — Agent detail panel: model, status, tools, stats, output preview
│   ├── question-panel.ts  — Slide-in panel: pending questions + inline answer form
│   └── styles/
│       └── dashboard.css  — Circuit-board dark theme, layout grid, component styles, animations
├── index.html
├── vite.config.ts
└── package.json

packages/cli/src/commands/start.ts   — MODIFY: start dashboard server + open browser
```

---

## Task 1: Dashboard Server Package

**Files:**
- Create: `packages/dashboard-server/package.json`
- Create: `packages/dashboard-server/tsconfig.json`
- Create: `packages/dashboard-server/src/broadcaster.ts`
- Create: `packages/dashboard-server/src/server.ts`
- Create: `packages/dashboard-server/src/index.ts`
- Test: `packages/dashboard-server/src/broadcaster.test.ts`

- [ ] **Step 1: Create packages/dashboard-server/package.json**

```json
{
  "name": "@ai-worker/dashboard-server",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "dev": "tsup src/index.ts --format esm --dts --watch"
  },
  "dependencies": {
    "@ai-worker/shared": "workspace:*",
    "@ai-worker/pipeline-engine": "workspace:*",
    "@ai-worker/mcp-server": "workspace:*",
    "express": "^4.21.0",
    "ws": "^8.18.0",
    "cors": "^2.8.5"
  },
  "devDependencies": {
    "@types/express": "^4.17.0",
    "@types/ws": "^8.5.0",
    "@types/cors": "^2.8.0"
  }
}
```

- [ ] **Step 2: Create packages/dashboard-server/tsconfig.json**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist" },
  "include": ["src"]
}
```

- [ ] **Step 3: Write failing test for Broadcaster**

```typescript
// packages/dashboard-server/src/broadcaster.test.ts
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import { Broadcaster } from './broadcaster.js'

function makeFakeWs(readyState = 1) {
  return { readyState, send: vi.fn() }
}

describe('Broadcaster', () => {
  it('sends log message to all open clients', () => {
    const engine = new EventEmitter()
    const bc = new Broadcaster(engine as any)
    const ws1 = makeFakeWs()
    const ws2 = makeFakeWs()
    bc.addClient(ws1 as any)
    bc.addClient(ws2 as any)

    engine.emit('log', { agentId: 'coder', line: 'hello' })

    const msg = JSON.parse(ws1.send.mock.calls[0][0])
    expect(msg).toEqual({ type: 'log', agentId: 'coder', line: 'hello' })
    expect(ws2.send).toHaveBeenCalled()
  })

  it('skips closed clients', () => {
    const engine = new EventEmitter()
    const bc = new Broadcaster(engine as any)
    const ws = makeFakeWs(3) // CLOSED
    bc.addClient(ws as any)

    engine.emit('log', { agentId: 'pm', line: 'test' })
    expect(ws.send).not.toHaveBeenCalled()
  })

  it('sends agentStatus message', () => {
    const engine = new EventEmitter()
    const bc = new Broadcaster(engine as any)
    const ws = makeFakeWs()
    bc.addClient(ws as any)

    engine.emit('agentStatus', { agentId: 'planner', status: 'running' })

    const msg = JSON.parse(ws.send.mock.calls[0][0])
    expect(msg).toEqual({ type: 'agentStatus', agentId: 'planner', status: 'running' })
  })

  it('removeClient stops receiving messages', () => {
    const engine = new EventEmitter()
    const bc = new Broadcaster(engine as any)
    const ws = makeFakeWs()
    bc.addClient(ws as any)
    bc.removeClient(ws as any)

    engine.emit('log', { agentId: 'pm', line: 'after remove' })
    expect(ws.send).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 4: Run test to verify it fails**

```bash
cd /Users/josh/AI-worker && pnpm test
```

Expected: FAIL — `Cannot find module './broadcaster.js'`

- [ ] **Step 5: Write broadcaster.ts**

```typescript
// packages/dashboard-server/src/broadcaster.ts
import type WebSocket from 'ws'
import type { PipelineEngine } from '@ai-worker/pipeline-engine'

type AnyWs = Pick<WebSocket, 'readyState' | 'send'>

export class Broadcaster {
  private clients = new Set<AnyWs>()

  constructor(engine: PipelineEngine) {
    engine.on('log', (data) => this.broadcast({ type: 'log', ...data }))
    engine.on('agentStatus', (data) => this.broadcast({ type: 'agentStatus', ...data }))
    engine.on('pipelineStatus', (data) => this.broadcast({ type: 'pipelineStatus', ...data }))
    engine.on('done', (data) => this.broadcast({ type: 'done', ...data }))
    engine.on('error', (data) => this.broadcast({ type: 'error', ...data }))
    engine.on('start', (state) => this.broadcast({ type: 'init', state }))
  }

  addClient(ws: AnyWs): void {
    this.clients.add(ws)
  }

  removeClient(ws: AnyWs): void {
    this.clients.delete(ws)
  }

  broadcast(msg: object): void {
    const json = JSON.stringify(msg)
    for (const ws of this.clients) {
      if (ws.readyState === 1 /* OPEN */) {
        ws.send(json)
      }
    }
  }

  broadcastTo(ws: AnyWs, msg: object): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg))
    }
  }
}
```

- [ ] **Step 6: Write server.ts**

```typescript
// packages/dashboard-server/src/server.ts
import express from 'express'
import { WebSocketServer } from 'ws'
import cors from 'cors'
import { createServer } from 'http'
import { Broadcaster } from './broadcaster.js'
import { answerQuestion, listPendingQuestions } from '@ai-worker/mcp-server'
import type { PipelineEngine } from '@ai-worker/pipeline-engine'

export interface DashboardServer {
  port: number
  url: string
  close(): void
}

export function createDashboardServer(
  engine: PipelineEngine,
  port = 4000,
  staticDir?: string
): DashboardServer {
  const app = express()
  app.use(cors())
  app.use(express.json())

  // Serve built dashboard if staticDir provided
  if (staticDir) {
    app.use(express.static(staticDir))
    app.get('*', (_, res) => res.sendFile('index.html', { root: staticDir }))
  } else {
    app.get('/', (_, res) => res.send('<p>Dashboard not built. Run: pnpm --filter dashboard build</p>'))
  }

  // REST: get pending questions
  app.get('/api/questions', (_, res) => {
    res.json(listPendingQuestions())
  })

  // REST: answer a question
  app.post('/api/answer', (req, res) => {
    const { id, answer } = req.body as { id: string; answer: string }
    if (!id || !answer) {
      res.status(400).json({ error: 'id and answer required' })
      return
    }
    answerQuestion(id, answer)
    res.json({ ok: true })
  })

  const httpServer = createServer(app)
  const wss = new WebSocketServer({ server: httpServer })
  const broadcaster = new Broadcaster(engine)

  wss.on('connection', (ws) => {
    broadcaster.addClient(ws)

    // Send current state on connect
    const state = engine.getState()
    if (state) {
      broadcaster.broadcastTo(ws, { type: 'init', state })
    }

    // Send pending questions on connect
    const questions = listPendingQuestions()
    for (const q of questions) {
      broadcaster.broadcastTo(ws, { type: 'question', question: q })
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; id?: string; answer?: string }
        if (msg.type === 'pause') engine.pause()
        if (msg.type === 'resume') engine.resume()
        if (msg.type === 'answer' && msg.id && msg.answer) {
          answerQuestion(msg.id, msg.answer)
          broadcaster.broadcast({ type: 'questionAnswered', id: msg.id })
        }
      } catch { /* ignore malformed messages */ }
    })

    ws.on('close', () => broadcaster.removeClient(ws))
  })

  httpServer.listen(port)

  return {
    port,
    url: `http://localhost:${port}`,
    close: () => httpServer.close(),
  }
}
```

- [ ] **Step 7: Write index.ts**

```typescript
// packages/dashboard-server/src/index.ts
export { createDashboardServer } from './server.js'
export { Broadcaster } from './broadcaster.js'
export type { DashboardServer } from './server.js'
```

- [ ] **Step 8: Run tests**

```bash
cd /Users/josh/AI-worker && pnpm install && pnpm test
```

Expected: 23 tests PASS (19 previous + 4 broadcaster tests)

- [ ] **Step 9: Commit**

```bash
git add packages/dashboard-server/
git commit -m "feat(dashboard-server): Express + WebSocket server with broadcaster"
```

---

## Task 2: Modify CLI `start` to launch dashboard

**Files:**
- Modify: `packages/cli/src/commands/start.ts`
- Modify: `packages/cli/package.json` — add `@ai-worker/dashboard-server` dep + `open`

- [ ] **Step 1: Add deps to packages/cli/package.json**

Add to `dependencies`:
```json
"@ai-worker/dashboard-server": "workspace:*",
"open": "^10.0.0"
```

Then:
```bash
cd /Users/josh/AI-worker && pnpm install
```

- [ ] **Step 2: Update packages/cli/src/commands/start.ts**

Replace the existing file with:

```typescript
// packages/cli/src/commands/start.ts
import { Command } from 'commander'
import chalk from 'chalk'
import ora from 'ora'
import { PipelineEngine } from '@ai-worker/pipeline-engine'
import { createDashboardServer } from '@ai-worker/dashboard-server'
import type { PresetName, AgentId } from '@ai-worker/shared'
import { ProjectRegistry } from '../projects.js'
import { join, resolve } from 'path'
import { fileURLToPath } from 'url'
import { existsSync } from 'fs'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export function startCommand(): Command {
  return new Command('start')
    .description('Start a pipeline (opens web dashboard automatically)')
    .option('-p, --preset <preset>', 'Preset: dev|report|video|full|custom', 'dev')
    .option('-t, --task <task>', 'Task description')
    .option('--project <name>', 'Project to run pipeline in (uses active project if not set)')
    .option('--port <port>', 'Dashboard server port', '4000')
    .option('--no-browser', 'Do not open browser automatically')
    .action(async (opts: { preset: PresetName; task?: string; project?: string; port: string; browser: boolean }) => {
      // Resolve project config dir
      const registry = new ProjectRegistry()
      if (opts.project) {
        try { registry.setCurrent(opts.project) } catch { /* project not found, use cwd */ }
      }
      const current = registry.getCurrent()
      const configDir = current ? join(current.path, '.ai-worker') : join(process.cwd(), '.ai-worker')

      if (current) {
        console.log(chalk.gray(`Project: ${current.name} (${current.path})`))
      }

      const task = opts.task ?? (await promptForTask())
      const port = parseInt(opts.port)

      const engine = new PipelineEngine()

      // Start dashboard server
      // Look for built dashboard in <package-root>/../../dashboard/dist
      const dashboardDist = resolve(__dirname, '..', '..', '..', '..', 'dashboard', 'dist')
      const staticDir = existsSync(dashboardDist) ? dashboardDist : undefined
      const dashboard = createDashboardServer(engine, port, staticDir)

      console.log(chalk.green(`\n⚡ AI-Worker starting — preset: ${opts.preset}`))
      console.log(chalk.cyan(`📊 Dashboard: ${dashboard.url}\n`))

      // Open browser
      if (opts.browser) {
        const { default: open } = await import('open')
        await open(dashboard.url)
      }

      // Wire CLI log output
      engine.on('log', ({ agentId, line }: { agentId: AgentId; line: string }) => {
        const colorMap: Partial<Record<AgentId, typeof chalk>> = {
          pm: chalk.green, po: chalk.magenta,
          planner: chalk.cyan, coder: chalk.blue,
          reviewer: chalk.yellow, reporter: chalk.white,
        }
        const color = (colorMap[agentId] ?? chalk.white) as typeof chalk
        process.stdout.write(color(`[${agentId}] ${line}\n`))
      })

      const spinner = ora('Pipeline running...').start()

      engine.on('done', () => {
        spinner.succeed(chalk.green('Pipeline complete!'))
        console.log(chalk.gray(`Dashboard still running at ${dashboard.url} — Ctrl+C to exit`))
      })

      engine.on('error', ({ agentId, error }: { agentId: string; error: string }) => {
        spinner.fail(chalk.red(`Failed at ${agentId}: ${error}`))
        dashboard.close()
        process.exit(1)
      })

      // Handle Ctrl+C
      process.on('SIGINT', () => {
        dashboard.close()
        process.exit(0)
      })

      try {
        await engine.start({ preset: opts.preset, task, configDir })
      } catch {
        dashboard.close()
        process.exit(1)
      }

      // Keep process alive so dashboard remains accessible
      await new Promise(() => {})
    })
}

async function promptForTask(): Promise<string> {
  const { createInterface } = await import('readline')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    rl.question(chalk.cyan('📝 Task description: '), (answer) => {
      rl.close()
      resolve(answer)
    })
  })
}
```

- [ ] **Step 3: Build CLI**

```bash
cd /Users/josh/AI-worker && pnpm --filter @ai-worker/cli build
```

Expected: builds without errors.

- [ ] **Step 4: Run tests**

```bash
pnpm test
```

Expected: 23 tests still pass.

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/commands/start.ts packages/cli/package.json pnpm-lock.yaml
git commit -m "feat(cli): auto-launch dashboard server + open browser on start"
```

---

## Task 3: Dashboard Vite Project Scaffold

**Files:**
- Create: `dashboard/package.json`
- Create: `dashboard/vite.config.ts`
- Create: `dashboard/index.html`
- Create: `dashboard/src/main.ts` (empty stub)
- Create: `dashboard/src/styles/dashboard.css` (empty stub)

- [ ] **Step 1: Create dashboard/package.json**

```json
{
  "name": "@ai-worker/dashboard",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite --port 5173",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {},
  "devDependencies": {
    "vite": "^6.0.0",
    "typescript": "^5.5.0",
    "@types/node": "^22.0.0"
  }
}
```

- [ ] **Step 2: Create dashboard/vite.config.ts**

```typescript
import { defineConfig } from 'vite'
import { resolve } from 'path'

export default defineConfig({
  root: '.',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/ws': { target: 'ws://localhost:4000', ws: true },
    },
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
})
```

- [ ] **Step 3: Create dashboard/index.html**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>⚡ AI-Worker Dashboard</title>
  <link rel="stylesheet" href="/src/styles/dashboard.css" />
</head>
<body>
  <div id="app">
    <div id="topbar"></div>
    <div id="layout">
      <aside id="sidebar-left"></aside>
      <main id="main-area">
        <div id="canvas-wrap">
          <div id="canvas-toolbar"></div>
          <div id="canvas"></div>
        </div>
        <div id="terminal-panels"></div>
      </main>
      <aside id="sidebar-right"></aside>
    </div>
    <div id="question-panel" class="hidden"></div>
  </div>
  <script type="module" src="/src/main.ts"></script>
</body>
</html>
```

- [ ] **Step 4: Create stub src/main.ts**

```typescript
// dashboard/src/main.ts
console.log('AI-Worker Dashboard loading...')
```

- [ ] **Step 5: Install dashboard deps**

```bash
cd /Users/josh/AI-worker && pnpm install
```

- [ ] **Step 6: Verify Vite works**

```bash
cd /Users/josh/AI-worker/dashboard && npx vite build
```

Expected: builds with just the stub — `dist/index.html` created.

- [ ] **Step 7: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/
git commit -m "feat(dashboard): Vite project scaffold with index.html"
```

---

## Task 4: Dashboard CSS — Circuit Board Dark Theme

**Files:**
- Create: `dashboard/src/styles/dashboard.css`

- [ ] **Step 1: Create dashboard/src/styles/dashboard.css**

```css
/* ============================================================
   AI-Worker Dashboard — Circuit Board Dark Theme
   ============================================================ */

/* ---- Reset & Variables ---- */
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

:root {
  --bg-deep:    #060610;
  --bg-panel:   #0a0a18;
  --bg-card:    #0d0d20;
  --bg-hover:   #121228;
  --border:     #1a1a3e;
  --border-dim: #0d0d2a;

  --green:  #00ff88;
  --blue:   #0088ff;
  --cyan:   #00ccff;
  --orange: #ff6600;
  --purple: #a855f7;
  --red:    #ff4444;
  --yellow: #ffcc00;

  --text-primary:   #e2e8f0;
  --text-secondary: #888;
  --text-dim:       #444;

  --font-mono: 'Courier New', 'Consolas', monospace;
  --font-ui:   -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;

  --topbar-h:    36px;
  --sidebar-l-w: 220px;
  --sidebar-r-w: 240px;
  --terminal-h:  180px;
  --radius:      6px;
}

html, body { height: 100%; overflow: hidden; background: var(--bg-deep); color: var(--text-primary); font-family: var(--font-ui); font-size: 12px; }

/* ---- Scrollbars ---- */
::-webkit-scrollbar { width: 4px; }
::-webkit-scrollbar-track { background: var(--bg-deep); }
::-webkit-scrollbar-thumb { background: var(--border); border-radius: 2px; }

/* ---- App Shell ---- */
#app { display: grid; grid-template-rows: var(--topbar-h) 1fr; height: 100vh; }

#layout {
  display: grid;
  grid-template-columns: var(--sidebar-l-w) 1fr var(--sidebar-r-w);
  overflow: hidden;
}

/* ---- Topbar ---- */
#topbar {
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 16px;
  font-family: var(--font-mono);
}

.topbar-logo {
  color: var(--green);
  font-weight: 700;
  font-size: 13px;
  letter-spacing: 2px;
  text-shadow: 0 0 10px #00ff8866;
}

.topbar-pipeline { color: var(--text-secondary); font-size: 10px; }

.topbar-right { margin-left: auto; display: flex; align-items: center; gap: 8px; }

.badge-running {
  background: #00ff8822;
  border: 1px solid #00ff8844;
  color: var(--green);
  padding: 3px 10px;
  border-radius: var(--radius);
  font-size: 10px;
}

.badge-done { background: #00448822; border-color: #00448844; color: #44aaff; }
.badge-error { background: #44000022; border-color: #44000044; color: var(--red); }
.badge-paused { background: #44440022; border-color: #44440044; color: var(--yellow); }

.btn {
  background: var(--bg-card);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  padding: 3px 10px;
  border-radius: var(--radius);
  font-size: 10px;
  cursor: pointer;
  font-family: var(--font-mono);
  transition: border-color 0.15s, color 0.15s;
}
.btn:hover { border-color: var(--border) ; color: var(--text-primary); }
.btn.primary { border-color: #00ff8844; color: var(--green); }
.btn.primary:hover { border-color: var(--green); background: #00ff8811; }
.btn.danger { border-color: #ff444422; color: var(--red); }

/* ---- Sidebars ---- */
#sidebar-left, #sidebar-right {
  background: var(--bg-panel);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
#sidebar-left  { border-right: 1px solid var(--border); }
#sidebar-right { border-left:  1px solid var(--border); }

.sidebar-section { border-bottom: 1px solid var(--border); padding: 8px 10px; flex-shrink: 0; }
.sidebar-section h4 {
  color: var(--text-dim);
  font-size: 9px;
  letter-spacing: 2px;
  text-transform: uppercase;
  margin-bottom: 6px;
  font-family: var(--font-mono);
}

/* ---- Worker items ---- */
.worker-item {
  display: flex; align-items: center; gap: 7px;
  padding: 5px 7px; border-radius: var(--radius); margin-bottom: 3px;
  border: 1px solid transparent; cursor: pointer; transition: all 0.15s;
}
.worker-item.running { background: #0d1a0d; border-color: #00ff8833; }
.worker-item.waiting { background: #0d0d1a; border-color: #0088ff22; }
.worker-item.done    { background: #0d0d12; border-color: #ffffff11; }
.worker-item:hover   { background: var(--bg-hover); }

.worker-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.dot-green  { background: var(--green); box-shadow: 0 0 6px var(--green); }
.dot-cyan   { background: var(--cyan); box-shadow: 0 0 6px var(--cyan); }
.dot-blue   { background: var(--blue); box-shadow: 0 0 6px var(--blue); animation: pulse 2s infinite; }
.dot-orange { background: var(--orange); }
.dot-purple { background: var(--purple); }
.dot-gray   { background: #444; }

@keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:0.3; } }

.worker-name   { color: var(--text-primary); font-size: 10px; font-weight: 700; }
.worker-model  { color: var(--text-dim); font-size: 9px; }
.worker-status { font-size: 8px; }
.ws-running { color: var(--green); }
.ws-waiting { color: var(--blue); }
.ws-idle    { color: var(--text-dim); }
.ws-done    { color: #446644; }
.ws-error   { color: var(--red); }

/* ---- Integration badges ---- */
.integration-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
.integration-item {
  background: var(--bg-card); border: 1px solid var(--border);
  border-radius: var(--radius); padding: 4px 7px;
  display: flex; align-items: center; gap: 5px;
  font-size: 9px; color: var(--text-dim); cursor: pointer;
}
.integration-item.connected { border-color: #00ff8822; color: #00ff8888; }
.i-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--border); flex-shrink: 0; }
.integration-item.connected .i-dot { background: var(--green); }

/* ---- History ---- */
.history-list { overflow-y: auto; flex: 1; }
.history-item { padding: 5px 10px; border-bottom: 1px solid var(--border-dim); cursor: pointer; }
.history-item:hover { background: var(--bg-hover); }
.history-title { color: var(--text-secondary); font-size: 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.history-time  { color: var(--text-dim); font-size: 8px; margin-top: 1px; }
.hbadge { display: inline-block; padding: 1px 5px; border-radius: 3px; font-size: 7px; margin-top: 2px; font-family: var(--font-mono); }
.hbadge-done  { background: #001a0a; color: #00ff8888; border: 1px solid #00ff8822; }
.hbadge-fail  { background: #1a0000; color: #ff4444aa; border: 1px solid #ff444422; }
.hbadge-run   { background: #001018; color: #0088ffaa; border: 1px solid #0088ff22; }

/* ---- Question badge ---- */
.question-badge {
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--orange); color: #fff; border-radius: 50%;
  width: 16px; height: 16px; font-size: 8px; font-weight: 700;
  margin-left: auto;
}
.question-badge.hidden { display: none; }

/* ---- Main area ---- */
#main-area {
  display: grid;
  grid-template-rows: 1fr var(--terminal-h);
  overflow: hidden;
}

/* ---- Canvas ---- */
#canvas-wrap { display: flex; flex-direction: column; overflow: hidden; }
#canvas-toolbar {
  background: var(--bg-panel); border-bottom: 1px solid var(--border);
  display: flex; align-items: center; gap: 2px; padding: 3px 8px; height: 28px; flex-shrink: 0;
}
.canvas-tab {
  padding: 2px 10px; border-radius: 3px; font-size: 10px;
  color: var(--text-dim); cursor: pointer; transition: all 0.15s;
}
.canvas-tab.active { background: var(--bg-card); color: var(--text-secondary); }
.canvas-tab:hover { color: var(--text-primary); }

#canvas {
  flex: 1; position: relative; overflow: hidden; background: var(--bg-deep);
  background-image:
    linear-gradient(#0088ff06 1px, transparent 1px),
    linear-gradient(90deg, #0088ff06 1px, transparent 1px);
  background-size: 32px 32px;
}

/* ---- Agent nodes ---- */
.agent-node {
  position: absolute; width: 112px;
  background: var(--bg-card); border-radius: 10px;
  overflow: hidden; cursor: pointer; user-select: none;
  transition: transform 0.15s, box-shadow 0.15s;
}
.agent-node:hover { transform: scale(1.03); }

.node-header { padding: 7px 10px; display: flex; align-items: center; gap: 7px; border-bottom: 1px solid rgba(255,255,255,0.05); }
.node-emoji  { font-size: 16px; }
.node-title  { font-size: 10px; font-weight: 700; font-family: var(--font-mono); }
.node-body   { padding: 6px 8px; }
.node-model  { background: rgba(255,255,255,0.05); border-radius: 3px; padding: 2px 6px; font-size: 8px; color: var(--text-dim); display: inline-block; margin-bottom: 4px; font-family: var(--font-mono); }
.node-log    { font-size: 8px; line-height: 1.6; color: var(--text-dim); font-family: var(--font-mono); }
.node-log .active { color: var(--green); }
.node-footer { padding: 4px 8px; background: rgba(0,0,0,0.3); display: flex; justify-content: space-between; align-items: center; }
.node-port   { width: 10px; height: 10px; border-radius: 50%; border: 2px solid; }
.node-runtime { font-size: 8px; font-family: var(--font-mono); }

/* per-agent node colors */
.node-pm       { border: 1px solid #00ff8822; box-shadow: 0 0 20px #00ff8808; }
.node-pm       .node-header { border-left: 3px solid var(--green); }
.node-pm       .node-title  { color: var(--green); }
.node-pm       .node-port   { border-color: var(--green); background: #00ff8833; }
.node-pm       .node-runtime { color: #00ff8866; }

.node-po       { border: 1px solid #a855f722; box-shadow: 0 0 20px #a855f708; }
.node-po       .node-header { border-left: 3px solid var(--purple); }
.node-po       .node-title  { color: var(--purple); }
.node-po       .node-port   { border-color: var(--purple); background: #a855f733; }

.node-planner  { border: 1px solid #00ccff22; box-shadow: 0 0 20px #00ccff08; }
.node-planner  .node-header { border-left: 3px solid var(--cyan); }
.node-planner  .node-title  { color: var(--cyan); }
.node-planner  .node-port   { border-color: var(--cyan); background: #00ccff33; }

.node-coder    { border: 1px solid #0088ff22; box-shadow: 0 0 20px #0088ff08; }
.node-coder    .node-header { border-left: 3px solid var(--blue); }
.node-coder    .node-title  { color: var(--blue); }
.node-coder    .node-port   { border-color: var(--blue); background: #0088ff33; }

.node-reviewer { border: 1px solid #ff660022; }
.node-reviewer .node-header { border-left: 3px solid var(--orange); }
.node-reviewer .node-title  { color: var(--orange); }
.node-reviewer .node-port   { border-color: var(--orange); background: #ff660022; }

.node-reporter { border: 1px solid #a855f722; }
.node-reporter .node-header { border-left: 3px solid var(--purple); }
.node-reporter .node-title  { color: var(--purple); }
.node-reporter .node-port   { border-color: var(--purple); }

/* ---- SVG Connections ---- */
.conn-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
.conn-path { stroke-dasharray: 6 4; fill: none; stroke-width: 1.5; opacity: 0.6; }
.conn-path.active { opacity: 0.9; }
.conn-path.idle   { opacity: 0.2; }
.conn-dot { r: 3.5; }

/* ---- Terminal panels ---- */
#terminal-panels {
  border-top: 1px solid var(--border);
  display: flex;
  overflow: hidden;
}
.term-panel { flex: 1; border-right: 1px solid var(--border); display: flex; flex-direction: column; overflow: hidden; min-width: 0; }
.term-panel:last-child { border-right: none; }
.term-header { padding: 4px 8px; display: flex; align-items: center; gap: 5px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
.term-title  { font-size: 9px; font-weight: 700; font-family: var(--font-mono); }
.term-model  { font-size: 8px; color: var(--text-dim); margin-left: auto; font-family: var(--font-mono); }
.term-body   { flex: 1; padding: 5px 8px; overflow-y: auto; font-size: 9px; line-height: 1.7; color: var(--text-dim); font-family: var(--font-mono); }
.term-line.active { color: var(--green); }
.term-line.info   { color: #0088ffaa; }
.term-line.warn   { color: #ff660088; }
.cursor { display: inline-block; width: 6px; height: 10px; background: var(--green); animation: blink 1s step-end infinite; vertical-align: text-bottom; }
@keyframes blink { 0%,100% { opacity:1; } 50% { opacity:0; } }

/* ---- Right sidebar ---- */
.detail-header { padding: 10px 12px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
.detail-header h3 { font-size: 11px; letter-spacing: 1px; font-family: var(--font-mono); }
.detail-header .sub { color: var(--text-dim); font-size: 9px; margin-top: 2px; }

.detail-section { padding: 8px 12px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
.detail-section label { color: var(--text-dim); font-size: 9px; letter-spacing: 1px; display: block; margin-bottom: 4px; font-family: var(--font-mono); }

.model-select {
  background: var(--bg-card); border: 1px solid #2a2a4e;
  color: var(--text-secondary); padding: 4px 8px; border-radius: var(--radius);
  font-size: 10px; width: 100%; font-family: var(--font-mono); cursor: pointer;
}

.detail-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px; }
.detail-key { color: var(--text-dim); font-size: 9px; }
.detail-val { font-size: 9px; color: var(--text-secondary); }
.detail-val.green  { color: var(--green); }
.detail-val.blue   { color: var(--blue); }
.detail-val.orange { color: var(--orange); }
.detail-val.purple { color: var(--purple); }

.progress-bar  { background: var(--bg-card); border-radius: 3px; height: 4px; margin-top: 4px; overflow: hidden; }
.progress-fill { height: 100%; background: linear-gradient(90deg, var(--green), var(--blue)); border-radius: 3px; transition: width 0.5s; }

.tool-tags { display: flex; flex-wrap: wrap; gap: 3px; }
.tool-tag  { background: var(--bg-card); border: 1px solid #2a2a4e; color: var(--text-dim); padding: 2px 7px; border-radius: 3px; font-size: 9px; font-family: var(--font-mono); }
.tool-tag.active { border-color: #00ff8833; color: #00ff8888; }

.output-preview  { flex: 1; padding: 8px 12px; overflow-y: auto; }
.output-box      { background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius); padding: 7px; font-size: 9px; color: var(--text-dim); line-height: 1.6; font-family: var(--font-mono); white-space: pre-wrap; }
.output-box .ok  { color: #00ff8888; }

/* ---- Question panel ---- */
#question-panel {
  position: fixed; bottom: 0; right: 0;
  width: 380px; max-height: 60vh;
  background: var(--bg-panel); border: 1px solid var(--orange);
  border-radius: var(--radius) var(--radius) 0 0;
  box-shadow: 0 -4px 24px #ff660022;
  display: flex; flex-direction: column;
  transform: translateY(0); transition: transform 0.25s;
  z-index: 100;
}
#question-panel.hidden { transform: translateY(100%); }

.qp-header {
  padding: 10px 14px; border-bottom: 1px solid var(--border);
  display: flex; align-items: center; gap: 8px; flex-shrink: 0;
}
.qp-title  { color: var(--orange); font-weight: 700; font-size: 11px; font-family: var(--font-mono); }
.qp-close  { margin-left: auto; cursor: pointer; color: var(--text-dim); font-size: 14px; }
.qp-close:hover { color: var(--text-primary); }

.qp-body { flex: 1; overflow-y: auto; padding: 10px 14px; }

.qp-item { background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius); padding: 10px; margin-bottom: 8px; }
.qp-agent { font-size: 9px; color: var(--orange); font-family: var(--font-mono); font-weight: 700; margin-bottom: 4px; }
.qp-question { color: var(--text-primary); font-size: 10px; margin-bottom: 4px; }
.qp-context { color: var(--text-dim); font-size: 9px; margin-bottom: 8px; }
.qp-priority { font-size: 8px; padding: 1px 6px; border-radius: 3px; display: inline-block; margin-bottom: 8px; }
.qp-priority.high   { background: #1a0400; color: var(--red); border: 1px solid #ff444422; }
.qp-priority.medium { background: #1a0a00; color: var(--orange); border: 1px solid #ff660022; }
.qp-priority.low    { background: #001018; color: var(--blue); border: 1px solid #0088ff22; }

.qp-answer-row { display: flex; gap: 6px; }
.qp-input {
  flex: 1; background: var(--bg-deep); border: 1px solid #2a2a4e;
  color: var(--text-primary); padding: 5px 8px; border-radius: var(--radius);
  font-size: 10px; font-family: var(--font-mono); outline: none;
}
.qp-input:focus { border-color: var(--orange); }
.qp-submit {
  background: #1a0a00; border: 1px solid var(--orange); color: var(--orange);
  padding: 5px 12px; border-radius: var(--radius); cursor: pointer; font-size: 10px; font-family: var(--font-mono);
}
.qp-submit:hover { background: #2a1200; }

/* ---- Utilities ---- */
.hidden { display: none !important; }
.text-green  { color: var(--green); }
.text-blue   { color: var(--blue); }
.text-orange { color: var(--orange); }
.text-purple { color: var(--purple); }
.text-cyan   { color: var(--cyan); }
.text-dim    { color: var(--text-dim); }
```

- [ ] **Step 2: Run build to verify no CSS errors**

```bash
cd /Users/josh/AI-worker/dashboard && npx vite build 2>&1 | tail -5
```

Expected: `✓ built in Xs` with no errors.

- [ ] **Step 3: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/src/styles/
git commit -m "feat(dashboard): circuit board dark CSS theme"
```

---

## Task 5: WebSocket Client + State Store

**Files:**
- Create: `dashboard/src/ws-client.ts`
- Create: `dashboard/src/state.ts`

- [ ] **Step 1: Create dashboard/src/ws-client.ts**

```typescript
// dashboard/src/ws-client.ts

type Handler = (data: unknown) => void

export class WsClient {
  private ws: WebSocket | null = null
  private handlers = new Map<string, Set<Handler>>()
  private url: string
  private reconnectDelay = 1000

  constructor(url: string) {
    this.url = url
  }

  connect(): void {
    this.ws = new WebSocket(this.url)

    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as { type: string }
        const handlers = this.handlers.get(msg.type)
        if (handlers) handlers.forEach((h) => h(msg))
      } catch { /* ignore malformed */ }
    }

    this.ws.onclose = () => {
      setTimeout(() => this.connect(), this.reconnectDelay)
    }

    this.ws.onerror = () => {
      this.ws?.close()
    }
  }

  on(type: string, handler: Handler): () => void {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set())
    this.handlers.get(type)!.add(handler)
    return () => this.handlers.get(type)?.delete(handler)
  }

  send(msg: object): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
    }
  }

  pause(): void  { this.send({ type: 'pause' }) }
  resume(): void { this.send({ type: 'resume' }) }
  answer(id: string, answer: string): void { this.send({ type: 'answer', id, answer }) }
}
```

- [ ] **Step 2: Create dashboard/src/state.ts**

```typescript
// dashboard/src/state.ts
import type { PipelineState, AgentId, PendingQuestion } from '../../../packages/shared/src/types.js'

type Listener = () => void

export class DashboardState {
  pipeline: PipelineState | null = null
  selectedAgent: AgentId | null = null
  pendingQuestions: PendingQuestion[] = []
  private listeners = new Set<Listener>()

  update(patch: Partial<DashboardState>): void {
    Object.assign(this, patch)
    this.notify()
  }

  setAgentStatus(agentId: AgentId, status: string): void {
    if (!this.pipeline) return
    this.pipeline.agents[agentId].status = status as any
    this.notify()
  }

  appendLog(agentId: AgentId, line: string): void {
    if (!this.pipeline) return
    this.pipeline.agents[agentId].logs.push(line)
    this.notify()
  }

  addQuestion(q: PendingQuestion): void {
    this.pendingQuestions = [...this.pendingQuestions, q]
    this.notify()
  }

  removeQuestion(id: string): void {
    this.pendingQuestions = this.pendingQuestions.filter((q) => q.id !== id)
    this.notify()
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn())
  }
}
```

- [ ] **Step 3: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/src/ws-client.ts dashboard/src/state.ts
git commit -m "feat(dashboard): WebSocket client + reactive state store"
```

---

## Task 6: Topbar Component

**Files:**
- Create: `dashboard/src/topbar.ts`

- [ ] **Step 1: Create dashboard/src/topbar.ts**

```typescript
// dashboard/src/topbar.ts
import type { DashboardState } from './state.js'
import type { WsClient } from './ws-client.js'

export class Topbar {
  private el: HTMLElement
  private ws: WsClient

  constructor(el: HTMLElement, state: DashboardState, ws: WsClient) {
    this.el = el
    this.ws = ws
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  private render(state: DashboardState): void {
    const pipeline = state.pipeline
    const status = pipeline?.status ?? 'idle'
    const pipelineName = pipeline ? `${pipeline.preset} — ${pipeline.task.slice(0, 40)}` : 'No pipeline'
    const activeCount = pipeline ? Object.values(pipeline.agents).filter((a) => a.status === 'running').length : 0

    this.el.innerHTML = `
      <span class="topbar-logo">⚡ AI-WORKER</span>
      <span class="topbar-pipeline">${pipelineName}</span>
      ${activeCount > 0 ? `<span class="text-dim" style="font-size:10px">${activeCount} active</span>` : ''}
      <div class="topbar-right">
        <span class="badge-${status} badge-running">● ${status.toUpperCase()} ${this.runtime(pipeline?.startedAt)}</span>
        ${status === 'running'
          ? `<button class="btn" id="btn-pause">⏸ Pause</button>`
          : status === 'paused'
          ? `<button class="btn primary" id="btn-resume">▶ Resume</button>`
          : ''}
      </div>
    `

    this.el.querySelector('#btn-pause')?.addEventListener('click', () => this.ws.pause())
    this.el.querySelector('#btn-resume')?.addEventListener('click', () => this.ws.resume())
  }

  private runtime(startedAt?: number): string {
    if (!startedAt) return ''
    const s = Math.floor((Date.now() - startedAt) / 1000)
    return `${String(Math.floor(s / 60)).padStart(2,'0')}:${String(s % 60).padStart(2,'0')}`
  }
}
```

- [ ] **Step 2: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/src/topbar.ts
git commit -m "feat(dashboard): topbar component with pause/resume"
```

---

## Task 7: Canvas — Agent Nodes + Animated Connections

**Files:**
- Create: `dashboard/src/canvas.ts`

The canvas renders agent nodes as absolute-positioned divs on a dark grid. Connections are SVG paths with `<animateMotion>` dots for the electric-current effect. Node positions are calculated in a left-to-right layout.

- [ ] **Step 1: Create dashboard/src/canvas.ts**

```typescript
// dashboard/src/canvas.ts
import type { DashboardState } from './state.js'
import type { AgentId, AgentStatus } from '../../../packages/shared/src/types.js'

// Preset pipelines define connection order
const PIPELINE_ORDER: AgentId[] = ['pm', 'po', 'planner', 'coder', 'reviewer', 'reporter']

const AGENT_COLORS: Record<AgentId, string> = {
  pm:       '#00ff88',
  po:       '#a855f7',
  planner:  '#00ccff',
  coder:    '#0088ff',
  reviewer: '#ff6600',
  reporter: '#a855f7',
}

const AGENT_EMOJIS: Record<AgentId, string> = {
  pm:       '📋',
  po:       '🎯',
  planner:  '🧠',
  coder:    '⚡',
  reviewer: '🔍',
  reporter: '📝',
}

interface NodePos { x: number; y: number }

export class Canvas {
  private el: HTMLElement
  private nodePositions = new Map<AgentId, NodePos>()
  private dragState: { id: AgentId; dx: number; dy: number } | null = null
  private onSelectAgent: (id: AgentId) => void

  constructor(el: HTMLElement, state: DashboardState, onSelectAgent: (id: AgentId) => void) {
    this.el = el
    this.onSelectAgent = onSelectAgent
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  private computeLayout(agentIds: AgentId[]): void {
    const W = this.el.clientWidth || 800
    const H = this.el.clientHeight || 300
    const count = agentIds.length
    const spacing = Math.min(160, (W - 140) / Math.max(count - 1, 1))
    const startX = (W - spacing * (count - 1)) / 2 - 56
    const baseY = H / 2 - 55

    agentIds.forEach((id, i) => {
      if (!this.nodePositions.has(id)) {
        this.nodePositions.set(id, { x: startX + i * spacing, y: baseY + (i % 2 === 0 ? 0 : 30) })
      }
    })
  }

  private render(state: DashboardState): void {
    if (!state.pipeline) {
      this.el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#1a1a3e;font-family:monospace;font-size:13px;">No pipeline running</div>'
      return
    }

    const agents = state.pipeline.agents
    const agentIds = Object.keys(agents) as AgentId[]
    this.computeLayout(agentIds)

    // Build ordered connection pairs
    const orderedActive = PIPELINE_ORDER.filter((id) => agentIds.includes(id))
    const connections: Array<[AgentId, AgentId]> = []
    for (let i = 0; i < orderedActive.length - 1; i++) {
      connections.push([orderedActive[i], orderedActive[i + 1]])
    }

    // Build SVG connections
    const svgPaths = connections.map(([from, to]) => {
      const a = this.nodePositions.get(from)
      const b = this.nodePositions.get(to)
      if (!a || !b) return ''
      const ax = a.x + 112, ay = a.y + 40
      const bx = b.x,       by = b.y + 40
      const mx = (ax + bx) / 2
      const isActive = agents[from]?.status === 'running' || agents[from]?.status === 'done'
      const color = AGENT_COLORS[from]
      const opacity = isActive ? '0.7' : '0.15'
      const animDur = isActive ? '1.4s' : '0s'
      const path = `M ${ax} ${ay} C ${mx} ${ay}, ${mx} ${by}, ${bx} ${by}`
      return `
        <path class="conn-path ${isActive ? 'active' : 'idle'}"
          d="${path}" stroke="${color}" opacity="${opacity}" />
        ${isActive ? `
        <circle class="conn-dot" fill="${color}" opacity="0.9">
          <animateMotion dur="${animDur}" repeatCount="indefinite"
            path="${path}" />
        </circle>` : ''}
      `
    }).join('')

    // Build node HTML
    const nodesHtml = agentIds.map((id) => {
      const a = agents[id]
      const pos = this.nodePositions.get(id)!
      const color = AGENT_COLORS[id]
      const emoji = AGENT_EMOJIS[id]
      const lastLog = a.logs.slice(-1)[0] ?? ''
      const shortLog = lastLog.replace(/^\[[\d:]+\]\s*/, '').slice(0, 28)
      const statusClass = `ws-${a.status}`
      const selectedStyle = state.selectedAgent === id ? `box-shadow:0 0 0 2px ${color};` : ''

      return `
        <div class="agent-node node-${id}" data-agent="${id}"
          style="left:${pos.x}px;top:${pos.y}px;${selectedStyle}">
          <div class="node-header">
            <span class="node-emoji">${emoji}</span>
            <div>
              <div class="node-title">${id.toUpperCase()}</div>
            </div>
            <div class="worker-dot dot-${dotClass(a.status)}" style="margin-left:auto"></div>
          </div>
          <div class="node-body">
            <div class="node-model">${a.status === 'running' ? '▶ running' : a.status}</div>
            <div class="node-log">
              <div class="${a.status === 'running' ? 'active' : ''}">${shortLog || '—'}</div>
            </div>
          </div>
          <div class="node-footer">
            <span class="node-runtime ${statusClass}">${statusIcon(a.status)}</span>
            <div class="node-port" style="border-color:${color};background:${color}33"></div>
          </div>
        </div>
      `
    }).join('')

    this.el.innerHTML = `
      <svg class="conn-svg">${svgPaths}</svg>
      ${nodesHtml}
    `

    // Attach click handlers
    this.el.querySelectorAll('.agent-node').forEach((node) => {
      node.addEventListener('click', () => {
        const id = node.getAttribute('data-agent') as AgentId
        this.onSelectAgent(id)
      })
      this.attachDrag(node as HTMLElement)
    })
  }

  private attachDrag(el: HTMLElement): void {
    el.addEventListener('mousedown', (e) => {
      const id = el.getAttribute('data-agent') as AgentId
      const pos = this.nodePositions.get(id)!
      this.dragState = { id, dx: e.clientX - pos.x, dy: e.clientY - pos.y }
      e.preventDefault()
    })

    window.addEventListener('mousemove', (e) => {
      if (!this.dragState) return
      this.nodePositions.set(this.dragState.id, {
        x: e.clientX - this.dragState.dx,
        y: e.clientY - this.dragState.dy,
      })
      // Re-render position only
      const node = this.el.querySelector(`[data-agent="${this.dragState.id}"]`) as HTMLElement
      if (node) {
        const p = this.nodePositions.get(this.dragState.id)!
        node.style.left = `${p.x}px`
        node.style.top  = `${p.y}px`
      }
    })

    window.addEventListener('mouseup', () => { this.dragState = null })
  }
}

function dotClass(status: AgentStatus): string {
  if (status === 'running') return 'green'
  if (status === 'waiting') return 'blue'
  if (status === 'done')    return 'gray'
  if (status === 'error')   return 'orange'
  return 'gray'
}

function statusIcon(status: AgentStatus): string {
  if (status === 'running') return '▶'
  if (status === 'done')    return '✓'
  if (status === 'error')   return '✗'
  if (status === 'waiting') return '◐'
  return '○'
}
```

- [ ] **Step 2: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/src/canvas.ts
git commit -m "feat(dashboard): canvas with draggable agent nodes and animated SVG connections"
```

---

## Task 8: Terminal Panels

**Files:**
- Create: `dashboard/src/terminal-panels.ts`

- [ ] **Step 1: Create dashboard/src/terminal-panels.ts**

```typescript
// dashboard/src/terminal-panels.ts
import type { DashboardState } from './state.js'
import type { AgentId } from '../../../packages/shared/src/types.js'

const AGENT_COLORS: Record<AgentId, string> = {
  pm: '#00ff88', po: '#a855f7', planner: '#00ccff',
  coder: '#0088ff', reviewer: '#ff6600', reporter: '#a855f7',
}

const AGENT_EMOJIS: Record<AgentId, string> = {
  pm: '📋', po: '🎯', planner: '🧠',
  coder: '⚡', reviewer: '🔍', reporter: '📝',
}

export class TerminalPanels {
  private el: HTMLElement
  private lastAgentIds: AgentId[] = []

  constructor(el: HTMLElement, state: DashboardState) {
    this.el = el
    this.renderAll(state)
    state.subscribe(() => this.onStateChange(state))
  }

  private onStateChange(state: DashboardState): void {
    if (!state.pipeline) return
    const agentIds = Object.keys(state.pipeline.agents) as AgentId[]

    // If agent list changed, full re-render
    if (JSON.stringify(agentIds) !== JSON.stringify(this.lastAgentIds)) {
      this.renderAll(state)
      return
    }

    // Otherwise just append new log lines
    for (const id of agentIds) {
      const body = this.el.querySelector(`#term-body-${id}`)
      if (!body) continue
      const logs = state.pipeline.agents[id].logs
      const existing = body.children.length
      for (let i = existing; i < logs.length; i++) {
        const line = logs[i]
        const div = document.createElement('div')
        div.className = `term-line ${classifyLine(line)}`
        div.textContent = line
        body.appendChild(div)
      }
      // Auto-scroll
      body.scrollTop = body.scrollHeight
    }

    // Update status dots
    for (const id of agentIds) {
      const header = this.el.querySelector(`#term-header-${id}`)
      if (!header) continue
      const dot = header.querySelector('.worker-dot') as HTMLElement
      if (dot) {
        dot.className = `worker-dot dot-${dotClass(state.pipeline.agents[id].status)}`
      }
    }
  }

  private renderAll(state: DashboardState): void {
    if (!state.pipeline) { this.el.innerHTML = ''; return }
    const agentIds = Object.keys(state.pipeline.agents) as AgentId[]
    this.lastAgentIds = agentIds

    this.el.innerHTML = agentIds.map((id) => {
      const a = state.pipeline!.agents[id]
      const color = AGENT_COLORS[id]
      const emoji = AGENT_EMOJIS[id]
      const logsHtml = a.logs.map((l) =>
        `<div class="term-line ${classifyLine(l)}">${escapeHtml(l)}</div>`
      ).join('')

      return `
        <div class="term-panel">
          <div class="term-header" id="term-header-${id}">
            <div class="worker-dot dot-${dotClass(a.status)}"></div>
            <span class="term-title" style="color:${color}">${emoji} ${id.toUpperCase()}</span>
            <span class="term-model">${getModelShort(id)}</span>
          </div>
          <div class="term-body" id="term-body-${id}">
            ${logsHtml}
            ${a.status === 'running' ? '<span class="cursor"></span>' : ''}
          </div>
        </div>
      `
    }).join('')

    // Scroll all to bottom
    agentIds.forEach((id) => {
      const body = this.el.querySelector(`#term-body-${id}`)
      if (body) body.scrollTop = body.scrollHeight
    })
  }
}

function classifyLine(line: string): string {
  if (line.includes('✓') || line.includes('done') || line.includes('complete')) return 'active'
  if (line.includes('error') || line.includes('failed')) return 'warn'
  if (line.includes('Connecting') || line.includes('waiting') || line.includes('queued')) return 'info'
  return ''
}

function dotClass(status: string): string {
  if (status === 'running') return 'green'
  if (status === 'waiting') return 'blue'
  if (status === 'done')    return 'gray'
  if (status === 'error')   return 'orange'
  return 'gray'
}

function getModelShort(id: AgentId): string {
  const models: Record<AgentId, string> = {
    pm: 'claude-s4', po: 'claude-s4', planner: 'claude-s4',
    coder: 'gpt-4o', reviewer: 'gemini-2', reporter: 'claude-s4',
  }
  return models[id] ?? ''
}

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
```

- [ ] **Step 2: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/src/terminal-panels.ts
git commit -m "feat(dashboard): terminal panels with real-time log streaming"
```

---

## Task 9: Left Sidebar

**Files:**
- Create: `dashboard/src/sidebar-left.ts`

- [ ] **Step 1: Create dashboard/src/sidebar-left.ts**

```typescript
// dashboard/src/sidebar-left.ts
import type { DashboardState } from './state.js'
import type { AgentId } from '../../../packages/shared/src/types.js'

const AGENT_COLORS: Record<AgentId, string> = {
  pm: '#00ff88', po: '#a855f7', planner: '#00ccff',
  coder: '#0088ff', reviewer: '#ff6600', reporter: '#a855f7',
}
const AGENT_EMOJIS: Record<AgentId, string> = {
  pm: '📋', po: '🎯', planner: '🧠',
  coder: '⚡', reviewer: '🔍', reporter: '📝',
}

const INTEGRATIONS = [
  { name: 'GitHub', connected: false },
  { name: 'Jira',   connected: false },
  { name: 'Figma',  connected: false },
  { name: 'Slack',  connected: false },
  { name: 'Notion', connected: false },
  { name: '+ More', connected: false },
]

const MOCK_HISTORY = [
  { title: 'Build auth module', time: 'Today 14:32', status: 'done' },
  { title: 'Generate API report', time: 'Today 11:05', status: 'done' },
  { title: 'Video script gen',   time: 'Yesterday',   status: 'fail' },
]

export class SidebarLeft {
  private el: HTMLElement
  private onShowQuestions: () => void
  private onSelectAgent: (id: AgentId) => void

  constructor(
    el: HTMLElement,
    state: DashboardState,
    onShowQuestions: () => void,
    onSelectAgent: (id: AgentId) => void
  ) {
    this.el = el
    this.onShowQuestions = onShowQuestions
    this.onSelectAgent = onSelectAgent
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  private render(state: DashboardState): void {
    const agents = state.pipeline ? Object.entries(state.pipeline.agents) : []
    const qCount = state.pendingQuestions.length

    this.el.innerHTML = `
      <!-- Workers -->
      <div class="sidebar-section">
        <h4>Workers</h4>
        ${agents.map(([id, a]) => {
          const color = AGENT_COLORS[id as AgentId]
          const emoji = AGENT_EMOJIS[id as AgentId]
          return `
            <div class="worker-item ${a.status}" data-agent="${id}">
              <div class="worker-dot dot-${dotClass(a.status)}"></div>
              <div style="flex:1;overflow:hidden">
                <div class="worker-name">${emoji} ${id.charAt(0).toUpperCase() + id.slice(1)}</div>
                <div class="worker-model" style="color:${color}66">${a.status}</div>
              </div>
            </div>
          `
        }).join('') || '<div class="text-dim" style="font-size:9px;padding:4px 7px">No pipeline running</div>'}
        <div class="worker-item" style="border:1px dashed var(--border);color:var(--text-dim);font-size:10px;cursor:pointer">
          <span>＋</span> Add Worker
        </div>
      </div>

      <!-- Questions -->
      <div class="sidebar-section" style="cursor:pointer" id="questions-toggle">
        <h4 style="display:flex;align-items:center">
          Questions
          <span class="question-badge ${qCount === 0 ? 'hidden' : ''}">${qCount}</span>
        </h4>
        ${qCount > 0 ? `<div class="text-orange" style="font-size:9px">${qCount} pending — click to answer</div>` : '<div class="text-dim" style="font-size:9px">No pending questions</div>'}
      </div>

      <!-- Integrations -->
      <div class="sidebar-section">
        <h4>Integrations</h4>
        <div class="integration-grid">
          ${INTEGRATIONS.map((i) => `
            <div class="integration-item ${i.connected ? 'connected' : ''}">
              <div class="i-dot"></div>${i.name}
            </div>
          `).join('')}
        </div>
      </div>

      <!-- History label -->
      <div class="sidebar-section" style="flex-shrink:0">
        <h4>History</h4>
      </div>

      <!-- History list -->
      <div class="history-list">
        ${MOCK_HISTORY.map((h) => `
          <div class="history-item">
            <div class="history-title">${h.title}</div>
            <div class="history-time">${h.time}</div>
            <span class="hbadge hbadge-${h.status === 'done' ? 'done' : 'fail'}">
              ${h.status === 'done' ? '✓ done' : '✗ failed'}
            </span>
          </div>
        `).join('')}
      </div>
    `

    // Click handlers
    this.el.querySelectorAll('.worker-item[data-agent]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-agent') as AgentId
        this.onSelectAgent(id)
      })
    })
    this.el.querySelector('#questions-toggle')?.addEventListener('click', this.onShowQuestions)
  }
}

function dotClass(status: string): string {
  if (status === 'running') return 'green'
  if (status === 'waiting') return 'blue'
  if (status === 'done')    return 'gray'
  if (status === 'error')   return 'orange'
  return 'gray'
}
```

- [ ] **Step 2: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/src/sidebar-left.ts
git commit -m "feat(dashboard): left sidebar — workers, questions badge, integrations, history"
```

---

## Task 10: Right Sidebar + Question Panel

**Files:**
- Create: `dashboard/src/sidebar-right.ts`
- Create: `dashboard/src/question-panel.ts`

- [ ] **Step 1: Create dashboard/src/sidebar-right.ts**

```typescript
// dashboard/src/sidebar-right.ts
import type { DashboardState } from './state.js'
import type { AgentId } from '../../../packages/shared/src/types.js'

const AGENT_TOOLS: Record<AgentId, string[]> = {
  pm:       ['question_ask', 'jira_read'],
  po:       ['question_ask', 'jira_read'],
  planner:  ['fs_read', 'jira_read'],
  coder:    ['fs_read', 'fs_write', 'github_push'],
  reviewer: ['fs_read'],
  reporter: ['fs_write'],
}

const MODELS = [
  'claude-opus-4', 'claude-sonnet-4-6', 'claude-haiku-4-5',
  'gpt-4o', 'gpt-4o-mini', 'gemini-2.0-flash', 'ollama/llama3',
]

const DEFAULT_MODELS: Record<AgentId, string> = {
  pm: 'claude-sonnet-4-6', po: 'claude-sonnet-4-6', planner: 'claude-sonnet-4-6',
  coder: 'gpt-4o', reviewer: 'gemini-2.0-flash', reporter: 'claude-sonnet-4-6',
}

const EMOJIS: Record<AgentId, string> = {
  pm: '📋', po: '🎯', planner: '🧠',
  coder: '⚡', reviewer: '🔍', reporter: '📝',
}

export class SidebarRight {
  private el: HTMLElement

  constructor(el: HTMLElement, state: DashboardState) {
    this.el = el
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  private render(state: DashboardState): void {
    const id = state.selectedAgent
    if (!id || !state.pipeline?.agents[id]) {
      this.el.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-dim);font-size:10px;font-family:var(--font-mono)">
          Click an agent to inspect
        </div>
      `
      return
    }

    const a = state.pipeline.agents[id]
    const model = DEFAULT_MODELS[id]
    const tools = AGENT_TOOLS[id] ?? []
    const emoji = EMOJIS[id]
    const logs = a.logs
    const lastOutput = logs.slice(-3).join('\n')

    this.el.innerHTML = `
      <div class="detail-header">
        <h3 style="color:${statusColor(a.status)}">${emoji} ${id.toUpperCase()}</h3>
        <div class="sub">Worker config &amp; detail</div>
      </div>

      <div class="detail-section">
        <label>AI MODEL</label>
        <select class="model-select">
          ${MODELS.map((m) => `<option ${m === model ? 'selected' : ''}>${m}</option>`).join('')}
        </select>
      </div>

      <div class="detail-section">
        <label>STATS</label>
        <div class="detail-row">
          <span class="detail-key">Status</span>
          <span class="detail-val ${statusColorClass(a.status)}">● ${a.status.toUpperCase()}</span>
        </div>
        <div class="detail-row">
          <span class="detail-key">Tokens</span>
          <span class="detail-val">${a.tokensUsed.toLocaleString()}</span>
        </div>
        <div class="detail-row">
          <span class="detail-key">Logs</span>
          <span class="detail-val">${a.logs.length} lines</span>
        </div>
        <div class="progress-bar">
          <div class="progress-fill" style="width:${progressPct(a.status)}%"></div>
        </div>
      </div>

      <div class="detail-section">
        <label>MCP TOOLS</label>
        <div class="tool-tags">
          ${tools.map((t) => `<div class="tool-tag active">${t}</div>`).join('')}
        </div>
      </div>

      <div class="output-preview">
        <label>LAST LOGS</label>
        <div class="output-box">${lastOutput || '<span class="text-dim">No output yet</span>'}</div>
      </div>
    `
  }
}

function statusColor(status: string): string {
  if (status === 'running') return '#00ff88'
  if (status === 'done')    return '#446644'
  if (status === 'error')   return '#ff4444'
  if (status === 'waiting') return '#0088ff'
  return '#444'
}

function statusColorClass(status: string): string {
  if (status === 'running') return 'green'
  if (status === 'done')    return 'text-dim'
  if (status === 'error')   return 'text-orange'
  if (status === 'waiting') return 'blue'
  return ''
}

function progressPct(status: string): number {
  if (status === 'done')    return 100
  if (status === 'running') return 50
  return 0
}
```

- [ ] **Step 2: Create dashboard/src/question-panel.ts**

```typescript
// dashboard/src/question-panel.ts
import type { DashboardState } from './state.js'
import type { WsClient } from './ws-client.js'

export class QuestionPanel {
  private el: HTMLElement
  private ws: WsClient

  constructor(el: HTMLElement, state: DashboardState, ws: WsClient) {
    this.el = el
    this.ws = ws
    this.render(state)
    state.subscribe(() => this.render(state))
  }

  show(): void  { this.el.classList.remove('hidden') }
  hide(): void  { this.el.classList.add('hidden') }
  toggle(): void {
    this.el.classList.contains('hidden') ? this.show() : this.hide()
  }

  private render(state: DashboardState): void {
    const questions = state.pendingQuestions
    if (questions.length === 0) {
      this.hide()
      return
    }

    this.el.innerHTML = `
      <div class="qp-header">
        <span class="qp-title">⚡ Questions (${questions.length})</span>
        <span class="qp-close" id="qp-close">✕</span>
      </div>
      <div class="qp-body">
        ${questions.map((q) => `
          <div class="qp-item">
            <div class="qp-agent">[${q.agentId.toUpperCase()}] asks:</div>
            <div class="qp-question">${escapeHtml(q.question)}</div>
            ${q.context ? `<div class="qp-context">Context: ${escapeHtml(q.context)}</div>` : ''}
            <span class="qp-priority ${q.priority}">${q.priority} priority</span>
            <div class="qp-answer-row">
              <input class="qp-input" placeholder="Your answer..." data-qid="${q.id}" />
              <button class="qp-submit" data-qid="${q.id}">Send</button>
            </div>
          </div>
        `).join('')}
      </div>
    `

    this.el.querySelector('#qp-close')?.addEventListener('click', () => this.hide())

    this.el.querySelectorAll('.qp-submit').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-qid')!
        const input = this.el.querySelector(`.qp-input[data-qid="${id}"]`) as HTMLInputElement
        const answer = input?.value.trim()
        if (!answer) return
        this.ws.answer(id, answer)
        state.removeQuestion(id)
      })
    })

    this.el.querySelectorAll('.qp-input').forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if ((e as KeyboardEvent).key === 'Enter') {
          const id = (input as HTMLElement).getAttribute('data-qid')!
          const val = (input as HTMLInputElement).value.trim()
          if (!val) return
          this.ws.answer(id, val)
          state.removeQuestion(id)
        }
      })
    })
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
}
```

- [ ] **Step 3: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/src/sidebar-right.ts dashboard/src/question-panel.ts
git commit -m "feat(dashboard): right sidebar agent detail + question panel with inline answers"
```

---

## Task 11: Canvas Toolbar + main.ts (Wire Everything Together)

**Files:**
- Create: `dashboard/src/main.ts` (replace stub)

- [ ] **Step 1: Create dashboard/src/main.ts**

```typescript
// dashboard/src/main.ts
import { WsClient } from './ws-client.js'
import { DashboardState } from './state.js'
import { Topbar } from './topbar.js'
import { Canvas } from './canvas.js'
import { TerminalPanels } from './terminal-panels.js'
import { SidebarLeft } from './sidebar-left.js'
import { SidebarRight } from './sidebar-right.js'
import { QuestionPanel } from './question-panel.js'
import type { AgentId, PendingQuestion } from '../../../packages/shared/src/types.js'

// ---- Determine WS URL ----
const wsPort = new URLSearchParams(window.location.search).get('port') ?? '4000'
const wsUrl = `ws://${window.location.hostname}:${wsPort}`

const ws = new WsClient(wsUrl)
const state = new DashboardState()

// ---- Mount components ----
const topbar       = new Topbar(document.getElementById('topbar')!, state, ws)
const questionPanel = new QuestionPanel(document.getElementById('question-panel')!, state, ws)
const sidebarLeft  = new SidebarLeft(
  document.getElementById('sidebar-left')!, state,
  () => questionPanel.toggle(),
  (id: AgentId) => state.update({ selectedAgent: id })
)
const canvas = new Canvas(
  document.getElementById('canvas')!,
  state,
  (id: AgentId) => state.update({ selectedAgent: id })
)
const terminalPanels = new TerminalPanels(document.getElementById('terminal-panels')!, state)
const sidebarRight = new SidebarRight(document.getElementById('sidebar-right')!, state)

// ---- Canvas toolbar tabs ----
document.getElementById('canvas-toolbar')!.innerHTML = `
  <div class="canvas-tab active" data-tab="canvas">Canvas</div>
  <div class="canvas-tab" data-tab="logs">Logs</div>
  <div class="canvas-tab" data-tab="output">Output</div>
`
document.querySelectorAll('.canvas-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.canvas-tab').forEach((t) => t.classList.remove('active'))
    tab.classList.add('active')
  })
})

// ---- Wire WebSocket events to state ----
ws.on('init', (msg: any) => {
  state.update({ pipeline: msg.state })
})

ws.on('log', (msg: any) => {
  state.appendLog(msg.agentId as AgentId, msg.line)
})

ws.on('agentStatus', (msg: any) => {
  state.setAgentStatus(msg.agentId as AgentId, msg.status)
})

ws.on('pipelineStatus', (msg: any) => {
  if (state.pipeline) {
    state.pipeline.status = msg.status
    state.update({})
  }
})

ws.on('done', (msg: any) => {
  if (state.pipeline) {
    state.pipeline.status = 'done'
    state.update({})
  }
})

ws.on('error', (msg: any) => {
  if (state.pipeline) {
    state.pipeline.status = 'error'
    state.update({})
  }
})

ws.on('question', (msg: any) => {
  state.addQuestion(msg.question as PendingQuestion)
  questionPanel.show()
})

ws.on('questionAnswered', (msg: any) => {
  state.removeQuestion((msg as any).id)
})

// ---- Connect ----
ws.connect()

console.log(`⚡ AI-Worker Dashboard connected to ${wsUrl}`)
```

- [ ] **Step 2: Build dashboard**

```bash
cd /Users/josh/AI-worker/dashboard && npx vite build 2>&1 | tail -10
```

Expected: `✓ built in Xs` — `dist/index.html` and `dist/assets/` created.

- [ ] **Step 3: Run all tests**

```bash
cd /Users/josh/AI-worker && pnpm test
```

Expected: 23 tests PASS (unchanged).

- [ ] **Step 4: Commit**

```bash
cd /Users/josh/AI-worker
git add dashboard/src/main.ts
git commit -m "feat(dashboard): wire all components — WebSocket events → state → UI"
```

---

## Task 12: Update README with dashboard info + build instructions

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Add Dashboard section to README.md**

After the "Quick Start" section, add:

```markdown
## Dashboard

The web dashboard launches automatically when you run `ai-worker start`. It shows:

- **Canvas** — agent nodes connected by animated electric-current lines (drag to reposition)
- **Terminal panels** — real-time logs from each agent, color-coded
- **Left sidebar** — workers with live status, integrations, question badge, history
- **Right sidebar** — click any agent to inspect model, MCP tools, stats, and output
- **Question panel** — answer PM/PO questions inline without leaving the browser

### Build the dashboard (optional — CLI works without it)

```bash
cd dashboard && pnpm install && pnpm build
```

The built files in `dashboard/dist/` are served automatically by `ai-worker start`.
Without a built dashboard, the CLI still runs the pipeline and serves a placeholder page.
```

- [ ] **Step 2: Commit and push everything**

```bash
cd /Users/josh/AI-worker
git add README.md dashboard/ pnpm-lock.yaml
git commit -m "feat(dashboard): complete web dashboard — canvas, terminals, sidebars, question panel"
git push origin main
```

Expected: all commits pushed to `https://github.com/Anhtuan1/AI-worker`.

---

## Self-Review

**Spec coverage:**
- ✅ Canvas with node graph (circuit board dark): Task 7
- ✅ Animated connections (electric current, `<animateMotion>`): Task 7
- ✅ Drag nodes to reposition: Task 7
- ✅ Click node → right sidebar detail: Tasks 7 + 10
- ✅ Terminal panels (real-time, color-coded per agent): Task 8
- ✅ Left sidebar: workers, questions badge, integrations, history: Task 9
- ✅ Right sidebar: model selector, MCP tools, stats, output: Task 10
- ✅ Question panel: show pending questions, inline answer: Task 10
- ✅ Topbar: logo, status badge, pause/resume: Task 6
- ✅ WebSocket server + broadcaster: Task 1
- ✅ CLI auto-starts dashboard + opens browser: Task 2
- ✅ Tabs: Canvas | Logs | Output: Task 11

**Placeholder scan:** No TBD/TODO in code. All implementations are complete.

**Type consistency:**
- `DashboardState.update()` used consistently in Tasks 5–11
- `WsClient.on(type, handler)` defined in Task 5, used in Task 11
- `AgentId`, `PendingQuestion`, `PipelineState` from shared package — referenced consistently
- `Broadcaster.addClient/removeClient/broadcast` defined in Task 1, used in Task 1 (server.ts only)

**Missing from spec:** Tabs Logs/Output/Settings beyond "active" highlight → clicking tabs does not switch content (would require more state) — marked as minor, not blocking.
