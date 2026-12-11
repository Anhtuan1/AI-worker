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
# Edit .env with your API keys
```

### Run your first pipeline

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

Supported providers: **Anthropic** · **OpenAI** · **Google Gemini** · **Ollama** (local)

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

**Available tools:** `fs_read`, `fs_write`, `github_push`, `github_pr`, `jira_read`, `jira_create`, `question_ask`

## CLI Reference

```
ai-worker start        Start a pipeline
  -p, --preset         Preset: dev|report|video|full|custom (default: dev)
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
ai-worker notifications Show team notifications
```

## Integrations (Plan 3)

| Integration | Status | Setup |
|-------------|--------|-------|
| GitHub | Stub (Plan 3) | `GITHUB_TOKEN` in `.env` |
| Jira | Stub (Plan 3) | `JIRA_API_TOKEN` in `.env` |
| Figma | Planned | `FIGMA_API_TOKEN` in `.env` |
| Slack | Planned | `SLACK_BOT_TOKEN` in `.env` |

## Roadmap

- **Plan 1 (current):** Core backend — MCP server, 6 agents, pipeline engine, CLI ✅
- **Plan 2:** Web dashboard — circuit-board canvas, real-time terminal panels, drag-and-drop
- **Plan 3:** Integrations — real GitHub/Jira/Figma API, collaboration webhooks, team notifications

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
