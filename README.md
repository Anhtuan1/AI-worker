# ⚡ AI-Worker

> MCP-first multi-agent AI pipeline runner — build software, reports, and scripts with a team of specialized AI agents.

![Pipeline Flow](docs/images/pipeline-flow.svg)

## What is AI-Worker?

AI-Worker runs a company of AI agents on your own computer, from a browser workbench and from the CLI. You point it at a project folder. The team reads that folder, does the work, and leaves evidence you can open: a summary, the files they delivered, and, for a screen, screenshots.

For software the loop is closed. The planner writes the steps and, for a page, the acceptance file. The coder changes the code. The reviewer judges the diff. The tester launches the app, runs the scenario, and keeps the screenshots. A rejection names what failed and goes back to the coder. The next run still sees the last checked result, because that result is saved as a skill.

Each agent can use a different model — Claude CLI, Grok CLI, Codex CLI, Grok (xAI), DeepSeek, Anthropic, OpenAI, Gemini, an AI proxy, or Ollama. You sign in with the CLI already on this computer, or you save an API key. Agents talk to GitHub, Jira, Figma and Slack through the [Model Context Protocol (MCP)](https://modelcontextprotocol.io). A question to you does not stop the rest of the run. A push, a pull request, and a deploy wait until you approve them.

## How a software task runs

The picture above is the built-in software team: PM, Planner, Coder, Reviewer, Tester. **New task** with **Who answers** set to **The team** starts that line. A named model answers only in the side panel and does not run the team.

1. **PM** writes the scope: what is in, what "done" means, and what must stay as it is.
2. **Planner** reads the project and turns the scope into ordered steps. For a screen, the planner writes the acceptance file the tester will grade. The planner reads the PM, and is the one with the repo and shell hands, so a routed run still starts by reading the project.
3. **Coder** writes the change and the tests, and reads the planner. Two skills are attached: **Test first** (show the failure, fix it, quote the before and after) and **Minimal change** (touch only what the task needs, deliver whole files).
4. **Reviewer** checks the diff against the plan, the done criteria, and the business rules. The reviewer reads the planner and the coder, uses **Review checklist**, and stays in the code. A rejection names the file and the fix, and goes back to the coder.
5. **Tester** launches or opens the app, runs the scenario whose name matches the task, and writes `reports/ui/<feature>/latest/` (the report and the screenshots). The tester reads the planner and the coder, and uses **UI evidence**. A pass is `RESULT: PASS` with `selfGraded: no` and an acceptance file the planner wrote. A missing acceptance file, a skipped scenario on a delivered page, or no matching scenario is a rejection. The tester does not type a password and does not click pay, delete, or deploy.

**One fix inside the pass.** A reviewer rejection sends the work to the coder once; that same reviewer checks the fix. A tester rejection does the same, then the nearest earlier checker who does not drive the browser looks at the diff, and the tester checks the screen again. On this built-in team that checker is the reviewer. The pass ends there. Stop during the fix ends the pass. It does not start another round by itself.

**The next round is another full pass.** **If a reviewer rejects, try again** is on by default, and **Rounds** is 4 (any number from 1 to 99). Each round keeps the earlier reasons and can add detail. After the last counted round, the queue stops. **Until I stop** adds one more pass after a rejection, an approval, or a run with no review, until you press Stop or Cancel. An approval on a counted round does not queue another pass. With try-again turned off, a code reviewer can send the work back twice inside that single run. A tester rejection still gets one fix, then the screen is checked again.

**What the run leaves behind.**

| Where | What |
|---|---|
| `output/<run>/SUMMARY.md` | The verdict and the conversation |
| Delivered files in that run folder | The files the agents wrote, ready for **Apply** |
| `reports/ui/<feature>/latest/` | The browser report and the screenshots |
| `<project>/.ai-worker/skills/` | What the tools confirmed, for the next run |
| `<project>/.ai-worker/lessons.json` | The points a reviewer raised, shown to the agent who has to fix them |

**Results** opens on that conversation, names each changed file, and shows the screenshots as pictures. **Apply** copies new and changed files into the project. **Run again** queues the same request. Push, a pull request, and deploy stay behind an approval.

**What the team remembers.** After the run, two skills are written from tool output only. There is no extra model call. The request body is not copied. A one-line title is kept when it contains no password, token, or mail address.

- `project-knowledge` is shared. Use it when the task names a path, a screen, or a port in this project.
- `exp-<agent>` belongs to that agent. Use it when the agent continues earlier work here.

The top of each file is **Last checked result**: the latest `RESULT`, `VERDICT`, delivered path, and, when the runner printed one, the report under `reports/`. The description is the "use when" line, and it quotes the result and the verdict. Every later run sees that line. The rest of the file is added only when the task matches. The agent card shows **experienced**.

A project team you draw yourself follows the same links: **Reads results of** (`from`) and, for a reviewer, **When rejecting, send back to** (`sendBackTo`). On a team with more than one code checker, the UI recheck goes to the nearest earlier checker that does not drive the browser.

**A usage limit parks that task only.** When a model reports a usage limit, rate limit, or HTTP 429, the current call stops at once. The task goes back in line until the reset time in the error, or for 30 minutes when the error names no clock. Other tasks, including tasks in other projects, still start. After three waits the task fails. The queue note names the retry time.

The other trades (design, video, content, accounting, finance, consulting) use the same workbench and the same queue. Their teams and their evidence are described in [docs/trades.md](docs/trades.md).

## Architecture

![Architecture](docs/images/architecture.svg)

Built as a TypeScript pnpm monorepo:

| Package | Role |
|---------|------|
| `@ai-worker/shared` | Shared TypeScript types and constants |
| `@ai-worker/mcp-server` | MCP tools (files, GitHub, Jira, Figma, Slack, questions, approvals) |
| `@ai-worker/agent-runtime` | Agents, trade packs, and the AI providers |
| `@ai-worker/pipeline-engine` | Orchestrator, rules, shell hand, pipeline state |
| `@ai-worker/dashboard-server` | HTTP API, work queue, webhooks, audit log, remote access |
| `@ai-worker/cli` | Commander.js CLI (`init`, `start`, `ui`, and the rest) |
| `dashboard/` | The browser workbench (Vite) |

The workbench is the UI you use day to day. Open it with `ai-worker ui` at http://localhost:4000. The layout is described under [Dashboard](#dashboard).

## Quick Start

### Install

Node.js 22 or newer, and pnpm.

```bash
git clone https://github.com/Anhtuan1/AI-worker.git
cd AI-worker
pnpm install
pnpm build
```

### Configure API keys

```bash
cp .env.example .env
# Edit .env — or sign in from the dashboard: Settings → AI providers
#   AI_PROXY_BASE_URL=http://localhost:8317
#   AI_PROXY_API_KEY=...
#   AI_PROXY_FORMAT=anthropic   # or openai
node packages/cli/dist/index.js check-ai   # one test prompt
```

Claude CLI, Grok CLI, and Codex CLI use the login on this computer: **Settings → AI providers → Sign in**. GitHub, Jira, Figma and Slack are connected under **Settings → Integrations**. A key you type into `.env` yourself is picked up the next time the dashboard starts.

### Choose your trade

```bash
node packages/cli/dist/index.js init
```

Pick what your company does — **software, design, video, content, accounting, finance, consulting** — and the AI to use. AI-Worker creates the matching agent team in `.ai-worker/`. See [docs/trades.md](docs/trades.md).

```bash
node packages/cli/dist/index.js start --task "Landing page for a coffee subscription"
node packages/cli/dist/index.js start --trade accounting --task "Draft journal entries for these receipts"
```

Each run writes `output/<run>/SUMMARY.md`, the delivered files, and deterministic check results.

### Run your first pipeline (legacy presets)

```bash
# Development pipeline (PM + Planner + Coder + Reviewer)
node packages/cli/dist/index.js start --preset dev --task "Build a REST API for user authentication"

# Full pipeline (all 6 agents)
node packages/cli/dist/index.js start --preset full --task "Generate a sprint report from Jira PROJ"
```

### Answer questions from agents

```bash
node packages/cli/dist/index.js answer
```

### Ask the PO

```bash
node packages/cli/dist/index.js ask-po "Should we add rate limiting in v1?"
```

## Dashboard

Run your projects from the browser: add them, give work, let agents work in parallel, and turn on **always-on** so a PO agent keeps finding improvements.

```bash
node packages/cli/dist/index.js ui --open                 # http://localhost:4000
```

The window is a workbench: a title bar, an activity bar, a side bar, editor tabs, a bottom panel, and an agent panel on the right. Project views open as tabs. The URL keeps your place: `#/p/<project>/<tab>`. The picture is the **Live** tab: the team on the canvas, **Pause / Resume / Skip** for one agent, and the **Conversation** beside them.

![Workbench](docs/images/dashboard-preview.svg)

### Where to sign in and connect

**Settings** (`Ctrl+,`, or the gear at the bottom of the activity bar) is one page, top to bottom:

| Section | What you do there |
|---|---|
| Remote access | Turn on Tailscale access and issue a phone login code |
| Parallel work | How many projects may run at once |
| Always-on | Master switch for the improvement loop |
| Start with Windows | Start the dashboard at login, when the OS supports it |
| Notifications | Browser alerts when a task finishes, fails, or waits |
| AI providers | **Sign in** for Claude CLI, Grok CLI, and Codex CLI. **Save key** for DeepSeek, Grok (xAI), Anthropic, OpenAI, Gemini, and the AI proxy. **Test** sends one prompt. A saved key goes to `.env` and is not shown again. |
| Integrations | Connect **GitHub** (token, or **Connect with GitHub CLI** when `gh` is signed in), **Jira** (site, email, API token), **Figma** (personal access token), **Slack** (bot token `xoxb-`). The dashboard checks the service, then writes `.env`. Webhook secrets are optional. |
| Audit log | Every dashboard change, always-on run, and deploy |

On a project's **Team** tab, each agent's **AI** menu lists every provider, including ones that are not signed in yet. **Sign in to an AI** on that tab opens Settings. The new-project wizard uses the same list.

The right-hand **agent panel** has the composer. **Who answers** stays on **The team** (pick a project and a team, type the work, Enter sends it) or names one AI. That AI replies in the panel and does not run the team. Up and Down in the box bring back an earlier request for this project. Below the composer: approvals, an **Integrations** grid, group notifications, and run history. A name in that grid is green when the API credentials are saved. Click a name to open **Settings → Integrations**.

Keys and sign-in run only on the computer that runs AI-Worker. A signed-in phone can use the dashboard, but it cannot paste keys or start a CLI login.

The dashboard is organised **per project**.

- **🏠 Projects** (home): one card per project, showing:
  - what the project is, according to the AI;
  - its tech stack and team;
  - what is running and the last result.

  Click a card to open the project, or **＋ New project** to add one.
- **＋ New project**, in 4 steps:
  1. **Pick folder.** The AI reads the folder structure and key code files, then summarises what the project does: purpose, stack, features, structure and risks.
     - Secrets (`.env`, keys, `wp-config`…) and customer data (`data/`, backups, uploads, `*.sql`, `*.csv`, `*.log`, users or orders json…) are listed but **never read**.
     - That list goes to `.ai-worker/private.json`, and agents cannot read those files.
  2. **Describe project.** Correct the AI's description and say what work you will give the team.
  3. **Team.** The AI proposes 3–6 agents for this project and this work, built on the agent templates. For each agent you can:
     - edit its name, role and instructions;
     - choose its AI;
     - make it a reviewer, reorder it or remove it.

     You can also describe an extra agent, add one from a template, or ask for a new proposal. A flow diagram shows who reads whose results.
  4. **First task.** Give a task to one agent or to the whole team, or create the project and give work later.

  The team becomes the project's own workflow, `team`. Every agent can read the project through `peek.mjs` (private files hidden, quoted search text allowed), check syntax, run `git status`/`diff` (including `git -C` inside a subfolder), and run `pnpm`/`npm` scripts that exit: `test`, `test:e2e`, `test:e2e:ci`, `lint`, `typecheck`, `qa:*`, `build`, and `i18n:*`, plus a few arguments. `node --test` runs a project file, and one relative `node` script can run. `dev`, `start`, `watch`, `web`, seed, migration, format, and `npx` are not shell commands. The browser runner launches `dev`, `start`, `preview`, `serve`, or `web` in a subfolder, takes screenshots, then stops the server. The profile goes to `.ai-worker/profile.json`.
- **Inside a project**, with a project switcher at the top:
  - **👥 Team**: the project profile (AI summary, your description; rescan or edit) and one card per agent. Each card shows the agent's flow connections, its own **AI** (change it in place) and its skills, plus these actions:
    - **▶ Give task**: that agent does the task, the reviewers after it check, and rejected work goes back to it.
    - **💬 Chat**, **✎ Edit**, reorder and remove.

    **Fresh session** on an agent's edit form drops that agent's saved CLI conversation for this project. The next run starts a new one. Also on this tab: **🤖 AI suggests more agents**, ✨ describe an agent, 📚 add from a template.
  - **✍️ New task**: the task form for this project, with **Give to** (whole team, or one agent). The whole team starts with a router that assigns the work; someone reads the project before a checker. **If a reviewer rejects, try again** is on by default, with **Rounds** set to 4 (3, 4, or more). Each round keeps the earlier reasons and can add detail. **Until I stop** is for continuous optimization or a stream of new ideas: it does not stop by itself. Stop or Cancel ends it. Under the form, **Open work** keeps the task after the run, with one assignee and a comment thread. **Wake** runs only that assignee. Start the whole team above when a tester must send a UI fix back.
  - **📺 Live**: the run as it happens. Each agent has **Pause**, **Resume**, and **Skip** (skip stops that agent; the others continue). The canvas is the team. Beside it, **Conversation** is what they write; a note you send is read by the next agent. Refreshing the page keeps this view, including after the run has finished.
  - **📦 Results**: this project's runs. The summary opens with **Conversation** (the same thread) and names each changed file and the folder it belongs to inside the project. Screenshots open as pictures, on the summary and when you select the file. **Conversation** is also its own item in the side list. **↻ Run again** queues the same request for the whole team. Open an agent report and **↻ Run this step again** queues that step; the reviewers after it still check the work. Both buttons are on a run the reviewer rejected. **Apply** copies new and changed files into the project. **⬆ Deploy** and **↪ Follow up** sit beside them. The queue is on **New task**.
  - **💡 Backlog**: PO proposals and your ideas.
  - **⚙️ Project settings**: always-on and AI, auto-apply, rules, advanced workflows, remove project.
- **Agents learn.** After a run, the last checked result is saved as a skill under `.ai-worker/skills/`. The details, including which skill each software agent starts with, are in [How a software task runs](#how-a-software-task-runs). The card shows **🧠 experienced** when an experience skill is attached.
- **Global pages**, reachable from anywhere (with **← project** to go back):
  - 📚 Agent library: the templates.
  - 🧩 Skill: the skill library.
  - ⚙ Settings: the page in [Where to sign in and connect](#where-to-sign-in-and-connect).

### Workbench layout (VS Code / Antigravity style)

| Area | What it holds |
|---|---|
| Title bar | Command center (search projects, runs, commands), run status with pause/stop, always-on switch, layout toggles |
| Activity bar (left) | Explorer · Runs · Improvement loop · Library; Agent and Settings at the bottom |
| Side bar | Explorer: project tree (views, team agents) and open editors. Runs: running / waiting / queued / recent. Loop: per-project always-on switches and "Run one cycle". Library: agents, skills |
| Editor | Every view opens as a closable tab. **Live** draws the team, per-agent Pause / Resume / Skip, and Conversation. **Results** shows that conversation again, the changed files, and screenshots as pictures |
| Panel (bottom) | Terminal (each agent's output), Output (detailed log), Problems (failed or rejected runs), Queue |
| Agent panel (right) | Composer: project, **Who answers** (the team, or one named AI), and the request. Enter sends it. Up and Down recall an earlier request. Then approvals, the Integrations grid (click a name to connect it), group notifications, run history |
| Status bar | Connection, current project, running / max, waiting approvals, problems, always-on |

Shortcuts:

| Keys | What they do |
|---|---|
| `Ctrl+Shift+P` / `F1` | Commands |
| `Ctrl+P` | Go to file (type `>` for commands) |
| `Ctrl+Shift+F` | Search in files |
| `Ctrl+I` | Edit the selection with AI (shows a diff: accept or reject) |
| `Ctrl+Alt+E` | Explain the selection with AI (AI panel) |
| `Ctrl+Shift+B` | Run a task (npm/pnpm scripts, composer, make, `.ai-worker/tasks.json`) |
| `Ctrl+K V` | Markdown preview to the side |
| `Ctrl+Shift+O` | Go to a function, class or heading in the open file |
| `Ctrl+Alt+T` (or `#` in Ctrl+P) | Go to a function, class or type anywhere in the project (the browser keeps Ctrl+T for new tabs) |
| `Ctrl+Alt+H` | Git history (commit graph, search by message or author) |
| `Shift+Alt+F` | Format the file with Prettier (JS/TS, JSON, CSS, HTML, Markdown, YAML; keeps your quote and semicolon style) |
| `Ctrl+\` | Split right: open a second file beside the current one |
| `` Ctrl+Shift+` `` | New terminal |
| `Ctrl+Shift+X` | Extensions |
| `Ctrl+Shift+G` | Source Control (Git extension) |
| `` Ctrl+` `` | Terminal |
| `Ctrl+S` / `Ctrl+K S` | Save / save all |
| `Ctrl+G` | Go to line |
| `Alt+Z` | Word wrap |
| `Ctrl+B` / `Ctrl+J` / `Ctrl+Alt+B` | Side bar / panel / agent panel |
| `Ctrl+K Ctrl+T` | Color theme |
| `Ctrl+K Z` | Zen mode |
| `Ctrl+K Ctrl+S` | All shortcuts |
| `Ctrl+Shift+E` / `Ctrl+Shift+R` | Explorer / runs |
| `Ctrl+Shift+N` | New task |
| `Ctrl+1…6` | Project views |
| `Ctrl+PageUp/PageDown` | Switch tabs |
| `Alt+W` | Close tab |
| `Ctrl+,` | Settings |

Layout:

- Drag the edges of the side bar, panel and agent panel to resize them; double-click an edge to reset it.
- The layout and open tabs are remembered.
- On a phone, the activity bar moves to the bottom, and the side bar and agent panel open as drawers.

#### Editor, files, search, terminal

- **Files**: under each project in the Explorer.
  - Right-click for new file or folder, rename, delete, copy path, open in terminal, or ask the AI team about a file.
  - Delete moves the file to `<project>/.ai-worker/trash/`; nothing is really deleted.
- **Editor**: CodeMirror, with syntax colors for TS/JS, PHP, Python, HTML, CSS, JSON and Markdown.
  - `●` on a tab marks unsaved changes.
  - Each save keeps the previous version in `~/.ai-worker/file-history/`.
  - If an agent changed the file after you opened it, saving asks first (overwrite or reload).
  - Files with no unsaved edits reload by themselves after a run.
  - Images show as a preview.
- **Search** (`Ctrl+Shift+F`): case, whole word, regex and *files to include*. Skips `node_modules`, `dist`, `.git` and the like.
- **Terminal** (panel → TERMINAL): runs a command in the selected project folder (PowerShell on Windows).
  - Output streams live; `Ctrl+C` stops the command; ↑/↓ browse the history.
- **Preferences** (⚙ → Preferences): theme, zoom, font size, tab size, word wrap, line numbers, auto save.

Writing files and running commands work only from this computer. A signed-in phone can read but not change anything.

#### AI in the editor, tasks, problems

- **Ctrl+I** asks the project's AI to rewrite the selected code, or to write new code at the cursor.
  - The change shows as a diff. **Accept** puts it in the editor; it is not saved until you press Ctrl+S, and Ctrl+Z undoes it.
  - If the project's model needs an API key that is not set, it falls back to the Claude CLI login.
- **Ctrl+Alt+E** explains the selection, or the whole file, in the **AI** panel. Ask follow-up questions there.
- **🤖** in the breadcrumbs gives the selection to the AI team as a task.
- **Run Task** (`Ctrl+Shift+B`) lists the project's scripts and runs the chosen one in the terminal. Add your own in `.ai-worker/tasks.json`:
  ```json
  {"tasks": [{"label": "Lint PHP", "command": "php -l index.php"}]}
  ```
- **Problems**: errors printed in the terminal go to the Problems panel, with a link to the file and line. Recognised formats: tsc, `file:line:col` (eslint, gcc, …), PHP and Python.
- **Outline**: functions, classes and headings of the open file, under Explorer.
- **Git markers**: a colour bar beside the line numbers shows each line's change since the last commit. Green means added, blue means changed, and a red tick means deleted.
- **Replace across files**: in Search, the ▸ button opens the Replace box. ⇄ replaces in one file; **⇄ All** replaces everywhere.
  - Each replace first shows how many changes it will make in how many files, and asks before writing.
  - The old versions are kept in `~/.ai-worker/file-history/`.
  - `$1` works in regex mode only.
- **Terminals**: open as many as you need with ＋ New. A task started while a terminal is busy opens a new one instead of interrupting it.
- **Format on save**: turn it on in Preferences.
- **Timeline**: under Explorer, every git commit of the open file plus the versions kept before each save or replace. Click one to compare it with the file now, and **↶ Restore** it if you want it back.
- **Compare**: side-by-side view that hides unchanged lines. Open it from the command palette (*Compare with HEAD*, *Compare Unsaved Changes with Saved File*) or from a run's delivered file (**⇆ Compare in editor**).
- **Clickable paths**: file paths in terminal output (`src/a.ts:12:3`, `C:\proj\x.php(40)`) are links that open the file at that line and column.
- **Right editor group tabs**: Ctrl+\ adds files to the right group; each has its own tab (middle-click closes).
  - Drag a tab to the right part of the editor to move it to the right group; drag it back to the main editor to return it.
  - A file with unsaved edits must be saved before it can move.
- **Git history** (Git plugin, Ctrl+Alt+H): commit graph with branches and tags. Click a commit for its files; click a file to compare it with the version before.
- **Run statistics** (Welcome page, or *View: Run Statistics*): runs per day for the last 14 days, how often reviewers approved, typical and total run time, per-project table and the slowest runs.
- **Welcome**: the home page shows start actions, recently opened files and the keys worth knowing.

#### Extensions (plugins)

The Extensions view (`Ctrl+Shift+X`) installs plugins from three places:

- The bundled catalog in [`plugins/`](plugins/):
  - **Git — Source Control**
  - **TODO Tree**
  - **Theme Pack**
  - **Project Notes**
- A folder on this computer.
- A `.zip` URL or a git URL.

A plugin can add side bar views, editor tabs, panel tabs, commands, status bar items, color themes, and its own server routes. See [plugins/README.md](plugins/README.md) to write one.

Installed plugins are kept in `~/.ai-worker/plugins/`.


**∞ Improvement loop** (activity bar, or `#/loop`) shows the always-on cycle — Discover → Propose → Build → Review → Learn → again — with each project's switch, mode, today's runs, recent loop activity and **▶ Run one cycle now**. A project whose folder is AI-Worker itself is marked **self**: add AI-Worker as a project and turn its loop on to let the system keep proposing improvements to itself (propose mode: you approve each one).

Inside a project, the tabs from earlier versions are still available:
- *Results*: conversation, where the code changed, screenshots as pictures, **↻ Run again**, **↻ Run this step again**, diff, **Apply**, **⬆ Deploy**, **↪ Follow up**.
- *Workflow & Agent* (under ⚙️ Project settings): workflow library, starter tasks, allowed commands.

### Always-on

Per project, in **⚙️ Project settings**:

- **When the backlog has fewer than 3 open items**, the built-in `po` team reads the project, its past runs and the backlog, then writes 3–6 proposals. Each proposal has the reason, impact, effort and risk. A critic agent removes weak proposals.
  - The PO reads through `trades/po/tools/peek.mjs` (read-only).
  - Private files are never shown: `.env*`, keys, backups, and every pattern listed in `<project>/.ai-worker/private.json`.
- **Approved items are built one after another** by the project's team, best value first. Each backlog item follows its run to done or failed.
- **Modes**:
  - *Propose only* (default): you press Approve or Do it now.
  - *Build*: low- and medium-risk proposals are approved and built automatically. High-risk proposals always wait for you.
- **Deploy after building** is off by default. It can be set to "when I approve" or "automatically when the reviewer approves"; either way it needs the project's `.ai-worker/deploy.json`.
- **Limits**: a maximum number of runs per day and a gap between runs. The master switch in the top bar stops always-on everywhere.

Always-on works while the dashboard server runs. To keep it running, turn on **Settings → Start with Windows** (or run `ai-worker autostart on`). It puts a hidden launcher in your Startup folder; the server log goes to `~/.ai-worker/server.log`.

When a model hits its usage limit, that one task waits until the reset time and the rest of the queue keeps going. See [How a software task runs](#how-a-software-task-runs).

### Agents and their flow
- **Agent tab**: the template library. It has 16 ready-made agents in 7 groups: Product Owner, Requirements analyst, PHP developer, Frontend developer, Node.js backend developer, DevOps, QA tester, Security reviewer, Code reviewer, SEO strategist, Content writer, Content editor, Translator, Data analyst, UX designer, Sales copywriter.
  - Each template has a role, what it takes in (⇢), what it hands over (⇢), the AI tier, reviewer or not, skills and instructions.
  - You can copy a built-in template to edit it, or create, edit and delete your own templates (`~/.ai-worker/agent-templates/*.md`, same format as `agent-templates/`).
  - **✨ Create from description**: describe the agent in plain words and the AI writes the template.
  - **＋ Add to workflow** puts the template into any project's workflow.
- The project's **👥 Team** tab (and *Workflow & Agent* under Project settings) shows the **flow diagram** of the workflow:
  - run order;
  - blue arcs: whose results an agent reads;
  - red dashed arcs: where a reviewer sends rejected work back.
  - Click an agent box in the diagram to edit that agent.
- Add agents in three ways:
  - **📚 Add from template**;
  - **✨ Describe to create an agent**: the AI also connects it — where it runs, what it reads, who fixes its rejections;
  - **＋ Blank agent**.
  You review the result before it is saved.
- Each agent's **🔗 Connections** set:
  - "Runs after";
  - "Reads results of": which earlier agents it reads; none means every earlier step;
  - for reviewers, "When rejecting, send back to".
  These are stored as `from` / `sendBackTo` in `trade.json`, and the engine follows them.
- Adding an agent never changes who fixes an existing reviewer's rejections: that reviewer is pinned to its previous agent.
- **💾 Save as template** saves any agent of a workflow into the library.

### Phone and remote access (Tailscale)

The dashboard works on phones. Inside a project, the tabs become a bottom bar. Results show the list first, then one run with "← All runs". It can be added to the home screen as an app.

To use it away from the computer:
1. Install [Tailscale](https://tailscale.com/download) on the computer and on the phone, and sign in with the same account on both.
2. On the computer, go to **⚙ Settings → 📱 Remote access** and turn it on. The panel shows the phone address, `http://100.x.y.z:4000`.
3. Press **🔑 Get a login code**. On the phone, open that address and type the 6-digit code. The code works once, expires after 10 minutes, and is burned after 5 wrong tries.

How access is protected:
- Remote access is **off by default**. While it is off, only this computer can use AI-Worker. Webhooks are the only exception, and they check their own signatures.
- When it is on, a request from another machine is accepted only if:
  - it comes from a Tailscale address (100.64.0.0/10, fd7a:115c:a1e0::/48), or through `tailscale serve` on a `*.ts.net` name;
  - and it carries a signed-in device's cookie. The cookie is HttpOnly and SameSite=Strict, and only its hash is stored in `~/.ai-worker/remote.json`.
- Requests from other sites' pages are refused.
- Signed-in devices are listed in Settings, and **Sign out** locks a device out at once.
- Only the computer itself can change remote access, the device list or start-with-Windows.
- For phone notifications and a real app icon, phones need https. Run `tailscale serve --bg 4000` once on the computer, then open `https://<computer>.<tailnet>.ts.net` on the phone.
- Windows may ask whether Node.js may accept connections. Allow it for **private networks**, otherwise the phone cannot reach the computer.

### Lessons, audit log, queue order
- **Lessons**: every time a reviewer rejects work, the points it raised are kept in `.ai-worker/lessons.json` and shown to the agent that made the mistake in later runs. In **Project settings → Rules → 🎓 Lessons** turn one into a rule or delete it.
- **Audit log**: every change made through the dashboard, every always-on run and every deploy is listed in **Settings → Audit log** (`~/.ai-worker/audit.jsonl`).
- **Queue order**: waiting tasks have ⤒ ↑ ↓ buttons; a deploy step moves with its task.
- **Ask the PO**: **Backlog → 💬 Ask the PO**. The PO sees your goal and the backlog and can read the code; "＋ Make it an idea" puts the answer in the backlog.
- **Deploy safety**: deploying an older run never copies its files over project files changed after it; the newer project version is deployed and marked in the report.

Files kept in `<project>/.ai-worker/`:
- `backlog.json`, `autopilot.json` and `autopilot-state.json`: the backlog and the always-on settings.
- `deploy.json`: how to deploy.
- `private.json`: files the agents must never see.

Global files kept in `~/.ai-worker/`:
- `queue.json`: the work queue.
- `settings.json`: the global settings.

Everything works only from this machine: requests from other hosts or other sites' pages are refused. `ai-worker start` also opens the dashboard, for watching only.

### Build the dashboard (optional — CLI works without it)

```bash
cd dashboard && pnpm install && pnpm build
```

The built files in `dashboard/dist/` are served automatically by `ai-worker start`.
Without a built dashboard, the CLI still runs the pipeline and serves a placeholder page.

## Presets

| Preset | Agents | Use Case |
|--------|--------|----------|
| `dev` | PM → Planner → Coder → Reviewer | Software development |
| `report` | PM + PO → Planner → Reporter | Business reporting |
| `video` | PM → Planner → Coder → Reviewer | Video script production |
| `full` | All 6 agents | Complete pipeline |
| `custom` | User-selected | Flexible |

The software **trade** (what `init` creates) is separate from these presets. Its order is PM → Planner → Coder → Reviewer → Tester. How a rejection is fixed, how many rounds run, and where the screenshots and skills go is in [How a software task runs](#how-a-software-task-runs).

## Multi-AI Support

Sign in and save keys in the dashboard: **Settings → AI providers**. On **Team**, pick a model per agent. The menu lists every provider. A provider that still needs a login shows as not ready until you sign in or save its key.

| Provider | How you connect | Images |
|---|---|---|
| Claude CLI | **Sign in** (`claude auth login`). Models `claude-cli/sonnet`, `claude-cli/haiku`, `claude-cli/opus` | yes |
| Grok CLI | **Sign in** (`grok login`). Models `grok-cli/grok-4.7`, `grok-cli/grok-4.7-build-fast`, `grok-cli/grok-4.6` | yes |
| Codex CLI | **Sign in** (`codex login`). Models `codex-cli/gpt-6-luna`, `codex-cli/gpt-5.6-luna` | yes |
| Grok (xAI API) | `XAI_API_KEY`. Models `grok-4.7`, `grok-4.3`, `grok-4.20` | yes |
| DeepSeek | `DEEPSEEK_API_KEY`. Text only | no |
| AI proxy | `AI_PROXY_BASE_URL` (and key, format) | yes |
| Anthropic, OpenAI, Gemini | The matching API key | yes |
| Ollama | A local Ollama server | depends on the model |

`ai-worker init` asks for the same choice on the command line, per tier or per agent. The choice is stored in `.ai-worker/company.json` and `.ai-worker/agents/<id>.json`. Details, including what each CLI call does: [docs/ai-providers.md](docs/ai-providers.md).

The old `--preset` pipelines still ship with fixed models (PM, PO, Planner and Reporter on Claude, Coder on GPT-4o, Reviewer on Gemini). A project created with `init` or the new-project wizard uses the models you picked there.

Claude models can go through an AI proxy (Anthropic-format or OpenAI-compatible). See [docs/integrations.md](docs/integrations.md#ai-proxy-for-claude).

## Project Management

```bash
# Add a project
node packages/cli/dist/index.js projects add ./my-app

# List projects
node packages/cli/dist/index.js projects list

# Switch active project
node packages/cli/dist/index.js projects use my-app

# Run pipeline in a specific project
node packages/cli/dist/index.js start --preset dev --project my-app --task "Add login page"
```

## Pipeline Rules

Rules are defined in `.ai-worker/rules/pipeline.json` and `.ai-worker/rules/business.json`.

### Pipeline rules (flow control)
```json
{ "id": "coder-waits-planner", "type": "dependency", "agent": "coder", "waitFor": "planner" }
{ "id": "retry-on-fail", "type": "retry", "agent": "*", "maxRetries": 3 }
{ "id": "max-runtime", "type": "timeout", "agent": "*", "maxSeconds": 300 }
```

### Business rules (quality gates)
```json
{ "id": "require-tests", "description": "Every feature must include unit tests", "enforcer": "reviewer" }
{ "id": "no-gpl", "description": "No GPL-licensed dependencies", "enforcer": "reviewer" }
```

## MCP Server (Claude Desktop / Cursor)

Use AI-Worker as an MCP server for Claude Desktop or Cursor:

```bash
node packages/cli/dist/index.js mcp-server
```

Add to Claude Desktop config (`~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ai-worker": {
      "command": "node",
      "args": ["/path/to/AI-worker/packages/cli/dist/index.js", "mcp-server"]
    }
  }
}
```

**Available tools:** `fs_read`, `fs_write`, `github_push`, `github_pr`, `github_read_file`, `jira_read`, `jira_create`, `figma_read`, `slack_send`, `notifications_list`, `approval_status`, `question_ask`

Pushes, PRs, Jira tickets and Slack messages wait for your approval (`ai-worker approvals` or the dashboard).

## CLI Reference

```
ai-worker init         Choose trade(s) and AI; creates the agent team
ai-worker trades       List trade packs (show <id>, validate <dir>)
ai-worker start        Start a pipeline
  --trade              Trade pack (default: from init)
  -p, --preset         Legacy preset: dev|report|video|full|custom
  -t, --task           Task description
  --project            Project name to run in

ai-worker answer       Answer pending questions from PM/PO agents
ai-worker ask-po       Ask the PO agent a product question
ai-worker agents list  List all available agents
ai-worker projects     Manage project folders
  add <path>           Add a project (--name optional)
  list                 List all projects
  use <name>           Switch active project
  remove <name>        Remove a project
ai-worker history      Show pipeline run history
ai-worker mcp-server   Start MCP server (stdio mode)
ai-worker notifications Show team notifications (--all, --read, --status)
ai-worker ui (serve)   Dashboard: start runs, watch, see results; also the webhook receiver
ai-worker autostart    Start the dashboard when you log in to Windows (on | off | status)
ai-worker check-ai     Send a test prompt (checks API key / AI proxy)
ai-worker approvals    Approve or reject held pushes, PRs, tickets, messages
```

## Hands: screen control and shell

- **Screen control:** `ai-worker operate --app capcut|figma|canva|photoshop|terminal --goal "…"`. The agent sees one window, clicks and types, and stops the moment you move the mouse. It can also run code and tests visibly in a terminal. See [docs/screen-control.md](docs/screen-control.md).
- **Shell hand:** agents in a trade pack run a project's own allowlisted commands and read the output. This drives real projects, for example the TikTok Shop video desk. See [docs/shell-hand.md](docs/shell-hand.md) and [docs/pilots/tiktok-shop.md](docs/pilots/tiktok-shop.md).

## Integrations

Connect them in **Settings → Integrations**, or click the name in the agent panel. GitHub can use the GitHub CLI login already on this computer. The other three need a token (Jira also needs the site URL and the account email). The dashboard calls the service first, then saves the value in `.env`. It is not shown again. A sample value copied from `.env.example` is rejected. Webhook secrets are optional; until one is set, that webhook answers `503`.

| Integration | MCP tools | Webhook | What you enter |
|-------------|-----------|---------|-------|
| GitHub | `github_push`, `github_pr`, `github_read_file` | push, PR, review, issues, failed CI | `GITHUB_TOKEN`, or **Connect with GitHub CLI**. Optional `GITHUB_WEBHOOK_SECRET` |
| Jira Cloud | `jira_read`, `jira_create` | issue created/updated, comment | `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`. Optional `JIRA_WEBHOOK_SECRET` |
| Figma | `figma_read` | file update/version/comment, library publish | `FIGMA_API_TOKEN`. Optional `FIGMA_WEBHOOK_PASSCODE` |
| Slack | `slack_send` | — | `SLACK_BOT_TOKEN` (`xoxb-`) |

Env names and webhook URLs: [docs/integrations.md](docs/integrations.md) · [docs/collaboration.md](docs/collaboration.md)

## Roadmap

- **Plan 1 (current):** Core backend — MCP server, 6 agents, pipeline engine, CLI ✅
- **Plan 2:** Web dashboard — workbench (editor, terminal, search), live run view, queue ✅
- **Plan 3:** Integrations — real GitHub/Jira/Figma/Slack API, collaboration webhooks, team notifications, AI proxy ✅
- **Approval gate** for external writes ✅
- **Trade packs** — choose software, design, video, content, accounting, finance or consulting at `init` ✅
- **Manual AI choice** (Claude CLI, DeepSeek…), **screen control** (pointer hand) and **shell hand**. First real pilot: TikTok Shop video desk ✅
- **Next:** dashboard trade picker (`.ai-worker/jobs/01-dashboard-trade-picker.md`, built by AI-Worker itself), job contract (`company.ops`), renderers/ledger for preview trades, event-driven PM — see `docs/research/04-gaps-vs-spec.md`

## Project Structure

```
dashboard/          — Browser workbench (Vite)
packages/
  shared/           — Shared TypeScript types and constants
  mcp-server/       — MCP server and integration clients
  agent-runtime/    — Agents, trade packs, AI providers
  pipeline-engine/  — Orchestrator, rules, shell hand
  dashboard-server/ — HTTP API, queue, webhooks, audit
  cli/              — CLI entry point (Commander.js)
docs/               — Guides (providers, trades, integrations, research)
.ai-worker/         — This repo's own company config (agents, rules)
```

## Contributing

```bash
pnpm test          # Run all tests
pnpm build         # Build all packages
pnpm test:watch    # Watch mode
```

## License

MIT — Nguyễn Anh Tuấn
