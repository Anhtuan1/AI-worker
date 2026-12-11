# ⚡ AI-Worker

> MCP-first multi-agent AI pipeline runner — build software, reports, and scripts with a team of specialized AI agents.

![Pipeline Flow](docs/images/pipeline-flow.svg)

## What is AI-Worker?

AI-Worker is a CLI-first TypeScript platform where specialized AI agents (PM, PO, Planner, Coder, Reviewer, Reporter) collaborate autonomously in a closed pipeline. Each agent uses the best AI model for its role (Claude, GPT-4o, Gemini, Ollama), communicates via the [Model Context Protocol (MCP)](https://modelcontextprotocol.io), and can ask you questions without blocking the pipeline.

## Architecture

![Architecture](docs/images/architecture.svg)

Built as a TypeScript pnpm monorepo:

| Package | Role |
|---------|------|
| `@ai-worker/shared` | Shared TypeScript types and constants |
| `@ai-worker/mcp-server` | MCP tool registry (filesystem, GitHub, Jira, Figma, question queue) |
| `@ai-worker/agent-runtime` | 6 agent implementations + 4 AI provider adapters |
| `@ai-worker/pipeline-engine` | Orchestrator, rules engine, pipeline state |
| `@ai-worker/cli` | Commander.js CLI — 8 commands |

## Dashboard Preview

![Dashboard](docs/images/dashboard-preview.svg)

> Web dashboard (Plan 2) — real-time agent monitoring, circuit-board dark aesthetic, animated connections.

## Quick Start

### Install

```bash
git clone https://github.com/Anhtuan1/AI-worker.git
cd AI-worker
pnpm install
pnpm build
```

### Configure API keys

```bash
cp .env.example .env
# Edit .env with your API keys — or point Claude at your AI proxy:
#   AI_PROXY_BASE_URL=http://localhost:8317
#   AI_PROXY_API_KEY=...
#   AI_PROXY_FORMAT=anthropic   # or openai
node packages/cli/dist/index.js check-ai   # one test prompt
```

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

## Presets

| Preset | Agents | Use Case |
|--------|--------|----------|
| `dev` | PM → Planner → Coder → Reviewer | Software development |
| `report` | PM + PO → Planner → Reporter | Business reporting |
| `video` | PM → Planner → Coder → Reviewer | Video script production |
| `full` | All 6 agents | Complete pipeline |
| `custom` | User-selected | Flexible |

## Multi-AI Support

Each agent can use a different AI model:

| Agent | Default Model | Provider |
|-------|--------------|----------|
| PM | claude-sonnet-4-6 | Anthropic |
| PO | claude-sonnet-4-6 | Anthropic |
| Planner | claude-sonnet-4-6 | Anthropic |
| Coder | gpt-4o | OpenAI |
| Reviewer | gemini-2.0-flash | Google |
| Reporter | claude-sonnet-4-6 | Anthropic |

Override per-agent in `.ai-worker/agents/<name>.json` or by editing `packages/agent-runtime/src/presets.ts`.

Supported providers: **Claude CLI** (your Claude Code login, no key) · **DeepSeek** (cheap, text only) · **Anthropic** · **OpenAI** · **Google Gemini** · **Ollama** (local)

`ai-worker init` lets you pick the provider and model by hand, per tier or per agent. See [docs/ai-providers.md](docs/ai-providers.md).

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
ai-worker serve        Dashboard + webhook receiver without a pipeline
ai-worker check-ai     Send a test prompt (checks API key / AI proxy)
ai-worker approvals    Approve or reject held pushes, PRs, tickets, messages
```

## Hands: screen control and shell

- **Screen control:** `ai-worker operate --app capcut|figma|canva|photoshop|terminal --goal "…"`. The agent sees one window, clicks and types, and stops the moment you move the mouse. It can also run code and tests visibly in a terminal. See [docs/screen-control.md](docs/screen-control.md).
- **Shell hand:** agents in a trade pack run a project's own allowlisted commands and read the output. This drives real projects, for example the TikTok Shop video desk. See [docs/shell-hand.md](docs/shell-hand.md) and [docs/pilots/tiktok-shop.md](docs/pilots/tiktok-shop.md).

## Integrations

| Integration | MCP tools | Webhook | Setup |
|-------------|-----------|---------|-------|
| GitHub | `github_push`, `github_pr`, `github_read_file` | push, PR, review, issues, failed CI | `GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET` |
| Jira Cloud | `jira_read`, `jira_create` | issue created/updated, comment | `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_WEBHOOK_SECRET` |
| Figma | `figma_read` | file update/version/comment, library publish | `FIGMA_API_TOKEN`, `FIGMA_WEBHOOK_PASSCODE` |
| Slack | `slack_send` | — | `SLACK_BOT_TOKEN` |

Setup: [docs/integrations.md](docs/integrations.md) · Webhooks and team notifications: [docs/collaboration.md](docs/collaboration.md)

## Roadmap

- **Plan 1 (current):** Core backend — MCP server, 6 agents, pipeline engine, CLI ✅
- **Plan 2:** Web dashboard — circuit-board canvas, real-time terminal panels, drag-and-drop ✅
- **Plan 3:** Integrations — real GitHub/Jira/Figma/Slack API, collaboration webhooks, team notifications, AI proxy ✅
- **Approval gate** for external writes ✅
- **Trade packs** — choose software, design, video, content, accounting, finance or consulting at `init` ✅
- **Manual AI choice** (Claude CLI, DeepSeek…), **screen control** (pointer hand) and **shell hand**. First real pilot: TikTok Shop video desk ✅
- **Next:** dashboard trade picker (`.ai-worker/jobs/01-dashboard-trade-picker.md`, built by AI-Worker itself), job contract (`company.ops`), renderers/ledger for preview trades, event-driven PM — see `docs/research/04-gaps-vs-spec.md`

## Project Structure

```
packages/
  shared/           — Shared TypeScript types and constants
  mcp-server/       — MCP Server (tool registry)
  agent-runtime/    — Agent base class + 6 implementations
  pipeline-engine/  — Orchestrator, rules engine, pipeline state
  cli/              — CLI entry point (Commander.js)
docs/
  images/           — Architecture and design diagrams
  superpowers/      — Implementation plans and design specs
.ai-worker/         — Project-local agent and rule configs
  rules/            — pipeline.json + business.json
  pipelines/        — Pipeline definitions
```

## Contributing

```bash
pnpm test          # Run all tests
pnpm build         # Build all packages
pnpm test:watch    # Watch mode
```

## License

MIT — Nguyễn Anh Tuấn
