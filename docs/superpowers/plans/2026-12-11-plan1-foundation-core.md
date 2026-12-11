# AI-Worker Plan 1: Foundation + Core Backend

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a working CLI (`ai-worker`) that runs a multi-agent pipeline in the terminal — agents call tools via MCP, PM/PO can raise async questions, pipeline rules are enforced.

**Architecture:** TypeScript pnpm monorepo with 5 packages: `shared` (types), `mcp-server` (tool registry), `agent-runtime` (agents + AI providers), `pipeline-engine` (orchestrator + rules + question queue), `cli` (Commander.js + Ink TUI). MCP Server exposes all tools; agents are MCP clients. Pipeline Engine orchestrates agents using flow rules and business rules from JSON config files.

**Tech Stack:** TypeScript 5.x, Node.js 22+, pnpm workspaces, `@modelcontextprotocol/sdk`, `@anthropic-ai/sdk`, `openai`, `@google/generative-ai`, `commander`, `ink`, `chalk`, `better-sqlite3`, `vitest`, `tsup`

---

## File Map

```
ai-worker/
├── packages/
│   ├── shared/src/
│   │   ├── types.ts              — All shared TS interfaces (Agent, Pipeline, Rule, Question, etc.)
│   │   ├── constants.ts          — Provider names, default models, preset definitions
│   │   └── index.ts              — Re-exports
│   ├── mcp-server/src/
│   │   ├── server.ts             — MCP Server: registers all tools, starts stdio transport
│   │   ├── tools/filesystem.ts   — fs_read, fs_write tools
│   │   ├── tools/github.ts       — github_push, github_pr tools
│   │   ├── tools/jira.ts         — jira_read, jira_create tools
│   │   ├── tools/question.ts     — question_ask tool (writes to question queue DB)
│   │   └── index.ts
│   ├── agent-runtime/src/
│   │   ├── base-agent.ts         — Abstract BaseAgent: run(), callTool(), askQuestion()
│   │   ├── agents/pm.ts          — PMAgent: tracks progress, assigns tasks
│   │   ├── agents/po.ts          — POAgent: product vision, answers /ask-po
│   │   ├── agents/planner.ts     — PlannerAgent: breaks task into steps
│   │   ├── agents/coder.ts       — CoderAgent: writes code
│   │   ├── agents/reviewer.ts    — ReviewerAgent: reviews output
│   │   ├── agents/reporter.ts    — ReporterAgent: writes final report
│   │   ├── providers/anthropic.ts — Claude via @anthropic-ai/sdk
│   │   ├── providers/openai.ts    — GPT via openai SDK
│   │   ├── providers/google.ts    — Gemini via @google/generative-ai
│   │   ├── providers/ollama.ts    — Ollama via fetch (REST API)
│   │   ├── provider-factory.ts   — getProvider(model): returns correct provider
│   │   ├── presets.ts            — PRESETS map: dev/report/video/full → agent lists
│   │   └── index.ts
│   ├── pipeline-engine/src/
│   │   ├── engine.ts             — PipelineEngine: start/stop/pause, event emitter
│   │   ├── rules-engine.ts       — RulesEngine: evaluates pipeline + business rules
│   │   ├── question-queue.ts     — QuestionQueue: SQLite-backed async question store
│   │   ├── state.ts              — PipelineState: tracks agent statuses, current step
│   │   └── index.ts
│   └── cli/src/
│       ├── index.ts              — Commander root, registers commands, calls PipelineEngine
│       ├── commands/start.ts     — `ai-worker start [--preset] [--task]`
│       ├── commands/answer.ts    — `ai-worker answer` (interactive question answering)
│       ├── commands/ask-po.ts    — `ai-worker ask-po "<question>"`
│       ├── commands/notifications.ts — `ai-worker notifications`
│       ├── commands/history.ts   — `ai-worker history`
│       ├── commands/agents.ts    — `ai-worker agents list|add`
│       ├── commands/mcp-server.ts — `ai-worker mcp-server` (starts MCP server in stdio mode)
│       └── ui/preset-selector.tsx — Ink component: interactive preset + agent selector
├── .ai-worker/
│   ├── agents/{pm,po,planner,coder,reviewer,reporter}.json
│   ├── pipelines/default.json
│   └── rules/{pipeline,business}.json
├── pnpm-workspace.yaml
├── package.json
├── tsconfig.base.json
├── vitest.config.ts
├── .env.example
├── .gitignore
└── README.md
```

---

## Task 0: Monorepo Scaffold

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `vitest.config.ts`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `packages/shared/package.json`
- Create: `packages/shared/tsconfig.json`
- Create: `packages/mcp-server/package.json`
- Create: `packages/mcp-server/tsconfig.json`
- Create: `packages/agent-runtime/package.json`
- Create: `packages/agent-runtime/tsconfig.json`
- Create: `packages/pipeline-engine/package.json`
- Create: `packages/pipeline-engine/tsconfig.json`
- Create: `packages/cli/package.json`
- Create: `packages/cli/tsconfig.json`

- [ ] **Step 1: Create root package.json**

```json
{
  "name": "ai-worker",
  "private": true,
  "version": "0.1.0",
  "scripts": {
    "build": "pnpm -r build",
    "test": "vitest run",
    "test:watch": "vitest",
    "lint": "tsc -b",
    "dev": "pnpm --filter @ai-worker/cli dev"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^2.0.0",
    "@types/node": "^22.0.0",
    "tsup": "^8.0.0"
  }
}
```

- [ ] **Step 2: Create pnpm-workspace.yaml**

```yaml
packages:
  - 'packages/*'
  - 'dashboard'
```

- [ ] **Step 3: Create tsconfig.base.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "outDir": "dist"
  }
}
```

- [ ] **Step 4: Create vitest.config.ts**

```typescript
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts'],
  },
})
```

- [ ] **Step 5: Create .gitignore**

```
node_modules/
dist/
.env
*.db
.ai-worker/history.db
.ai-worker/questions.db
.superpowers/
```

- [ ] **Step 6: Create .env.example**

```bash
# AI Provider Keys
ANTHROPIC_API_KEY=your_key_here
OPENAI_API_KEY=your_key_here
GOOGLE_API_KEY=your_key_here
OLLAMA_BASE_URL=http://localhost:11434

# Integrations
GITHUB_TOKEN=your_token_here
GITHUB_WEBHOOK_SECRET=your_secret_here
JIRA_BASE_URL=https://yourorg.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=your_token_here
FIGMA_API_TOKEN=your_token_here
SLACK_BOT_TOKEN=your_token_here
```

- [ ] **Step 7: Create packages/shared/package.json**

```json
{
  "name": "@ai-worker/shared",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "dev": "tsup src/index.ts --format esm --dts --watch"
  }
}
```

- [ ] **Step 8: Create packages/shared/tsconfig.json**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist" },
  "include": ["src"]
}
```

- [ ] **Step 9: Create remaining package.json files** (mcp-server, agent-runtime, pipeline-engine, cli — same pattern as shared, adjusting `name` and adding their own `dependencies`)

```json
// packages/mcp-server/package.json
{
  "name": "@ai-worker/mcp-server",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "dev": "tsup src/index.ts --format esm --dts --watch"
  },
  "dependencies": {
    "@ai-worker/shared": "workspace:*",
    "@modelcontextprotocol/sdk": "^1.0.0",
    "better-sqlite3": "^9.0.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.0.0"
  }
}
```

```json
// packages/agent-runtime/package.json
{
  "name": "@ai-worker/agent-runtime",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "dev": "tsup src/index.ts --format esm --dts --watch"
  },
  "dependencies": {
    "@ai-worker/shared": "workspace:*",
    "@modelcontextprotocol/sdk": "^1.0.0",
    "@anthropic-ai/sdk": "^0.30.0",
    "openai": "^4.0.0",
    "@google/generative-ai": "^0.21.0"
  }
}
```

```json
// packages/pipeline-engine/package.json
{
  "name": "@ai-worker/pipeline-engine",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "dev": "tsup src/index.ts --format esm --dts --watch"
  },
  "dependencies": {
    "@ai-worker/shared": "workspace:*",
    "@ai-worker/agent-runtime": "workspace:*",
    "@ai-worker/mcp-server": "workspace:*",
    "better-sqlite3": "^9.0.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.0.0"
  }
}
```

```json
// packages/cli/package.json
{
  "name": "@ai-worker/cli",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "bin": { "ai-worker": "./dist/index.js" },
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "dev": "tsup src/index.ts --format esm --dts --watch"
  },
  "dependencies": {
    "@ai-worker/shared": "workspace:*",
    "@ai-worker/pipeline-engine": "workspace:*",
    "@ai-worker/mcp-server": "workspace:*",
    "commander": "^12.0.0",
    "ink": "^5.0.0",
    "react": "^18.0.0",
    "chalk": "^5.0.0",
    "ora": "^8.0.0",
    "dotenv": "^16.0.0"
  },
  "devDependencies": {
    "@types/react": "^18.0.0"
  }
}
```

- [ ] **Step 10: Create tsconfig.json for each package** (copy shared's tsconfig.json into mcp-server, agent-runtime, pipeline-engine, cli — identical content)

- [ ] **Step 11: Install dependencies**

```bash
cd /Users/josh/AI-worker
pnpm install
```

Expected: packages installed, pnpm-lock.yaml created.

- [ ] **Step 12: Commit scaffold**

```bash
git init
git add .
git commit -m "chore: monorepo scaffold — 5 packages, pnpm workspaces, TypeScript"
git remote add origin https://github.com/Anhtuan1/AI-worker.git
git push -u origin main
```

---

## Task 1: Shared Types

**Files:**
- Create: `packages/shared/src/types.ts`
- Create: `packages/shared/src/constants.ts`
- Create: `packages/shared/src/index.ts`
- Test: `packages/shared/src/types.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/shared/src/types.test.ts
import { describe, it, expect } from 'vitest'
import { PRESETS, DEFAULT_MODELS } from './constants'

describe('constants', () => {
  it('dev preset includes pm, planner, coder, reviewer', () => {
    expect(PRESETS.dev).toEqual(
      expect.arrayContaining(['pm', 'planner', 'coder', 'reviewer'])
    )
  })

  it('DEFAULT_MODELS has entry for each provider', () => {
    expect(DEFAULT_MODELS.anthropic).toBeDefined()
    expect(DEFAULT_MODELS.openai).toBeDefined()
    expect(DEFAULT_MODELS.google).toBeDefined()
    expect(DEFAULT_MODELS.ollama).toBeDefined()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/josh/AI-worker
pnpm test
```

Expected: FAIL — `Cannot find module './constants'`

- [ ] **Step 3: Write types.ts**

```typescript
// packages/shared/src/types.ts

export type AgentId = 'pm' | 'po' | 'planner' | 'coder' | 'reviewer' | 'reporter'
export type ProviderName = 'anthropic' | 'openai' | 'google' | 'ollama'
export type AgentStatus = 'idle' | 'running' | 'waiting' | 'done' | 'error'
export type PresetName = 'dev' | 'report' | 'video' | 'full' | 'custom'
export type QuestionPriority = 'low' | 'medium' | 'high'
export type RuleType = 'dependency' | 'retry' | 'timeout'

export interface AgentConfig {
  id: AgentId
  name: string
  emoji: string
  role: string
  model: string
  provider: ProviderName
  tools: string[]
  color: string
  maxRetries: number
}

export interface PipelineRule {
  id: string
  type: RuleType
  agent?: AgentId | '*'
  waitFor?: AgentId
  condition?: string
  trigger?: string
  maxRetries?: number
  maxSeconds?: number
}

export interface BusinessRule {
  id: string
  description: string
  enforcer: AgentId | 'pipeline'
}

export interface PendingQuestion {
  id: string
  agentId: AgentId
  question: string
  context: string
  priority: QuestionPriority
  createdAt: number
  answeredAt?: number
  answer?: string
}

export interface AgentStateEntry {
  agentId: AgentId
  status: AgentStatus
  currentTask?: string
  tokensUsed: number
  startedAt?: number
  logs: string[]
}

export interface PipelineState {
  id: string
  preset: PresetName
  task: string
  status: 'running' | 'paused' | 'done' | 'error'
  startedAt: number
  agents: Record<AgentId, AgentStateEntry>
  pendingQuestions: PendingQuestion[]
}

export interface LLMMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
}

export interface LLMResponse {
  content: string
  tokensUsed: number
}
```

- [ ] **Step 4: Write constants.ts**

```typescript
// packages/shared/src/constants.ts
import type { AgentId, PresetName, ProviderName } from './types'

export const PRESETS: Record<PresetName, AgentId[]> = {
  dev: ['pm', 'planner', 'coder', 'reviewer'],
  report: ['pm', 'po', 'planner', 'reporter'],
  video: ['pm', 'planner', 'coder', 'reviewer'],
  full: ['pm', 'po', 'planner', 'coder', 'reviewer', 'reporter'],
  custom: [],
}

export const DEFAULT_MODELS: Record<ProviderName, string> = {
  anthropic: 'claude-sonnet-4-6',
  openai: 'gpt-4o',
  google: 'gemini-2.0-flash',
  ollama: 'llama3',
}

export const DB_PATH = `${process.env.HOME}/.ai-worker`
export const HISTORY_DB = `${DB_PATH}/history.db`
export const QUESTIONS_DB = `${DB_PATH}/questions.db`
```

- [ ] **Step 5: Write index.ts**

```typescript
// packages/shared/src/index.ts
export * from './types'
export * from './constants'
```

- [ ] **Step 6: Run tests to verify they pass**

```bash
pnpm test
```

Expected: PASS — 2 tests passing.

- [ ] **Step 7: Commit**

```bash
git add packages/shared/
git commit -m "feat(shared): add shared types and constants"
```

---

## Task 2: MCP Server — Tool Registry

**Files:**
- Create: `packages/mcp-server/src/tools/filesystem.ts`
- Create: `packages/mcp-server/src/tools/github.ts`
- Create: `packages/mcp-server/src/tools/jira.ts`
- Create: `packages/mcp-server/src/tools/question.ts`
- Create: `packages/mcp-server/src/server.ts`
- Create: `packages/mcp-server/src/index.ts`
- Test: `packages/mcp-server/src/tools/filesystem.test.ts`

- [ ] **Step 1: Write failing test for filesystem tool**

```typescript
// packages/mcp-server/src/tools/filesystem.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { handleFsRead, handleFsWrite } from './filesystem'

describe('filesystem tools', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(join(tmpdir(), 'ai-worker-test-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true })
  })

  it('fs_write creates a file and fs_read reads it back', async () => {
    const path = join(tmpDir, 'hello.txt')
    await handleFsWrite({ path, content: 'hello world' })
    const result = await handleFsRead({ path })
    expect(result).toBe('hello world')
  })

  it('fs_read throws if file does not exist', async () => {
    await expect(
      handleFsRead({ path: join(tmpDir, 'missing.txt') })
    ).rejects.toThrow()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm test
```

Expected: FAIL — `Cannot find module './filesystem'`

- [ ] **Step 3: Write filesystem.ts**

```typescript
// packages/mcp-server/src/tools/filesystem.ts
import { promises as fs } from 'fs'
import { dirname } from 'path'

export async function handleFsRead({ path }: { path: string }): Promise<string> {
  return fs.readFile(path, 'utf-8')
}

export async function handleFsWrite({
  path,
  content,
}: {
  path: string
  content: string
}): Promise<void> {
  await fs.mkdir(dirname(path), { recursive: true })
  await fs.writeFile(path, content, 'utf-8')
}
```

- [ ] **Step 4: Write github.ts (stub — real implementation in Plan 3)**

```typescript
// packages/mcp-server/src/tools/github.ts

export async function handleGithubPush(params: {
  repo: string
  branch: string
  message: string
  files: Array<{ path: string; content: string }>
}): Promise<{ sha: string }> {
  if (!process.env.GITHUB_TOKEN) {
    throw new Error('GITHUB_TOKEN not set in environment')
  }
  // Stub: real implementation added in Plan 3
  console.log('[github] push stub called:', params.repo, params.branch)
  return { sha: 'stub-sha' }
}

export async function handleGithubPr(params: {
  repo: string
  title: string
  body: string
  head: string
  base: string
}): Promise<{ url: string }> {
  if (!process.env.GITHUB_TOKEN) {
    throw new Error('GITHUB_TOKEN not set in environment')
  }
  console.log('[github] pr stub called:', params.title)
  return { url: `https://github.com/${params.repo}/pull/stub` }
}
```

- [ ] **Step 5: Write jira.ts (stub)**

```typescript
// packages/mcp-server/src/tools/jira.ts

export async function handleJiraRead({ ticketId }: { ticketId: string }): Promise<{
  id: string
  title: string
  description: string
  status: string
}> {
  if (!process.env.JIRA_API_TOKEN) {
    throw new Error('JIRA_API_TOKEN not set in environment')
  }
  // Stub — real implementation in Plan 3
  return {
    id: ticketId,
    title: `Stub ticket ${ticketId}`,
    description: 'Stub description',
    status: 'In Progress',
  }
}

export async function handleJiraCreate(params: {
  projectKey: string
  title: string
  description: string
}): Promise<{ id: string; url: string }> {
  if (!process.env.JIRA_API_TOKEN) {
    throw new Error('JIRA_API_TOKEN not set in environment')
  }
  console.log('[jira] create stub called:', params.title)
  return { id: 'STUB-1', url: 'https://stub.atlassian.net/browse/STUB-1' }
}
```

- [ ] **Step 6: Write question.ts tool**

```typescript
// packages/mcp-server/src/tools/question.ts
import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { QUESTIONS_DB, DB_PATH } from '@ai-worker/shared'
import type { PendingQuestion, QuestionPriority, AgentId } from '@ai-worker/shared'
import { randomUUID } from 'crypto'

function getDb(): Database.Database {
  mkdirSync(DB_PATH, { recursive: true })
  const db = new Database(QUESTIONS_DB)
  db.exec(`
    CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      agentId TEXT NOT NULL,
      question TEXT NOT NULL,
      context TEXT NOT NULL,
      priority TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      answeredAt INTEGER,
      answer TEXT
    )
  `)
  return db
}

export function handleQuestionAsk(params: {
  agentId: AgentId
  question: string
  context: string
  priority: QuestionPriority
}): PendingQuestion {
  const db = getDb()
  const q: PendingQuestion = {
    id: randomUUID(),
    agentId: params.agentId,
    question: params.question,
    context: params.context,
    priority: params.priority,
    createdAt: Date.now(),
  }
  db.prepare(
    `INSERT INTO questions (id, agentId, question, context, priority, createdAt)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(q.id, q.agentId, q.question, q.context, q.priority, q.createdAt)
  db.close()
  return q
}

export function listPendingQuestions(): PendingQuestion[] {
  const db = getDb()
  const rows = db.prepare(
    `SELECT * FROM questions WHERE answeredAt IS NULL ORDER BY createdAt ASC`
  ).all() as PendingQuestion[]
  db.close()
  return rows
}

export function answerQuestion(id: string, answer: string): void {
  const db = getDb()
  db.prepare(
    `UPDATE questions SET answer = ?, answeredAt = ? WHERE id = ?`
  ).run(answer, Date.now(), id)
  db.close()
}
```

- [ ] **Step 7: Write server.ts**

```typescript
// packages/mcp-server/src/server.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { handleFsRead, handleFsWrite } from './tools/filesystem'
import { handleGithubPush, handleGithubPr } from './tools/github'
import { handleJiraRead, handleJiraCreate } from './tools/jira'
import { handleQuestionAsk } from './tools/question'

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: 'ai-worker',
    version: '0.1.0',
  })

  server.tool('fs_read', { path: z.string() }, async ({ path }) => ({
    content: [{ type: 'text', text: await handleFsRead({ path }) }],
  }))

  server.tool(
    'fs_write',
    { path: z.string(), content: z.string() },
    async ({ path, content }) => {
      await handleFsWrite({ path, content })
      return { content: [{ type: 'text', text: `Written: ${path}` }] }
    }
  )

  server.tool(
    'github_push',
    {
      repo: z.string(),
      branch: z.string(),
      message: z.string(),
      files: z.array(z.object({ path: z.string(), content: z.string() })),
    },
    async (params) => {
      const result = await handleGithubPush(params)
      return { content: [{ type: 'text', text: `Pushed: ${result.sha}` }] }
    }
  )

  server.tool(
    'github_pr',
    {
      repo: z.string(),
      title: z.string(),
      body: z.string(),
      head: z.string(),
      base: z.string(),
    },
    async (params) => {
      const result = await handleGithubPr(params)
      return { content: [{ type: 'text', text: `PR: ${result.url}` }] }
    }
  )

  server.tool('jira_read', { ticketId: z.string() }, async ({ ticketId }) => {
    const ticket = await handleJiraRead({ ticketId })
    return { content: [{ type: 'text', text: JSON.stringify(ticket, null, 2) }] }
  })

  server.tool(
    'jira_create',
    { projectKey: z.string(), title: z.string(), description: z.string() },
    async (params) => {
      const result = await handleJiraCreate(params)
      return { content: [{ type: 'text', text: `Created: ${result.id} — ${result.url}` }] }
    }
  )

  server.tool(
    'question_ask',
    {
      agentId: z.string(),
      question: z.string(),
      context: z.string(),
      priority: z.enum(['low', 'medium', 'high']),
    },
    async (params) => {
      const q = handleQuestionAsk(params as Parameters<typeof handleQuestionAsk>[0])
      return { content: [{ type: 'text', text: `Question queued: ${q.id}` }] }
    }
  )

  return server
}

export async function startMcpServer(): Promise<void> {
  const server = createMcpServer()
  const transport = new StdioServerTransport()
  await server.connect(transport)
  console.error('[mcp-server] running on stdio')
}
```

- [ ] **Step 8: Write index.ts**

```typescript
// packages/mcp-server/src/index.ts
export { createMcpServer, startMcpServer } from './server'
export { handleQuestionAsk, listPendingQuestions, answerQuestion } from './tools/question'
```

- [ ] **Step 9: Run tests**

```bash
pnpm test
```

Expected: PASS — filesystem tests pass.

- [ ] **Step 10: Commit**

```bash
git add packages/mcp-server/
git commit -m "feat(mcp-server): tool registry — fs, github stub, jira stub, question queue"
```

---

## Task 3: AI Provider Abstraction

**Files:**
- Create: `packages/agent-runtime/src/providers/anthropic.ts`
- Create: `packages/agent-runtime/src/providers/openai.ts`
- Create: `packages/agent-runtime/src/providers/google.ts`
- Create: `packages/agent-runtime/src/providers/ollama.ts`
- Create: `packages/agent-runtime/src/provider-factory.ts`
- Test: `packages/agent-runtime/src/provider-factory.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/agent-runtime/src/provider-factory.test.ts
import { describe, it, expect } from 'vitest'
import { getProvider } from './provider-factory'

describe('getProvider', () => {
  it('returns anthropic provider for claude models', () => {
    const p = getProvider('claude-sonnet-4-6')
    expect(p.providerName).toBe('anthropic')
  })

  it('returns openai provider for gpt models', () => {
    const p = getProvider('gpt-4o')
    expect(p.providerName).toBe('openai')
  })

  it('returns google provider for gemini models', () => {
    const p = getProvider('gemini-2.0-flash')
    expect(p.providerName).toBe('google')
  })

  it('returns ollama provider for ollama/ prefixed models', () => {
    const p = getProvider('ollama/llama3')
    expect(p.providerName).toBe('ollama')
  })

  it('throws for unknown model', () => {
    expect(() => getProvider('unknown-model-xyz')).toThrow()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm test
```

Expected: FAIL — `Cannot find module './provider-factory'`

- [ ] **Step 3: Write provider interface + anthropic.ts**

```typescript
// packages/agent-runtime/src/providers/anthropic.ts
import Anthropic from '@anthropic-ai/sdk'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const anthropicProvider = {
  providerName: 'anthropic' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const response = await client.messages.create({
      model,
      max_tokens: 4096,
      messages: messages.map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    })
    const content = response.content[0].type === 'text' ? response.content[0].text : ''
    return {
      content,
      tokensUsed: response.usage.input_tokens + response.usage.output_tokens,
    }
  },
}
```

- [ ] **Step 4: Write openai.ts**

```typescript
// packages/agent-runtime/src/providers/openai.ts
import OpenAI from 'openai'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const openaiProvider = {
  providerName: 'openai' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
    const response = await client.chat.completions.create({
      model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    })
    return {
      content: response.choices[0].message.content ?? '',
      tokensUsed: response.usage?.total_tokens ?? 0,
    }
  },
}
```

- [ ] **Step 5: Write google.ts**

```typescript
// packages/agent-runtime/src/providers/google.ts
import { GoogleGenerativeAI } from '@google/generative-ai'
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const googleProvider = {
  providerName: 'google' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY ?? '')
    const gemini = genAI.getGenerativeModel({ model })
    const history = messages.slice(0, -1).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }))
    const last = messages[messages.length - 1]
    const chat = gemini.startChat({ history })
    const result = await chat.sendMessage(last.content)
    const text = result.response.text()
    return { content: text, tokensUsed: 0 }
  },
}
```

- [ ] **Step 6: Write ollama.ts**

```typescript
// packages/agent-runtime/src/providers/ollama.ts
import type { LLMMessage, LLMResponse } from '@ai-worker/shared'

export const ollamaProvider = {
  providerName: 'ollama' as const,
  async complete(model: string, messages: LLMMessage[]): Promise<LLMResponse> {
    const baseUrl = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434'
    const modelName = model.replace('ollama/', '')
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelName,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        stream: false,
      }),
    })
    if (!response.ok) throw new Error(`Ollama error: ${response.statusText}`)
    const data = (await response.json()) as { message: { content: string } }
    return { content: data.message.content, tokensUsed: 0 }
  },
}
```

- [ ] **Step 7: Write provider-factory.ts**

```typescript
// packages/agent-runtime/src/provider-factory.ts
import { anthropicProvider } from './providers/anthropic'
import { openaiProvider } from './providers/openai'
import { googleProvider } from './providers/google'
import { ollamaProvider } from './providers/ollama'

type Provider = typeof anthropicProvider | typeof openaiProvider | typeof googleProvider | typeof ollamaProvider

export function getProvider(model: string): Provider {
  if (model.startsWith('claude')) return anthropicProvider
  if (model.startsWith('gpt') || model.startsWith('o1') || model.startsWith('o3')) return openaiProvider
  if (model.startsWith('gemini')) return googleProvider
  if (model.startsWith('ollama/')) return ollamaProvider
  throw new Error(`Unknown model: ${model}. Expected claude-*, gpt-*, gemini-*, or ollama/*`)
}
```

- [ ] **Step 8: Run tests**

```bash
pnpm test
```

Expected: PASS — 5 provider-factory tests pass.

- [ ] **Step 9: Commit**

```bash
git add packages/agent-runtime/src/providers/ packages/agent-runtime/src/provider-factory.ts packages/agent-runtime/src/provider-factory.test.ts
git commit -m "feat(agent-runtime): AI provider abstraction — anthropic, openai, google, ollama"
```

---

## Task 4: Base Agent + Agent Implementations

**Files:**
- Create: `packages/agent-runtime/src/base-agent.ts`
- Create: `packages/agent-runtime/src/agents/pm.ts`
- Create: `packages/agent-runtime/src/agents/po.ts`
- Create: `packages/agent-runtime/src/agents/planner.ts`
- Create: `packages/agent-runtime/src/agents/coder.ts`
- Create: `packages/agent-runtime/src/agents/reviewer.ts`
- Create: `packages/agent-runtime/src/agents/reporter.ts`
- Create: `packages/agent-runtime/src/presets.ts`
- Create: `packages/agent-runtime/src/index.ts`
- Test: `packages/agent-runtime/src/base-agent.test.ts`

- [ ] **Step 1: Write failing test**

```typescript
// packages/agent-runtime/src/base-agent.test.ts
import { describe, it, expect, vi } from 'vitest'
import { BaseAgent } from './base-agent'
import type { AgentConfig } from '@ai-worker/shared'

const mockConfig: AgentConfig = {
  id: 'coder',
  name: 'Coder',
  emoji: '⚡',
  role: 'Writes code.',
  model: 'claude-sonnet-4-6',
  provider: 'anthropic',
  tools: ['fs_read', 'fs_write'],
  color: '#0088ff',
  maxRetries: 3,
}

class TestAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    const response = await this.complete([
      { role: 'user', content: task },
    ])
    return response
  }
}

describe('BaseAgent', () => {
  it('buildSystemPrompt includes role and tools', () => {
    const agent = new TestAgent(mockConfig)
    const prompt = agent.buildSystemPrompt()
    expect(prompt).toContain('Writes code.')
    expect(prompt).toContain('fs_read')
  })

  it('addLog appends to log array', () => {
    const agent = new TestAgent(mockConfig)
    agent.addLog('test log entry')
    expect(agent.logs).toContain('test log entry')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm test
```

Expected: FAIL — `Cannot find module './base-agent'`

- [ ] **Step 3: Write base-agent.ts**

```typescript
// packages/agent-runtime/src/base-agent.ts
import { EventEmitter } from 'events'
import type { AgentConfig, LLMMessage, AgentStatus } from '@ai-worker/shared'
import { getProvider } from './provider-factory'

export abstract class BaseAgent extends EventEmitter {
  readonly config: AgentConfig
  status: AgentStatus = 'idle'
  logs: string[] = []

  constructor(config: AgentConfig) {
    super()
    this.config = config
  }

  abstract run(task: string): Promise<string>

  buildSystemPrompt(): string {
    return [
      `You are ${this.config.name} (${this.config.emoji}).`,
      `Role: ${this.config.role}`,
      `Available MCP tools: ${this.config.tools.join(', ')}`,
      'Be concise. Output only what is asked. Use tools when needed.',
    ].join('\n')
  }

  async complete(messages: LLMMessage[]): Promise<string> {
    const provider = getProvider(this.config.model)
    const systemMsg: LLMMessage = { role: 'system', content: this.buildSystemPrompt() }
    const result = await provider.complete(this.config.model, [systemMsg, ...messages])
    this.addLog(`[${this.config.id}] tokens: ${result.tokensUsed}`)
    return result.content
  }

  addLog(entry: string): void {
    const ts = new Date().toISOString().slice(11, 19)
    const line = `[${ts}] ${entry}`
    this.logs.push(line)
    this.emit('log', { agentId: this.config.id, line })
  }

  setStatus(status: AgentStatus): void {
    this.status = status
    this.emit('status', { agentId: this.config.id, status })
  }
}
```

- [ ] **Step 4: Write agents/planner.ts**

```typescript
// packages/agent-runtime/src/agents/planner.ts
import { BaseAgent } from '../base-agent'

export class PlannerAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('Analyzing task...')
    const plan = await this.complete([
      {
        role: 'user',
        content: `Break this task into clear, numbered steps for other agents to follow:\n\n${task}`,
      },
    ])
    this.addLog('Plan created.')
    this.setStatus('done')
    return plan
  }
}
```

- [ ] **Step 5: Write agents/coder.ts**

```typescript
// packages/agent-runtime/src/agents/coder.ts
import { BaseAgent } from '../base-agent'

export class CoderAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('Reading plan...')
    const code = await this.complete([
      {
        role: 'user',
        content: `Implement the following plan. Write complete, working code.\n\n${task}`,
      },
    ])
    this.addLog('Code written.')
    this.setStatus('done')
    return code
  }
}
```

- [ ] **Step 6: Write agents/reviewer.ts**

```typescript
// packages/agent-runtime/src/agents/reviewer.ts
import { BaseAgent } from '../base-agent'

export class ReviewerAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('Reviewing...')
    const review = await this.complete([
      {
        role: 'user',
        content: `Review the following output. Check for correctness, missing tests, and rule violations. Return APPROVED or REJECTED with reasons.\n\n${task}`,
      },
    ])
    this.addLog(`Review result: ${review.startsWith('APPROVED') ? 'APPROVED' : 'REJECTED'}`)
    this.setStatus('done')
    return review
  }
}
```

- [ ] **Step 7: Write agents/reporter.ts**

```typescript
// packages/agent-runtime/src/agents/reporter.ts
import { BaseAgent } from '../base-agent'

export class ReporterAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('Writing report...')
    const report = await this.complete([
      {
        role: 'user',
        content: `Write a concise summary report of the following pipeline output:\n\n${task}`,
      },
    ])
    this.addLog('Report done.')
    this.setStatus('done')
    return report
  }
}
```

- [ ] **Step 8: Write agents/pm.ts**

```typescript
// packages/agent-runtime/src/agents/pm.ts
import { BaseAgent } from '../base-agent'
import { handleQuestionAsk } from '@ai-worker/mcp-server'

export class PMAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('PM: coordinating pipeline...')
    const plan = await this.complete([
      {
        role: 'user',
        content: `As Project Manager, break this into agent tasks and track progress:\n\n${task}`,
      },
    ])
    this.addLog('PM: initial plan ready.')
    this.setStatus('running')
    return plan
  }

  async raiseQuestion(question: string, context: string): Promise<void> {
    handleQuestionAsk({
      agentId: 'pm',
      question,
      context,
      priority: 'medium',
    })
    this.addLog(`PM: raised question — "${question}"`)
  }
}
```

- [ ] **Step 9: Write agents/po.ts**

```typescript
// packages/agent-runtime/src/agents/po.ts
import { BaseAgent } from '../base-agent'
import { handleQuestionAsk } from '@ai-worker/mcp-server'

export class POAgent extends BaseAgent {
  async run(task: string): Promise<string> {
    this.setStatus('running')
    this.addLog('PO: reviewing product requirements...')
    const analysis = await this.complete([
      {
        role: 'user',
        content: `As Product Owner, review this task for scope, priority, and product fit:\n\n${task}`,
      },
    ])
    this.setStatus('done')
    return analysis
  }

  async answerQuery(query: string): Promise<string> {
    this.setStatus('running')
    const answer = await this.complete([
      {
        role: 'user',
        content: `As Product Owner, answer this question about the project:\n\n${query}`,
      },
    ])
    this.setStatus('done')
    return answer
  }

  async raiseQuestion(question: string, context: string): Promise<void> {
    handleQuestionAsk({
      agentId: 'po',
      question,
      context,
      priority: 'high',
    })
    this.addLog(`PO: raised question — "${question}"`)
  }
}
```

- [ ] **Step 10: Write presets.ts**

```typescript
// packages/agent-runtime/src/presets.ts
import { PRESETS } from '@ai-worker/shared'
import type { AgentId, AgentConfig, PresetName } from '@ai-worker/shared'
import { PMAgent } from './agents/pm'
import { POAgent } from './agents/po'
import { PlannerAgent } from './agents/planner'
import { CoderAgent } from './agents/coder'
import { ReviewerAgent } from './agents/reviewer'
import { ReporterAgent } from './agents/reporter'
import { BaseAgent } from './base-agent'

const DEFAULT_CONFIGS: Record<AgentId, AgentConfig> = {
  pm: { id: 'pm', name: 'PM', emoji: '📋', role: 'Project manager. Coordinates pipeline and tracks progress.', model: 'claude-sonnet-4-6', provider: 'anthropic', tools: ['question_ask', 'jira_read'], color: '#00ff88', maxRetries: 3 },
  po: { id: 'po', name: 'PO', emoji: '🎯', role: 'Product owner. Defines requirements and product direction.', model: 'claude-sonnet-4-6', provider: 'anthropic', tools: ['question_ask', 'jira_read'], color: '#a855f7', maxRetries: 3 },
  planner: { id: 'planner', name: 'Planner', emoji: '🧠', role: 'Breaks the task into step-by-step plans for other agents.', model: 'claude-sonnet-4-6', provider: 'anthropic', tools: ['fs_read', 'jira_read', 'figma_read'], color: '#00ccff', maxRetries: 3 },
  coder: { id: 'coder', name: 'Coder', emoji: '⚡', role: 'Writes working code based on the plan.', model: 'gpt-4o', provider: 'openai', tools: ['fs_read', 'fs_write', 'github_push'], color: '#0088ff', maxRetries: 3 },
  reviewer: { id: 'reviewer', name: 'Reviewer', emoji: '🔍', role: 'Reviews code/output for correctness and rule compliance.', model: 'gemini-2.0-flash', provider: 'google', tools: ['fs_read'], color: '#ff6600', maxRetries: 3 },
  reporter: { id: 'reporter', name: 'Reporter', emoji: '📝', role: 'Writes the final summary report.', model: 'claude-sonnet-4-6', provider: 'anthropic', tools: ['fs_write'], color: '#a855f7', maxRetries: 2 },
}

type AgentConstructor = new (config: AgentConfig) => BaseAgent

const AGENT_CLASSES: Record<AgentId, AgentConstructor> = {
  pm: PMAgent,
  po: POAgent,
  planner: PlannerAgent,
  coder: CoderAgent,
  reviewer: ReviewerAgent,
  reporter: ReporterAgent,
}

export function buildAgentsForPreset(
  preset: PresetName,
  overrides: Partial<Record<AgentId, Partial<AgentConfig>>> = {}
): BaseAgent[] {
  const agentIds = PRESETS[preset]
  return agentIds.map((id) => {
    const config = { ...DEFAULT_CONFIGS[id], ...overrides[id] }
    const AgentClass = AGENT_CLASSES[id]
    return new AgentClass(config)
  })
}
```

- [ ] **Step 11: Write index.ts**

```typescript
// packages/agent-runtime/src/index.ts
export { BaseAgent } from './base-agent'
export { PMAgent } from './agents/pm'
export { POAgent } from './agents/po'
export { PlannerAgent } from './agents/planner'
export { CoderAgent } from './agents/coder'
export { ReviewerAgent } from './agents/reviewer'
export { ReporterAgent } from './agents/reporter'
export { getProvider } from './provider-factory'
export { buildAgentsForPreset } from './presets'
```

- [ ] **Step 12: Run tests**

```bash
pnpm test
```

Expected: PASS — base-agent tests (2) + provider-factory tests (5) all pass.

- [ ] **Step 13: Commit**

```bash
git add packages/agent-runtime/
git commit -m "feat(agent-runtime): base agent, 6 agent implementations, preset builder"
```

---

## Task 5: Pipeline Engine — Orchestrator + Rules Engine

**Files:**
- Create: `packages/pipeline-engine/src/state.ts`
- Create: `packages/pipeline-engine/src/rules-engine.ts`
- Create: `packages/pipeline-engine/src/engine.ts`
- Create: `packages/pipeline-engine/src/index.ts`
- Test: `packages/pipeline-engine/src/rules-engine.test.ts`
- Test: `packages/pipeline-engine/src/engine.test.ts`

- [ ] **Step 1: Write failing tests**

```typescript
// packages/pipeline-engine/src/rules-engine.test.ts
import { describe, it, expect } from 'vitest'
import { RulesEngine } from './rules-engine'
import type { PipelineRule, AgentStatus } from '@ai-worker/shared'

const rules: PipelineRule[] = [
  { id: 'coder-waits-planner', type: 'dependency', agent: 'coder', waitFor: 'planner', condition: 'completed' },
  { id: 'max-runtime', type: 'timeout', agent: '*', maxSeconds: 300 },
]

describe('RulesEngine', () => {
  it('canRun returns false when dependency not satisfied', () => {
    const engine = new RulesEngine(rules)
    const statuses: Record<string, AgentStatus> = { planner: 'running', coder: 'idle' }
    expect(engine.canRun('coder', statuses)).toBe(false)
  })

  it('canRun returns true when dependency is done', () => {
    const engine = new RulesEngine(rules)
    const statuses: Record<string, AgentStatus> = { planner: 'done', coder: 'idle' }
    expect(engine.canRun('coder', statuses)).toBe(true)
  })

  it('canRun returns true for agent with no dependency rule', () => {
    const engine = new RulesEngine(rules)
    const statuses: Record<string, AgentStatus> = { planner: 'idle' }
    expect(engine.canRun('planner', statuses)).toBe(true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm test
```

Expected: FAIL — `Cannot find module './rules-engine'`

- [ ] **Step 3: Write state.ts**

```typescript
// packages/pipeline-engine/src/state.ts
import { EventEmitter } from 'events'
import type { AgentId, AgentStatus, PipelineState, PresetName } from '@ai-worker/shared'
import { randomUUID } from 'crypto'

export class PipelineStateManager extends EventEmitter {
  private state: PipelineState

  constructor(preset: PresetName, task: string, agentIds: AgentId[]) {
    super()
    this.state = {
      id: randomUUID(),
      preset,
      task,
      status: 'running',
      startedAt: Date.now(),
      agents: Object.fromEntries(
        agentIds.map((id) => [id, { agentId: id, status: 'idle' as AgentStatus, tokensUsed: 0, logs: [] }])
      ) as PipelineState['agents'],
      pendingQuestions: [],
    }
  }

  get(): PipelineState {
    return this.state
  }

  setAgentStatus(agentId: AgentId, status: AgentStatus): void {
    this.state.agents[agentId].status = status
    this.emit('agentStatus', { agentId, status })
  }

  appendLog(agentId: AgentId, line: string): void {
    this.state.agents[agentId].logs.push(line)
    this.emit('log', { agentId, line })
  }

  setPipelineStatus(status: PipelineState['status']): void {
    this.state.status = status
    this.emit('pipelineStatus', { status })
  }
}
```

- [ ] **Step 4: Write rules-engine.ts**

```typescript
// packages/pipeline-engine/src/rules-engine.ts
import type { PipelineRule, BusinessRule, AgentId, AgentStatus } from '@ai-worker/shared'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'

export class RulesEngine {
  private pipelineRules: PipelineRule[]
  private businessRules: BusinessRule[]

  constructor(
    pipelineRules: PipelineRule[] = [],
    businessRules: BusinessRule[] = []
  ) {
    this.pipelineRules = pipelineRules
    this.businessRules = businessRules
  }

  static fromConfigDir(dir: string): RulesEngine {
    const pipelinePath = join(dir, 'rules', 'pipeline.json')
    const businessPath = join(dir, 'rules', 'business.json')
    const pipelineRules: PipelineRule[] = existsSync(pipelinePath)
      ? (JSON.parse(readFileSync(pipelinePath, 'utf-8')) as { rules: PipelineRule[] }).rules
      : []
    const businessRules: BusinessRule[] = existsSync(businessPath)
      ? (JSON.parse(readFileSync(businessPath, 'utf-8')) as { rules: BusinessRule[] }).rules
      : []
    return new RulesEngine(pipelineRules, businessRules)
  }

  canRun(agentId: AgentId, currentStatuses: Record<string, AgentStatus>): boolean {
    const depRule = this.pipelineRules.find(
      (r) => r.type === 'dependency' && r.agent === agentId
    )
    if (!depRule || !depRule.waitFor) return true
    return currentStatuses[depRule.waitFor] === 'done'
  }

  maxRetries(agentId: AgentId): number {
    const rule = this.pipelineRules.find(
      (r) => r.type === 'retry' && (r.agent === agentId || r.agent === '*')
    )
    return rule?.maxRetries ?? 3
  }

  timeoutSeconds(agentId: AgentId): number {
    const rule = this.pipelineRules.find(
      (r) => r.type === 'timeout' && (r.agent === agentId || r.agent === '*')
    )
    return rule?.maxSeconds ?? 300
  }

  getBusinessRules(): BusinessRule[] {
    return this.businessRules
  }
}
```

- [ ] **Step 5: Write engine.ts**

```typescript
// packages/pipeline-engine/src/engine.ts
import { EventEmitter } from 'events'
import chalk from 'chalk'
import type { PresetName, AgentId } from '@ai-worker/shared'
import { buildAgentsForPreset } from '@ai-worker/agent-runtime'
import type { BaseAgent } from '@ai-worker/agent-runtime'
import { PipelineStateManager } from './state'
import { RulesEngine } from './rules-engine'
import { join } from 'path'

export class PipelineEngine extends EventEmitter {
  private stateManager!: PipelineStateManager
  private agents: BaseAgent[] = []
  private rulesEngine!: RulesEngine
  private paused = false

  async start(options: {
    preset: PresetName
    task: string
    configDir?: string
  }): Promise<void> {
    const configDir = options.configDir ?? join(process.cwd(), '.ai-worker')
    this.rulesEngine = RulesEngine.fromConfigDir(configDir)
    this.agents = buildAgentsForPreset(options.preset)
    const agentIds = this.agents.map((a) => a.config.id)

    this.stateManager = new PipelineStateManager(options.preset, options.task, agentIds)

    // Forward agent events to pipeline engine events
    for (const agent of this.agents) {
      agent.on('log', ({ agentId, line }: { agentId: AgentId; line: string }) => {
        this.stateManager.appendLog(agentId, line)
        this.emit('log', { agentId, line })
      })
      agent.on('status', ({ agentId, status }: { agentId: AgentId; status: string }) => {
        this.stateManager.setAgentStatus(agentId, status as any)
        this.emit('agentStatus', { agentId, status })
      })
    }

    this.emit('start', this.stateManager.get())
    await this.runPipeline(options.task)
  }

  private async runPipeline(task: string): Promise<void> {
    let currentInput = task
    const outputs: Record<string, string> = {}

    for (const agent of this.agents) {
      await this.waitIfPaused()

      // Check dependency rules
      const statuses = Object.fromEntries(
        this.agents.map((a) => [a.config.id, a.status])
      ) as Record<string, any>

      if (!this.rulesEngine.canRun(agent.config.id, statuses)) {
        const waitFor = agent.config.id
        console.log(chalk.yellow(`[pipeline] Waiting for dependency before running ${waitFor}`))
        await this.waitForDependency(agent, statuses)
      }

      const timeoutMs = this.rulesEngine.timeoutSeconds(agent.config.id) * 1000
      const maxRetries = this.rulesEngine.maxRetries(agent.config.id)

      let lastOutput = ''
      let attempts = 0

      while (attempts < maxRetries) {
        attempts++
        try {
          const result = await Promise.race([
            agent.run(currentInput),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Timeout: ${agent.config.id}`)), timeoutMs)
            ),
          ])
          lastOutput = result
          outputs[agent.config.id] = result
          break
        } catch (err) {
          if (attempts >= maxRetries) {
            this.stateManager.setPipelineStatus('error')
            this.emit('error', { agentId: agent.config.id, error: String(err) })
            throw err
          }
          console.log(chalk.red(`[pipeline] ${agent.config.id} failed (attempt ${attempts}/${maxRetries}), retrying...`))
        }
      }

      currentInput = lastOutput
    }

    this.stateManager.setPipelineStatus('done')
    this.emit('done', { outputs })
  }

  private async waitIfPaused(): Promise<void> {
    while (this.paused) {
      await new Promise((r) => setTimeout(r, 500))
    }
  }

  private async waitForDependency(
    agent: BaseAgent,
    statuses: Record<string, any>
  ): Promise<void> {
    // Simple polling — in a real system this would be event-driven
    while (!this.rulesEngine.canRun(agent.config.id, statuses)) {
      await new Promise((r) => setTimeout(r, 1000))
      this.agents.forEach((a) => { statuses[a.config.id] = a.status })
    }
  }

  pause(): void {
    this.paused = true
    this.emit('paused')
  }

  resume(): void {
    this.paused = false
    this.emit('resumed')
  }

  getState(): ReturnType<PipelineStateManager['get']> | null {
    return this.stateManager?.get() ?? null
  }
}
```

- [ ] **Step 6: Write index.ts**

```typescript
// packages/pipeline-engine/src/index.ts
export { PipelineEngine } from './engine'
export { RulesEngine } from './rules-engine'
export { PipelineStateManager } from './state'
```

- [ ] **Step 7: Run tests**

```bash
pnpm test
```

Expected: PASS — 3 rules-engine tests pass.

- [ ] **Step 8: Commit**

```bash
git add packages/pipeline-engine/
git commit -m "feat(pipeline-engine): orchestrator, rules engine, pipeline state"
```

---

## Task 6: Default Config Files

**Files:**
- Create: `.ai-worker/agents/pm.json`
- Create: `.ai-worker/agents/po.json`
- Create: `.ai-worker/agents/planner.json`
- Create: `.ai-worker/agents/coder.json`
- Create: `.ai-worker/agents/reviewer.json`
- Create: `.ai-worker/agents/reporter.json`
- Create: `.ai-worker/pipelines/default.json`
- Create: `.ai-worker/rules/pipeline.json`
- Create: `.ai-worker/rules/business.json`

- [ ] **Step 1: Create agent config files**

```bash
mkdir -p .ai-worker/agents .ai-worker/pipelines .ai-worker/rules
```

`.ai-worker/rules/pipeline.json`:
```json
{
  "rules": [
    { "id": "coder-waits-planner", "type": "dependency", "agent": "coder", "waitFor": "planner", "condition": "completed" },
    { "id": "reviewer-waits-coder", "type": "dependency", "agent": "reviewer", "waitFor": "coder", "condition": "completed" },
    { "id": "reporter-waits-reviewer", "type": "dependency", "agent": "reporter", "waitFor": "reviewer", "condition": "completed" },
    { "id": "retry-on-fail", "type": "retry", "agent": "*", "maxRetries": 3 },
    { "id": "max-runtime", "type": "timeout", "agent": "*", "maxSeconds": 300 }
  ]
}
```

`.ai-worker/rules/business.json`:
```json
{
  "rules": [
    { "id": "require-tests", "description": "Every code feature must include unit tests", "enforcer": "reviewer" },
    { "id": "no-gpl", "description": "No GPL-licensed dependencies", "enforcer": "reviewer" },
    { "id": "lint-before-review", "description": "Code must pass TypeScript type check before Reviewer runs", "enforcer": "pipeline" }
  ]
}
```

`.ai-worker/pipelines/default.json`:
```json
{
  "id": "default",
  "name": "Default Pipeline",
  "description": "General-purpose software development pipeline",
  "preset": "dev"
}
```

- [ ] **Step 2: Commit**

```bash
git add .ai-worker/
git commit -m "chore: default agent configs, pipeline and business rules"
```

---

## Task 6.5: Project Registry

**Files:**
- Create: `packages/cli/src/projects.ts`
- Create: `packages/cli/src/commands/projects.ts`
- Modify: `packages/cli/src/commands/start.ts` — add `--project` flag
- Modify: `packages/cli/src/index.ts` — register projects command

Cho phép user quản lý nhiều dự án. Registry lưu ở `~/.ai-worker/projects.json`.

- [ ] **Step 1: Write failing test**

```typescript
// packages/cli/src/projects.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { tmpdir } from 'os'
import { join } from 'path'
import { promises as fs } from 'fs'
import { ProjectRegistry } from './projects'

describe('ProjectRegistry', () => {
  let registry: ProjectRegistry
  let tmpDb: string

  beforeEach(async () => {
    tmpDb = join(tmpdir(), `projects-test-${Date.now()}.json`)
    registry = new ProjectRegistry(tmpDb)
  })

  afterEach(async () => {
    await fs.rm(tmpDb, { force: true })
  })

  it('addProject stores a project and getAll returns it', () => {
    registry.addProject({ name: 'my-app', path: '/Users/josh/my-app' })
    const all = registry.getAll()
    expect(all).toHaveLength(1)
    expect(all[0].name).toBe('my-app')
  })

  it('getCurrent returns null initially', () => {
    expect(registry.getCurrent()).toBeNull()
  })

  it('setCurrent sets the active project', () => {
    registry.addProject({ name: 'my-app', path: '/Users/josh/my-app' })
    registry.setCurrent('my-app')
    expect(registry.getCurrent()?.name).toBe('my-app')
  })

  it('addProject throws if name already exists', () => {
    registry.addProject({ name: 'dup', path: '/a' })
    expect(() => registry.addProject({ name: 'dup', path: '/b' })).toThrow()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm test
```

Expected: FAIL — `Cannot find module './projects'`

- [ ] **Step 3: Write projects.ts**

```typescript
// packages/cli/src/projects.ts
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { DB_PATH } from '@ai-worker/shared'

export interface ProjectEntry {
  name: string
  path: string
  addedAt: number
}

interface ProjectStore {
  current: string | null
  projects: ProjectEntry[]
}

export class ProjectRegistry {
  private dbPath: string

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? `${DB_PATH}/projects.json`
  }

  private load(): ProjectStore {
    if (!existsSync(this.dbPath)) {
      return { current: null, projects: [] }
    }
    return JSON.parse(readFileSync(this.dbPath, 'utf-8')) as ProjectStore
  }

  private save(store: ProjectStore): void {
    mkdirSync(dirname(this.dbPath), { recursive: true })
    writeFileSync(this.dbPath, JSON.stringify(store, null, 2), 'utf-8')
  }

  addProject(entry: { name: string; path: string }): ProjectEntry {
    const store = this.load()
    if (store.projects.find((p) => p.name === entry.name)) {
      throw new Error(`Project "${entry.name}" already exists.`)
    }
    const project: ProjectEntry = { ...entry, addedAt: Date.now() }
    store.projects.push(project)
    if (store.projects.length === 1) store.current = entry.name
    this.save(store)
    return project
  }

  getAll(): ProjectEntry[] {
    return this.load().projects
  }

  getCurrent(): ProjectEntry | null {
    const store = this.load()
    if (!store.current) return null
    return store.projects.find((p) => p.name === store.current) ?? null
  }

  setCurrent(name: string): void {
    const store = this.load()
    if (!store.projects.find((p) => p.name === name)) {
      throw new Error(`Project "${name}" not found.`)
    }
    store.current = name
    this.save(store)
  }

  removeProject(name: string): void {
    const store = this.load()
    store.projects = store.projects.filter((p) => p.name !== name)
    if (store.current === name) store.current = store.projects[0]?.name ?? null
    this.save(store)
  }
}
```

- [ ] **Step 4: Write commands/projects.ts**

```typescript
// packages/cli/src/commands/projects.ts
import { Command } from 'commander'
import chalk from 'chalk'
import { ProjectRegistry } from '../projects'
import { existsSync } from 'fs'
import { resolve } from 'path'

export function projectsCommand(): Command {
  const cmd = new Command('projects').description('Manage projects')
  const registry = new ProjectRegistry()

  cmd
    .command('list')
    .description('List all projects')
    .action(() => {
      const projects = registry.getAll()
      const current = registry.getCurrent()
      if (projects.length === 0) {
        console.log(chalk.gray('No projects. Run: ai-worker projects add <path>'))
        return
      }
      console.log(chalk.bold('\n Projects:\n'))
      for (const p of projects) {
        const active = p.name === current?.name ? chalk.green(' ● (active)') : ''
        console.log(`  ${chalk.cyan(p.name.padEnd(20))} ${chalk.gray(p.path)}${active}`)
      }
      console.log()
    })

  cmd
    .command('add <path>')
    .description('Add a project folder (e.g. ai-worker projects add ./my-app)')
    .option('-n, --name <name>', 'Project name (defaults to folder name)')
    .action((projectPath: string, opts: { name?: string }) => {
      const absPath = resolve(projectPath)
      if (!existsSync(absPath)) {
        console.error(chalk.red(`Path not found: ${absPath}`))
        process.exit(1)
      }
      const name = opts.name ?? absPath.split('/').pop() ?? 'project'
      registry.addProject({ name, path: absPath })
      console.log(chalk.green(`✓ Project "${name}" added: ${absPath}`))
    })

  cmd
    .command('use <name>')
    .description('Switch to a project')
    .action((name: string) => {
      registry.setCurrent(name)
      const p = registry.getCurrent()
      console.log(chalk.green(`✓ Now using project: ${p?.name} (${p?.path})`))
    })

  cmd
    .command('remove <name>')
    .description('Remove a project from the registry')
    .action((name: string) => {
      registry.removeProject(name)
      console.log(chalk.gray(`Removed project: ${name}`))
    })

  return cmd
}
```

- [ ] **Step 5: Run tests**

```bash
pnpm test
```

Expected: PASS — 4 ProjectRegistry tests pass.

- [ ] **Step 6: Commit**

```bash
git add packages/cli/src/projects.ts packages/cli/src/projects.test.ts packages/cli/src/commands/projects.ts
git commit -m "feat(cli): project registry — add, list, use, remove projects"
```

---

## Task 7: CLI

**Files:**
- Create: `packages/cli/src/index.ts`
- Create: `packages/cli/src/commands/start.ts`
- Create: `packages/cli/src/commands/answer.ts`
- Create: `packages/cli/src/commands/ask-po.ts`
- Create: `packages/cli/src/commands/notifications.ts`
- Create: `packages/cli/src/commands/history.ts`
- Create: `packages/cli/src/commands/agents.ts`
- Create: `packages/cli/src/commands/mcp-server.ts`
- Create: `packages/cli/src/ui/preset-selector.tsx`

- [ ] **Step 1: Write cli/src/index.ts**

```typescript
// packages/cli/src/index.ts
#!/usr/bin/env node
import 'dotenv/config'
import { Command } from 'commander'
import { startCommand } from './commands/start'
import { answerCommand } from './commands/answer'
import { askPoCommand } from './commands/ask-po'
import { notificationsCommand } from './commands/notifications'
import { historyCommand } from './commands/history'
import { agentsCommand } from './commands/agents'
import { mcpServerCommand } from './commands/mcp-server'
import { projectsCommand } from './commands/projects'

const program = new Command()
  .name('ai-worker')
  .description('MCP-first multi-agent AI pipeline runner')
  .version('0.1.0')

program.addCommand(startCommand())
program.addCommand(answerCommand())
program.addCommand(askPoCommand())
program.addCommand(notificationsCommand())
program.addCommand(historyCommand())
program.addCommand(agentsCommand())
program.addCommand(mcpServerCommand())
program.addCommand(projectsCommand())

program.parse()
```

- [ ] **Step 2: Write commands/start.ts**

```typescript
// packages/cli/src/commands/start.ts
import { Command } from 'commander'
import chalk from 'chalk'
import ora from 'ora'
import { PipelineEngine } from '@ai-worker/pipeline-engine'
import type { PresetName, AgentId } from '@ai-worker/shared'
import { ProjectRegistry } from '../projects'
import { join } from 'path'

export function startCommand(): Command {
  return new Command('start')
    .description('Start a pipeline')
    .option('-p, --preset <preset>', 'Preset: dev|report|video|full|custom', 'dev')
    .option('-t, --task <task>', 'Task description')
    .option('--project <name>', 'Project to run pipeline in (uses active project if not set)')
    .action(async (opts: { preset: PresetName; task?: string; project?: string }) => {
      const registry = new ProjectRegistry()

      // Resolve project config dir
      let configDir: string
      if (opts.project) {
        registry.setCurrent(opts.project)
      }
      const current = registry.getCurrent()
      configDir = current ? join(current.path, '.ai-worker') : join(process.cwd(), '.ai-worker')

      if (current) {
        console.log(chalk.gray(`Project: ${current.name} (${current.path})`))
      }

      const task = opts.task ?? (await promptForTask())

      console.log(chalk.green(`\n⚡ AI-Worker starting — preset: ${opts.preset}\n`))

      const engine = new PipelineEngine()

      engine.on('log', ({ agentId, line }: { agentId: AgentId; line: string }) => {
        const colors: Record<string, chalk.Chalk> = {
          pm: chalk.green, po: chalk.magenta,
          planner: chalk.cyan, coder: chalk.blue,
          reviewer: chalk.yellow, reporter: chalk.white,
        }
        const color = colors[agentId] ?? chalk.white
        console.log(color(`[${agentId}] ${line}`))
      })

      engine.on('agentStatus', ({ agentId, status }: { agentId: AgentId; status: string }) => {
        const icon = status === 'running' ? '▶' : status === 'done' ? '✓' : status === 'error' ? '✗' : '○'
        console.log(chalk.gray(`  ${icon} ${agentId}: ${status}`))
      })

      const spinner = ora('Pipeline running...').start()

      engine.on('done', ({ outputs }: { outputs: Record<string, string> }) => {
        spinner.succeed(chalk.green('Pipeline complete!'))
        console.log(chalk.bold('\n📋 Final output:'))
        const lastAgent = Object.keys(outputs).pop()
        if (lastAgent) console.log(outputs[lastAgent])
      })

      engine.on('error', ({ agentId, error }: { agentId: string; error: string }) => {
        spinner.fail(chalk.red(`Pipeline failed at ${agentId}: ${error}`))
        process.exit(1)
      })

      await engine.start({ preset: opts.preset, task, configDir })
    })
}

async function promptForTask(): Promise<string> {
  const { createInterface } = await import('readline')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((resolve) => {
    rl.question(chalk.cyan('📝 Task description: '), (answer) => {
      rl.close()
      resolve(answer)
    })
  })
}
```

- [ ] **Step 3: Write commands/answer.ts**

```typescript
// packages/cli/src/commands/answer.ts
import { Command } from 'commander'
import chalk from 'chalk'
import { createInterface } from 'readline'
import { listPendingQuestions, answerQuestion } from '@ai-worker/mcp-server'

export function answerCommand(): Command {
  return new Command('answer')
    .description('Answer pending questions from PM/PO agents')
    .action(async () => {
      const questions = listPendingQuestions()
      if (questions.length === 0) {
        console.log(chalk.gray('No pending questions.'))
        return
      }

      const rl = createInterface({ input: process.stdin, output: process.stdout })

      for (const q of questions) {
        console.log(chalk.cyan(`\n[${q.agentId.toUpperCase()}] asks (${q.priority} priority):`))
        console.log(chalk.white(q.question))
        if (q.context) console.log(chalk.gray(`Context: ${q.context}`))

        const answer = await new Promise<string>((resolve) => {
          rl.question(chalk.green('Your answer: '), resolve)
        })

        answerQuestion(q.id, answer)
        console.log(chalk.gray('✓ Answer recorded'))
      }

      rl.close()
      console.log(chalk.green(`\n✓ Answered ${questions.length} question(s).`))
    })
}
```

- [ ] **Step 4: Write commands/ask-po.ts**

```typescript
// packages/cli/src/commands/ask-po.ts
import { Command } from 'commander'
import chalk from 'chalk'
import { buildAgentsForPreset } from '@ai-worker/agent-runtime'
import { POAgent } from '@ai-worker/agent-runtime'

export function askPoCommand(): Command {
  return new Command('ask-po')
    .description('Ask the PO agent a question about the project')
    .argument('<question>', 'Question to ask')
    .action(async (question: string) => {
      console.log(chalk.magenta('\n🎯 Asking PO...\n'))
      const agents = buildAgentsForPreset('full')
      const po = agents.find((a): a is POAgent => a.config.id === 'po')
      if (!po) {
        console.error(chalk.red('PO agent not available'))
        process.exit(1)
      }
      const answer = await po.answerQuery(question)
      console.log(chalk.white('\n📋 PO says:\n'))
      console.log(answer)
    })
}
```

- [ ] **Step 5: Write commands/notifications.ts**

```typescript
// packages/cli/src/commands/notifications.ts
import { Command } from 'commander'
import chalk from 'chalk'

export function notificationsCommand(): Command {
  return new Command('notifications')
    .description('Show team notifications (GitHub pushes, Jira updates)')
    .action(() => {
      // Notifications are stored in Plan 3 (collaboration layer)
      console.log(chalk.gray('No notifications yet. Set up GitHub webhook in Plan 3.'))
    })
}
```

- [ ] **Step 6: Write commands/history.ts**

```typescript
// packages/cli/src/commands/history.ts
import { Command } from 'commander'
import chalk from 'chalk'
import Database from 'better-sqlite3'
import { HISTORY_DB, DB_PATH } from '@ai-worker/shared'
import { mkdirSync, existsSync } from 'fs'

export function historyCommand(): Command {
  return new Command('history')
    .description('Show pipeline run history')
    .option('-n, --limit <n>', 'Number of runs to show', '10')
    .action((opts: { limit: string }) => {
      if (!existsSync(HISTORY_DB)) {
        console.log(chalk.gray('No history yet.'))
        return
      }
      const db = new Database(HISTORY_DB)
      const rows = db
        .prepare('SELECT * FROM runs ORDER BY startedAt DESC LIMIT ?')
        .all(parseInt(opts.limit)) as Array<{
          id: string; preset: string; task: string; status: string; startedAt: number
        }>
      db.close()

      if (rows.length === 0) {
        console.log(chalk.gray('No history yet.'))
        return
      }

      for (const row of rows) {
        const icon = row.status === 'done' ? chalk.green('✓') : row.status === 'error' ? chalk.red('✗') : chalk.yellow('◐')
        const date = new Date(row.startedAt).toLocaleString()
        console.log(`${icon} [${row.preset}] ${row.task.slice(0, 60)} — ${chalk.gray(date)}`)
      }
    })
}
```

- [ ] **Step 7: Write commands/agents.ts**

```typescript
// packages/cli/src/commands/agents.ts
import { Command } from 'commander'
import chalk from 'chalk'
import { buildAgentsForPreset } from '@ai-worker/agent-runtime'

export function agentsCommand(): Command {
  const cmd = new Command('agents').description('Manage agents')

  cmd
    .command('list')
    .description('List all available agents')
    .action(() => {
      const agents = buildAgentsForPreset('full')
      console.log(chalk.bold('\n Available agents:\n'))
      for (const agent of agents) {
        console.log(
          `  ${agent.config.emoji} ${chalk.bold(agent.config.name.padEnd(10))} ` +
          `${chalk.gray(agent.config.model.padEnd(22))} ${chalk.dim(agent.config.role.slice(0, 50))}`
        )
      }
      console.log()
    })

  return cmd
}
```

- [ ] **Step 8: Write commands/mcp-server.ts**

```typescript
// packages/cli/src/commands/mcp-server.ts
import { Command } from 'commander'
import { startMcpServer } from '@ai-worker/mcp-server'

export function mcpServerCommand(): Command {
  return new Command('mcp-server')
    .description('Start MCP server in stdio mode (for Claude Desktop / Cursor)')
    .action(async () => {
      await startMcpServer()
    })
}
```

- [ ] **Step 9: Build all packages**

```bash
cd /Users/josh/AI-worker
pnpm build
```

Expected: all 5 packages build successfully with no TypeScript errors.

- [ ] **Step 10: Test CLI locally**

```bash
node packages/cli/dist/index.js --help
node packages/cli/dist/index.js agents list
```

Expected: help output printed, agents list shows 6 agents.

- [ ] **Step 11: Run all tests**

```bash
pnpm test
```

Expected: PASS — all tests pass.

- [ ] **Step 12: Commit**

```bash
git add packages/cli/ packages/pipeline-engine/ .ai-worker/
git commit -m "feat(cli): Commander CLI — start, answer, ask-po, notifications, history, agents, mcp-server"
```

---

## Task 8: README + Documentation

**Files:**
- Create: `README.md`
- Create: `docs/getting-started.md`
- Create: `docs/agents.md`
- Create: `docs/rules.md`
- Create: `docs/cli-reference.md`
- Create: `docs/mcp-server.md`

- [ ] **Step 1: Create README.md**

```markdown
# ⚡ AI-Worker

A CLI-first, MCP-standard multi-agent AI pipeline. Run teams of specialized AI agents (PM, PO, Planner, Coder, Reviewer, Reporter) in automated workflows to produce software, reports, or scripts.

## Quick Start

\`\`\`bash
# Install
npm install -g @ai-worker/cli   # or: pnpm install

# Configure API keys
cp .env.example .env
# Edit .env with your ANTHROPIC_API_KEY, OPENAI_API_KEY, etc.

# Run a development pipeline
ai-worker start --preset dev --task "Build a REST API for user authentication"

# Answer questions from PM/PO
ai-worker answer

# Ask the PO about the project
ai-worker ask-po "Should we add rate limiting in v1?"

# View history
ai-worker history
\`\`\`

## Presets

| Preset | Agents | Use Case |
|--------|--------|----------|
| `dev` | PM + Planner + Coder + Reviewer | Software development |
| `report` | PM + PO + Planner + Reporter | Business reporting |
| `video` | PM + Planner + Coder + Reviewer | Video script production |
| `full` | All 6 agents | Complete pipeline |

## MCP Server (Claude Desktop / Cursor)

\`\`\`bash
ai-worker mcp-server
\`\`\`

Add to Claude Desktop config (`~/Library/Application Support/Claude/claude_desktop_config.json`):

\`\`\`json
{
  "mcpServers": {
    "ai-worker": {
      "command": "ai-worker",
      "args": ["mcp-server"]
    }
  }
}
\`\`\`

## Documentation

- [Getting Started](docs/getting-started.md)
- [Agents Guide](docs/agents.md)
- [Rules Reference](docs/rules.md)
- [CLI Reference](docs/cli-reference.md)
- [MCP Server Guide](docs/mcp-server.md)

## Project Structure

\`\`\`
packages/
  shared/           — Shared TypeScript types and constants
  mcp-server/       — MCP Server (tool registry)
  agent-runtime/    — Agent base class + 6 agent implementations
  pipeline-engine/  — Orchestrator, rules engine, question queue
  cli/              — CLI entry point (Commander.js)
dashboard/          — Web dashboard (Plan 2)
.ai-worker/         — Project-local agent and rule configs
\`\`\`

## License

MIT
```

- [ ] **Step 2: Create docs/getting-started.md** — write install steps, .env setup, first pipeline run, example output

- [ ] **Step 3: Create docs/agents.md** — document each agent (PM, PO, Planner, Coder, Reviewer, Reporter): role, default model, available tools, how to override model in config

- [ ] **Step 4: Create docs/rules.md** — document pipeline.json and business.json rule schemas with all examples

- [ ] **Step 5: Create docs/cli-reference.md** — document all CLI commands with flags and examples

- [ ] **Step 6: Create docs/mcp-server.md** — Claude Desktop and Cursor setup instructions, available tools list

- [ ] **Step 7: Commit**

```bash
git add README.md docs/
git commit -m "docs: README, getting started, agents, rules, CLI reference, MCP server guide"
```

---

## Task 9: Final Push to GitHub

- [ ] **Step 1: Run full test suite**

```bash
pnpm test
```

Expected: all tests pass.

- [ ] **Step 2: Build all packages**

```bash
pnpm build
```

Expected: no errors.

- [ ] **Step 3: Verify CLI works end to end**

```bash
node packages/cli/dist/index.js agents list
node packages/cli/dist/index.js --help
```

- [ ] **Step 4: Push to GitHub**

```bash
git push origin main
```

Expected: all commits pushed to `https://github.com/Anhtuan1/AI-worker`.

---

## Self-Review Checklist

- [x] **Spec coverage:** Role presets ✓ | PM/PO async questions ✓ | Multi-provider ✓ | MCP Server ✓ | Pipeline rules ✓ | Business rules ✓ | CLI commands ✓ | History ✓ | Config files ✓
- [x] **Placeholders:** No TBD/TODO in code steps — github/jira stubs documented as stubs with note "real implementation in Plan 3"
- [x] **Type consistency:** `AgentId`, `PresetName`, `PipelineRule`, `LLMMessage` defined in Task 1 and used consistently in Tasks 2–7
- [x] **Missing from spec:** Dashboard UI → Plan 2 | Real GitHub/Jira/Figma integration → Plan 3 | Collaboration webhooks → Plan 3
