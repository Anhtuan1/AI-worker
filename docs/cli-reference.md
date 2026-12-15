# CLI Reference

## ai-worker start

Start a pipeline.

```bash
ai-worker start [options]
```

| Option | Description | Default |
|--------|-------------|---------|
| `-p, --preset <preset>` | Pipeline preset: dev\|report\|video\|full\|custom | `dev` |
| `-t, --task <task>` | Task description (prompted if not provided) | — |
| `--project <name>` | Project name to run pipeline in | active project |
| `--trade <id>` | Trade pack (built-in or `.ai-worker/trades/<id>`) | from `ai-worker init` |
| `--port <port>` | Dashboard port | `4000` |
| `--no-browser` | Do not open the dashboard | — |
| `--exit` | Exit when the run finishes (scheduled runs) | keep dashboard open |

**Examples:**
```bash
ai-worker start --preset dev --task "Build auth module"
ai-worker start --preset full --project my-app --task "Sprint report"
ai-worker start  # interactive prompt
```

## ai-worker answer

Answer pending questions from PM/PO agents.

```bash
ai-worker answer
```

Shows each question with its asking agent, priority, and context. Enter your answer and it's delivered to the waiting agent.

## ai-worker ask-po

Ask the PO agent a product question.

```bash
ai-worker ask-po "<question>"
```

**Example:**
```bash
ai-worker ask-po "Should we support OAuth in v1?"
```

## ai-worker agents

Manage agents.

```bash
ai-worker agents list    # List all available agents with model and role
```

## ai-worker projects

Manage project folders.

```bash
ai-worker projects add <path> [--name <name>]   # Add a project
ai-worker projects list                          # List all projects
ai-worker projects use <name>                    # Set active project
ai-worker projects remove <name>                 # Remove a project
```

## ai-worker history

Show pipeline run history.

```bash
ai-worker history [-n <limit>]
```

## ai-worker notifications

Show team notifications received by webhook (GitHub, Jira, Figma).

```bash
ai-worker notifications            # unread
ai-worker notifications --all      # include read ones
ai-worker notifications --read     # show, then mark read
ai-worker notifications --status   # which integrations are configured
```

## ai-worker approvals

Review writes that leave the machine (push, PR, Jira create, Slack send). See [integrations.md](integrations.md#writes-that-leave-the-machine--approval-gate).

```bash
ai-worker approvals                     # pending
ai-worker approvals --all               # with history
ai-worker approvals --show <id>         # full parameters
ai-worker approvals approve <id>        # run it now
ai-worker approvals reject <id> -r "reason"
```

## ai-worker serve

Run the dashboard and the webhook receiver without a pipeline. See [collaboration.md](collaboration.md).

```bash
ai-worker serve --port 4000
```

## ai-worker check-ai

Send one short prompt to a model to check the API key or the AI proxy.

```bash
ai-worker check-ai                     # claude-sonnet-4-6
ai-worker check-ai gpt-4o
```

## ai-worker mcp-server

Start the MCP server in stdio mode for Claude Desktop or Cursor.

```bash
ai-worker mcp-server
```

## ai-worker init

Choose trades and the AI by hand (step 2 lists providers with ✓/✗). See [ai-providers.md](ai-providers.md).

| Option | Description |
|--------|-------------|
| `-t, --trade <ids>` | Comma list of trade ids |
| `-p, --provider <name>` | `claude-cli`, `grok-cli`, `codex-cli`, `deepseek`, `ai-proxy`, `anthropic`, `openai`, `google`, `ollama` |
| `--reasoning <model>` / `--fast <model>` | Model ids, e.g. `claude-cli/sonnet`, `deepseek-chat` |
| `-y, --yes` | Accept defaults |

## ai-worker windows

List open windows (title, process, size) to choose a target for `operate`.

## ai-worker operate

Let an agent drive one app window with the mouse and keyboard. See [screen-control.md](screen-control.md).

| Option | Description | Default |
|--------|-------------|---------|
| `-g, --goal <text>` | What to do (required) | — |
| `-a, --app <id>` | `figma`, `capcut`, `canva`, `photoshop`, `terminal`, `generic` | `generic` |
| `-w, --window <title>` | Bind to the window whose title contains this | the app's largest window |
| `-m, --model <id>` | A vision model | init's reasoning model, else `claude-cli/sonnet` |
| `--max-actions <n>` | Hard limit | `30` |
| `--confirm` | Ask before each action | off |
| `--dry-run` | Plan the first action only | off |

Stop at any time by moving the mouse, or create `~/.ai-worker/STOP`.
