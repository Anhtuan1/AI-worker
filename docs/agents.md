# Agents Guide

## Built-in Agents

### 📋 PM (Project Manager)
- **Role:** Coordinates the pipeline, assigns tasks, tracks progress
- **Default model:** claude-sonnet-4-6
- **MCP tools:** question_ask, jira_read
- **Special:** Can raise async questions to the user without blocking the pipeline

### 🎯 PO (Product Owner)
- **Role:** Holds product vision, reviews requirements, defines priorities
- **Default model:** claude-sonnet-4-6
- **MCP tools:** question_ask, jira_read
- **Special:** Can answer product questions via `ai-worker ask-po "<question>"`

### 🧠 Planner
- **Role:** Breaks the user's task into numbered, executable steps for downstream agents
- **Default model:** claude-sonnet-4-6
- **MCP tools:** fs_read, jira_read

### ⚡ Coder
- **Role:** Writes working code based on the Planner's output
- **Default model:** gpt-4o
- **MCP tools:** fs_read, fs_write, github_push

### 🔍 Reviewer
- **Role:** Reviews code for correctness, test coverage, and business rule violations
- **Default model:** gemini-2.0-flash
- **MCP tools:** fs_read

### 📝 Reporter
- **Role:** Writes the final summary report of the pipeline's output
- **Default model:** claude-sonnet-4-6
- **MCP tools:** fs_write

## Changing an Agent's Model

Override the model for any agent in `.ai-worker/agents/<name>.json`:

```json
{
  "id": "coder",
  "model": "claude-sonnet-4-6",
  "provider": "anthropic"
}
```

Or use `ollama/llama3` for a local model:
```json
{
  "id": "planner",
  "model": "ollama/llama3",
  "provider": "ollama"
}
```

## Supported Models

| Prefix | Provider | Examples |
|--------|----------|---------|
| `claude-*` | Anthropic | claude-opus-4, claude-sonnet-4-6, claude-haiku-4-5 |
| `gpt-*` | OpenAI | gpt-4o, gpt-4o-mini |
| `gemini-*` | Google | gemini-2.0-flash, gemini-1.5-pro |
| `ollama/*` | Ollama (local) | ollama/llama3, ollama/mistral |
