# AI-Worker Plan 3: Integrations & Collaboration

**Goal:** Replace the GitHub/Jira stubs with real API clients, add Figma read and Slack send, receive team webhooks, store them as notifications, and show them in the CLI and dashboard. Also let Claude agents run through an AI proxy.

**Status:** Done (2026-12-11).

## Scope

| Area | Delivered |
|---|---|
| GitHub | `github_push` (one commit via Git Data API, creates missing branch, no force), `github_pr`, `github_read_file` |
| Jira Cloud | `jira_read` (ADF → text), `jira_create` (text → ADF) |
| Figma | `figma_read` (pages + top-level frames, key or URL) |
| Slack | `slack_send` (`chat.postMessage`, thread optional) |
| Webhooks | `POST /webhooks/github` · `/jira` (HMAC) · `/figma` (passcode); unset secret → 503 |
| Notifications | SQLite store `~/.ai-worker/notifications.db`, MCP tool `notifications_list`, REST `/api/notifications`, WS `notification` |
| CLI | `notifications` (real; `--all`, `--read`, `--status`), `serve` (receiver without pipeline), `check-ai` |
| Dashboard | Integrations grid from `/api/integrations`; **Team** feed with unread badge and mark-read |
| AI proxy | `AI_PROXY_BASE_URL` / `AI_PROXY_API_KEY` / `AI_PROXY_FORMAT` (`anthropic` or `openai`) for `claude-*` models |
| Fixes | Data dir used `$HOME` (undefined on Windows) → `os.homedir()` / `AI_WORKER_HOME`; dashboard dist path off by one level; dashboard type import path; `better-sqlite3` 9 → 12 (Node 24 prebuilds) |

## File map

```
packages/mcp-server/src/integrations/   http.ts, github.ts, jira.ts, figma.ts, slack.ts, status.ts (+ tests)
packages/mcp-server/src/tools/          github.ts, jira.ts, figma.ts, slack.ts, notifications.ts (+ test)
packages/mcp-server/src/server.ts       registers the tools; integration errors become MCP isError results
packages/dashboard-server/src/webhooks.ts  signature check + event → notification parsers (+ endpoint tests)
packages/dashboard-server/src/server.ts    webhook routes (raw body), /api/integrations, /api/notifications
packages/agent-runtime/src/providers/proxy-config.ts  Claude route resolution (+ test)
packages/cli/src/commands/              notifications.ts, serve.ts, check-ai.ts
dashboard/src/                          state.ts, sidebar-left.ts, main.ts
docs/integrations.md, docs/collaboration.md
```

## Design notes

- Clients take an injectable `fetch`, so tests run with no network and no credentials.
- Webhook routes are mounted before `express.json()` so the HMAC is computed on the exact raw bytes.
- `integrationStatus()` reports which env vars are missing and treats `.env.example` sample values as missing. It never returns secret values.
- Notifications are not sent to an LLM automatically. A PM agent reacting to a push is an event-driven job (see research `04-gaps-vs-spec.md`, "Event-driven PM"). It belongs with the job contract, not here.

## Next (not in Plan 3)

1. ~~Human gate for `external_write` tools~~ — done: `ApprovalStore` + `gatedCall`, `ai-worker approvals`, dashboard panel, `approval_status` tool.
2. Job contract and shared artifacts (`company.ops`).
3. Event-driven PM: a push or PR notification triggers a review job.
4. `figma_write` via plugin on a draft page.
