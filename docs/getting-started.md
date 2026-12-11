# Getting Started

## Prerequisites

- Node.js 22+
- pnpm 9+
- At least one AI API key (Anthropic, OpenAI, or Google)

## Installation

```bash
git clone https://github.com/Anhtuan1/AI-worker.git
cd AI-worker
pnpm install
pnpm build
```

## Configuration

Copy the example environment file and add your API keys:

```bash
cp .env.example .env
```

Edit `.env`:

```bash
# Required: at least one of these
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
GOOGLE_API_KEY=...

# Optional: for local models
OLLAMA_BASE_URL=http://localhost:11434

# Or: send Claude through your AI proxy (see docs/integrations.md)
AI_PROXY_BASE_URL=http://localhost:8317
AI_PROXY_API_KEY=...
AI_PROXY_FORMAT=anthropic   # or openai

# Optional: integrations (see docs/integrations.md)
GITHUB_TOKEN=ghp_...
JIRA_API_TOKEN=...
```

## Your First Pipeline

Run a development pipeline:

```bash
node packages/cli/dist/index.js start \
  --preset dev \
  --task "Create a TypeScript function that validates email addresses with tests"
```

You'll see each agent activating in sequence:
1. **PM** — coordinates the task
2. **Planner** — breaks it into steps
3. **Coder** — writes the code
4. **Reviewer** — reviews for quality

## Managing Projects

If you're working on multiple projects, use the project registry:

```bash
# Add your project
node packages/cli/dist/index.js projects add /path/to/my-project --name my-project

# Set it as active
node packages/cli/dist/index.js projects use my-project

# Now pipelines run in that project's context
node packages/cli/dist/index.js start --preset dev --task "Add authentication"
```

## Answering Agent Questions

PM and PO agents may ask you questions during a pipeline. Check and answer them:

```bash
node packages/cli/dist/index.js answer
```

The pipeline continues processing other tasks while waiting for your answers.

## Using with Claude Desktop

To use AI-Worker tools inside Claude Desktop:

```bash
node packages/cli/dist/index.js mcp-server
```

Then add it to your Claude Desktop MCP config. See [docs/mcp-server.md](mcp-server.md) for details.
