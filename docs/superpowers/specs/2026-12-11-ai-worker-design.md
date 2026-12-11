# AI-Worker — MCP-first Multi-Agent Platform

**Date:** 2026-12-11  
**Author:** Nguyễn Anh Tuấn  
**Status:** Approved

---

## Overview

AI-Worker is a CLI-first, TypeScript/Node.js platform that orchestrates multiple AI agents working in a closed pipeline to produce software, reports, or video scripts. It is built on the Anthropic Model Context Protocol (MCP) standard — agents communicate via MCP, and the core MCP Server can be connected directly by Claude Desktop, Cursor, or any MCP-compatible client.

**Core value:** A team of specialized AI agents (PM, PO, Planner, Coder, Reviewer, Reporter, etc.) collaborate autonomously in a visual workflow. Users observe in real-time via a web dashboard, answer async questions from agents without blocking the pipeline, and get notified of team collaboration events.

---

## 1. Architecture

```
CLI (entry point: `ai-worker`)
  └── Pipeline Engine (orchestrator)
        ├── MCP Server          — tool registry, Anthropic-standard
        │     ├── jira_read / jira_create
        │     ├── figma_read
        │     ├── github_pr / github_push / github_webhook
        │     ├── slack_send
        │     ├── fs_read / fs_write
        │     └── notion_read / notion_write
        ├── Agent Runtime       — each agent is an MCP Client
        │     ├── PM Agent
        │     ├── PO Agent
        │     ├── Planner Agent
        │     ├── Coder Agent
        │     ├── Reviewer Agent
        │     └── Reporter Agent
        ├── Rules Engine        — pipeline rules + business rules
        ├── Question Queue      — async user questions, non-blocking
        ├── Collaboration Bus   — GitHub webhooks, team notifications
        └── Dashboard Server    — WebSocket → web browser UI
```

### Key principles

- **MCP-first:** Every tool (Jira, Figma, GitHub, filesystem) is a registered MCP tool. Agents call tools via MCP protocol — no direct API calls in agent code.
- **CLI entry point:** `ai-worker start [--preset dev|report|video|full|custom]`
- **Non-blocking questions:** When PM/PO raises a question for the user, it goes to the Question Queue. Other agents continue working. User answers whenever ready.
- **Rules as config:** Both pipeline rules and business rules are JSON files in `.ai-worker/rules/`, editable without code changes.

---

## 2. Role Presets & Agent System

### Built-in presets

| Preset | Agents | Use case |
|--------|--------|----------|
| `dev` | PM + Planner + Coder + Reviewer | Software development |
| `report` | PM + PO + Analyst + Reporter | Business reporting |
| `video` | PM + Scriptwriter + ScriptEditor + Reviewer | Video script production (script only, no rendering in v1) |
| `full` | All agents | Complete pipeline |
| `custom` | User-selected | Flexible |

Run with: `ai-worker start --preset dev`  
Or interactively: `ai-worker start` → shows selection UI in terminal.

### Agent structure

Each agent is defined in `.ai-worker/agents/<name>.json`:

```json
{
  "id": "coder",
  "name": "Coder",
  "emoji": "⚡",
  "role": "Writes code based on the plan produced by the Planner.",
  "model": "gpt-4o",
  "provider": "openai",
  "tools": ["fs_read", "fs_write", "github_pr"],
  "color": "#0088ff",
  "maxRetries": 3
}
```

**Model options per agent:** `claude-opus-4`, `claude-sonnet-4-6`, `gpt-4o`, `gpt-4o-mini`, `gemini-2.0-flash`, `ollama/<model>`. Switchable at runtime from the dashboard.

### PM & PO — special agents

- **PM (Project Manager):** Tracks progress, assigns tasks to agents, enforces timeline. Runs continuously alongside the pipeline.
- **PO (Product Owner):** Holds product vision and business rules. Consulted by other agents before major decisions. Can raise questions to the user and analyze sprint progress.
- Both can raise **async questions** to the Question Queue. These are non-blocking — the pipeline continues, and agents receive answers when available.
- PO exposes a `/ask-po` command: `ai-worker ask-po "Should we add pagination to this endpoint?"`

---

## 3. Pipeline & Rules Engine

### Pipeline rules (flow control)

Defined in `.ai-worker/rules/pipeline.json`:

```json
{
  "rules": [
    { "id": "coder-waits-planner", "type": "dependency", "agent": "coder", "waitFor": "planner", "condition": "completed" },
    { "id": "retry-on-review-fail", "type": "retry", "agent": "coder", "trigger": "reviewer.rejected", "maxRetries": 3 },
    { "id": "max-runtime", "type": "timeout", "agent": "*", "maxSeconds": 300 }
  ]
}
```

### Business rules (quality gates)

Defined in `.ai-worker/rules/business.json`:

```json
{
  "rules": [
    { "id": "require-tests", "description": "Every feature must include unit tests", "enforcer": "reviewer" },
    { "id": "no-gpl", "description": "No GPL-licensed dependencies", "enforcer": "reviewer" },
    { "id": "lint-before-review", "description": "Code must pass ESLint before Reviewer runs", "enforcer": "pipeline" }
  ]
}
```

Rules are enforced automatically — agents have access to them via the MCP `rules_read` tool.

---

## 4. Question Queue (Async User Interaction)

When PM or PO needs user input:

1. Agent calls MCP tool `question_ask({ question, context, priority, blocking: false })`
2. Question added to `~/.ai-worker/questions.db` with status `pending`
3. Dashboard shows a **Question Panel** — badge count on sidebar
4. Pipeline continues with other tasks
5. User answers in dashboard or CLI: `ai-worker answer`
6. Agent receives answer, resumes its task

**Priority levels:** `low` (agent can proceed with assumption), `medium` (wait max 10min then assume), `high` (wait until answered)

---

## 5. Collaboration Layer

Tracks team activity and notifies the user when relevant events happen.

### GitHub integration
- Webhook listener runs as part of the Dashboard Server
- On `push` event: PM agent is notified, analyzes diff, creates notification
- On `pull_request` event: Reviewer agent can be triggered automatically
- Dashboard shows: *"Dev B pushed: auth-module — 3 files changed [view diff]"*

### Notification types
| Event | Source | Action |
|-------|--------|--------|
| Team push | GitHub webhook | PM analyzes, notifies user |
| Jira ticket updated | Jira webhook | PO notified, may raise question |
| Figma design changed | Figma webhook | Planner notified |
| Slack message (mention) | Slack events API | Added to Question Queue |

All notifications visible in dashboard sidebar and CLI via `ai-worker notifications`.

---

## 6. Web Dashboard

### Layout (4 zones)

```
┌─────────────────────────────────────────────────────────────┐
│ TOPBAR: logo | pipeline name | status | pause | new pipeline │
├──────────────┬──────────────────────────────┬───────────────┤
│ LEFT SIDEBAR │       CANVAS (main)          │ RIGHT SIDEBAR │
│              │                              │               │
│ Workers      │  Node graph                  │ Agent detail  │
│ Integrations │  (circuit board dark)        │ Model select  │
│ Questions ⚡ │  Animated connections         │ MCP tools     │
│ History      │  Drag to connect agents      │ Rules         │
│              │                              │ Question Queue│
│              ├──────────────────────────────┤ Output preview│
│              │  TERMINAL PANELS (bottom)    │               │
│              │  Log real-time per agent     │               │
└──────────────┴──────────────────────────────┴───────────────┘
```

### Canvas behavior
- Agents rendered as glowing nodes (Circuit Board Dark aesthetic)
- Connections animated with flowing particles (electric current effect)
- Active connections: bright + fast particles; idle: dim + no particles
- Drag nodes to reposition; drag from port to port to create connections
- Click node → right sidebar shows detail
- `+` button to add new agent node

### Terminal panels
- One panel per active agent (split horizontally)
- Real-time log stream via WebSocket
- Color-coded per agent (green=PM, blue=Coder, orange=Reviewer, purple=Reporter...)
- Tabs: Canvas | Logs | Output | Settings

### Question panel
- Badge on left sidebar showing pending question count
- Each question shows: asking agent, question text, context, priority
- User types answer inline → submitted to Question Queue

---

## 7. CLI Interface

```bash
# Start with preset
ai-worker start --preset dev

# Start and specify task
ai-worker start --preset dev --task "Build auth module from Jira PROJ-42"

# Interactive question answering
ai-worker answer

# Ask PO directly
ai-worker ask-po "Should we support OAuth in v1?"

# View notifications from team
ai-worker notifications

# View history
ai-worker history

# List/manage agents
ai-worker agents list
ai-worker agents add --config ./my-agent.json

# MCP server only (for Claude Desktop / Cursor)
ai-worker mcp-server
```

---

## 8. Data & Storage

| Data | Location | Format |
|------|----------|--------|
| Pipeline configs | `.ai-worker/pipelines/` | JSON |
| Agent configs | `.ai-worker/agents/` | JSON |
| Pipeline rules | `.ai-worker/rules/pipeline.json` | JSON |
| Business rules | `.ai-worker/rules/business.json` | JSON |
| Run history | `~/.ai-worker/history.db` | SQLite |
| Question queue | `~/.ai-worker/questions.db` | SQLite |
| Credentials | `.env` (never committed) | env vars |
| Output artifacts | `./output/<run-id>/` | files |

---

## 9. Project Structure (Monorepo)

```
ai-worker/
├── packages/
│   ├── cli/              — CLI entry point (commander.js)
│   ├── mcp-server/       — MCP Server (tools registry)
│   ├── pipeline-engine/  — Orchestrator, rules engine
│   ├── agent-runtime/    — Agent base class + implementations
│   ├── dashboard-server/ — Express + WebSocket server
│   └── shared/           — Types, constants, utilities
├── dashboard/            — Web UI (Vite + vanilla TS)
├── .ai-worker/
│   ├── agents/           — Agent config files
│   ├── pipelines/        — Pipeline definitions
│   └── rules/            — Rule files
├── docs/
│   └── superpowers/specs/
├── .env.example
└── README.md
```

---

## 10. Tech Stack

| Layer | Technology |
|-------|-----------|
| Language | TypeScript 5.x |
| Runtime | Node.js 22+ |
| MCP | `@anthropic-ai/sdk` (MCP Server/Client) |
| CLI | `commander.js` + `ink` (rich TUI) + `chalk` |
| AI providers | Anthropic SDK, OpenAI SDK, Google Generative AI SDK, Ollama |
| AI proxy | `llm` CLI or `aichat` as optional proxy layer |
| Dashboard server | Express + `ws` (WebSocket) |
| Dashboard UI | Vite + vanilla TypeScript + CSS |
| Database | `better-sqlite3` |
| Package manager | `pnpm` workspaces |
| Build | `tsup` |
| Test | `vitest` |

---

## 11. Documentation Plan

- `README.md` — Quick start, overview
- `docs/getting-started.md` — Installation, first pipeline
- `docs/agents.md` — Agent types, how to create custom agents
- `docs/rules.md` — Pipeline rules & business rules reference
- `docs/integrations.md` — Jira, Figma, GitHub, Slack setup
- `docs/mcp-server.md` — Connecting Claude Desktop / Cursor
- `docs/collaboration.md` — Team webhooks setup
- `docs/cli-reference.md` — Full CLI command reference
- `docs/dashboard.md` — Dashboard usage guide
- JSDoc on all public APIs

---

## Out of Scope (v1)

- Mobile app
- Self-hosted cloud deployment
- Paid tier / billing
- Video rendering (script generation only in v1)
- Real-time collaborative editing of pipeline configs

---

## Related research

This spec is the platform kernel. It is not the full operating model of a one-member company. Trades differ by the kind of hand an agent needs: software can live in a repo, design needs Figma edits, a pointer on the canvas, and a video timeline, accounting needs a ledger. Before adding a preset, an agent, or a tool, read `docs/research/README.md`.
