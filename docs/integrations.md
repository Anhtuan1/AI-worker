# Integrations

AI-Worker reaches outside services only through MCP tools. Each tool reads its credentials from `.env`. Missing credentials make that tool return an MCP error. The server keeps running.

Check what is configured:

```bash
node packages/cli/dist/index.js notifications --status
```

The dashboard shows the same state in the left sidebar under **Integrations** (green = API connected).

## AI proxy for Claude

Agents on `claude-*` models call Anthropic directly unless a proxy is set.

| Variable | Meaning |
|---|---|
| `AI_PROXY_BASE_URL` | Proxy address, e.g. `http://localhost:8317` or `https://proxy.example.com/v1` |
| `AI_PROXY_API_KEY` | Key the proxy expects (leave empty if it needs none) |
| `AI_PROXY_FORMAT` | `anthropic` (default) — the proxy serves `/v1/messages`. `openai` — the proxy serves `/v1/chat/completions` |

When `AI_PROXY_BASE_URL` is empty, `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_API_KEY` apply as usual.

Test the route with one short prompt:

```bash
node packages/cli/dist/index.js check-ai                 # claude-sonnet-4-6
node packages/cli/dist/index.js check-ai claude-opus-4   # another model id the proxy serves
```

If the proxy uses different model names, set `model` in `.ai-worker/agents/<id>.json` to the name the proxy expects. The name must start with `claude` so the Claude provider is picked.

## GitHub

`GITHUB_TOKEN`: a fine-grained token with **Contents: read/write** and **Pull requests: read/write** on the target repos.

| Tool | What it does |
|---|---|
| `github_push` | Commits all given files as **one** commit (Git Data API). Creates the branch from the default branch if it does not exist. Never force-pushes. |
| `github_pr` | Opens a pull request (`draft` optional). |
| `github_read_file` | Reads one file at a ref. |

`repo` is always `owner/name`.

## Jira (Cloud)

`JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` (create the token at id.atlassian.com → Security → API tokens).

| Tool | What it does |
|---|---|
| `jira_read` | Summary, status, assignee and description as plain text (ADF flattened). |
| `jira_create` | Creates an issue (`issueType` default `Task`). Plain-text description is converted to ADF. |

## Figma

`FIGMA_API_TOKEN`: a personal access token with file read scope.

| Tool | What it does |
|---|---|
| `figma_read` | Accepts a file key or a `figma.com/design/...` URL. Returns pages and their top-level frames. |

The Figma REST API cannot edit file content. `figma_write` needs a plugin and is planned after Plan 3 (see `docs/research/04-gaps-vs-spec.md`).

## Slack

`SLACK_BOT_TOKEN`: a bot token (`xoxb-…`) with `chat:write`. Invite the bot to the channel.

| Tool | What it does |
|---|---|
| `slack_send` | Posts a message, optionally in a thread (`threadTs`). |

## Notifications

| Tool | What it does |
|---|---|
| `notifications_list` | Recent team notifications received by webhook (`unreadOnly`, `limit`). |

Incoming webhooks are covered in [collaboration.md](collaboration.md).

## Writes that leave the machine

`github_push`, `github_pr`, `jira_create` and `slack_send` change things other people see. Give these tools only to agents that need them (`tools` in the agent config). A human approval step for external writes is the next item after Plan 3.
