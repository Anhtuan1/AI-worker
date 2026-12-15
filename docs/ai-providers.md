# Choosing the AI (manual)

`ai-worker init` step 2 lists every provider with ✓ (ready) or ✗ (and what it needs). You pick:

```
2. Chọn AI (thủ công) / Choose the AI
   1. ✓ Claude CLI (đăng nhập Claude Code, không cần API key) [theo gói Claude của bạn]
   2. ✗ DeepSeek API [rẻ nhất, không xem được ảnh] — cần DEEPSEEK_API_KEY
   3. ✗ AI proxy (Claude qua proxy của bạn) — cần AI_PROXY_BASE_URL
   …
  Agent lập kế hoạch & sản xuất (reasoning) — số nhà cung cấp hoặc gõ tên model [1]:
  Agent review & việc nhẹ (fast) — số nhà cung cấp hoặc gõ tên model [1]:
  Chọn model riêng cho từng agent? [y/N]:
```

- Type a **number** to pick a provider and then one of its models, or type any **model id**.
- If you choose DeepSeek or Grok and there is no key, init asks for it and saves it to `.env` without printing it back.
- Answer `y` to give single agents their own model. A common split: DeepSeek for writers, Claude CLI for reviewers and anything that looks at images. The choices are saved to `.ai-worker/agents/<id>.json`.
- Non-interactive: `ai-worker init --provider claude-cli --yes`, or `--provider xai`, or `--reasoning grok-4.7 --fast grok-4.3`.

## From the dashboard

**Settings → AI providers** is where you sign in. Claude CLI, Grok CLI, and Codex CLI have **Sign in** (a window opens on this computer). The other providers have a key field; the key is written to `.env` and the running dashboard uses it immediately. It is not shown again.

On a project's **Team** tab, each agent's **AI** menu lists every provider, including ones that are not signed in yet. **Sign in to an AI** on that tab opens Settings.

## Providers

| Provider | Model ids | Needs | Images (screen control) |
|---|---|---|---|
| Claude CLI | `claude-cli/sonnet`, `claude-cli/haiku`, `claude-cli/opus` | Claude Code installed and logged in (`claude`); optional `CLAUDE_CLI_PATH` | yes |
| Grok CLI | `grok-cli/grok-4.7`, `grok-cli/grok-4.7-build-fast`, `grok-cli/grok-4.6` | Grok CLI installed and logged in (`grok login`); optional `GROK_CLI_PATH` | yes |
| Codex CLI | `codex-cli/gpt-6-luna`, `codex-cli/gpt-5.6-luna` | Codex CLI installed and logged in (`codex login`); optional `CODEX_CLI_PATH` | yes |
| DeepSeek | `deepseek-chat`, `deepseek-reasoner` | `DEEPSEEK_API_KEY` | **no** |
| Grok (xAI) | `grok-4.7`, `grok-4.3`, `grok-4.20` | `XAI_API_KEY` | yes |
| AI proxy | `claude-…` | `AI_PROXY_BASE_URL`, `AI_PROXY_API_KEY`, `AI_PROXY_FORMAT` | yes |
| Anthropic | `claude-sonnet-4-6`, `claude-haiku-4-5` | `ANTHROPIC_API_KEY` | yes |
| OpenAI | `gpt-4o`, `gpt-4o-mini`, `o3…` | `OPENAI_API_KEY` | yes |
| Google | `gemini-…` | `GOOGLE_API_KEY` | yes |
| Ollama | `ollama/<name>` | local Ollama | model-dependent |

### Claude CLI details

Each call runs `claude -p` headless with no tools, no session saved and your settings not loaded. It sends `--system-prompt` and stream-json input (text plus images), and reads the `result` line. It uses your Claude Code login: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL` from `.env` are removed for the child process, because placeholder keys would override the login. Set `CLAUDE_CLI_USE_ENV_KEY=1` to keep them.

Test one model: `ai-worker check-ai claude-cli/haiku`, `ai-worker check-ai deepseek-chat`, `ai-worker check-ai grok-4.7`.

### Grok CLI details

Each call runs `grok -p` headless as a plain model. Plan mode is off and the built-in tools are disallowed: plan mode starts the Grok Build agent, and `--max-turns 1` then exits with `max turns reached` as soon as that agent calls a tool, before it writes the answer. Up to 4 turns are allowed so a refused tool call can still be followed by the text. Memory is off, and the working directory is a fresh temp folder. Model ids are `grok-cli/<id>` where `<id>` is a name from `grok models` (`grok-4.7` by default, `grok-4.7-build-fast` for review and light work). Screenshots go through `--image`. The child process drops `XAI_API_KEY` so a placeholder in `.env` does not override the grok.com login. Set `GROK_CLI_USE_ENV_KEY=1` to keep it. Set `GROK_CLI_PATH` if `grok` is not on `PATH`.

Test: `ai-worker check-ai grok-cli/grok-4.7`.

### Codex CLI details

Each call runs `codex exec` headless as a plain model. Built-in tools (shell, browser, computer use, web search) are disabled, the sandbox is read-only, and the working directory is a fresh temp folder. User config and MCP servers are not loaded, so a project's Codex setup cannot change the call. Auth still uses the ChatGPT login in `CODEX_HOME`. Model ids are `codex-cli/<id>` where `<id>` is a name from `codex debug models` that this ChatGPT account can use (`gpt-6-luna` by default, `gpt-5.6-luna` for lighter work). A model that exists in the CLI but is not on the ChatGPT plan is rejected by Codex. Screenshots go through `-i`. The child process drops `OPENAI_API_KEY` and `CODEX_API_KEY` so a placeholder in `.env` does not override the ChatGPT login. Set `CODEX_CLI_USE_ENV_KEY=1` to keep them. Set `CODEX_CLI_PATH` if `codex` is not on `PATH`.

Test: `ai-worker check-ai codex-cli/gpt-6-luna`.

### Grok API details

Set `XAI_API_KEY` in `.env` (from [console.x.ai](https://console.x.ai)). Calls go to `https://api.x.ai/v1`. Override the host with `XAI_BASE_URL` if you use a proxy. `grok-4.7` is the default for planning and production; `grok-4.3` is the cheaper fast model. Both accept screenshots, so they can drive screen control. Saving the key from Settings applies it immediately. A key edited in `.env` by hand is picked up the next time the dashboard starts.
