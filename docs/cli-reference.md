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

Show team notifications from integrations (GitHub, Jira).

```bash
ai-worker notifications
```

## ai-worker mcp-server

Start the MCP server in stdio mode for Claude Desktop or Cursor.

```bash
ai-worker mcp-server
```
