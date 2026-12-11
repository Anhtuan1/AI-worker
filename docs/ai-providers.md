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
- If you choose DeepSeek and there is no key, init asks for it and saves it to `.env` without printing it back.
- Answer `y` to give single agents their own model. A common split: DeepSeek for writers, Claude CLI for reviewers and anything that looks at images. The choices are saved to `.ai-worker/agents/<id>.json`.
- Non-interactive: `ai-worker init --provider claude-cli --yes`, or `--reasoning deepseek-chat --fast claude-cli/haiku`.

## Providers

| Provider | Model ids | Needs | Images (screen control) |
|---|---|---|---|
| Claude CLI | `claude-cli/sonnet`, `claude-cli/haiku`, `claude-cli/opus` | Claude Code installed and logged in (`claude`); optional `CLAUDE_CLI_PATH` | yes |
| DeepSeek | `deepseek-chat`, `deepseek-reasoner` | `DEEPSEEK_API_KEY` | **no** |
| AI proxy | `claude-…` | `AI_PROXY_BASE_URL`, `AI_PROXY_API_KEY`, `AI_PROXY_FORMAT` | yes |
| Anthropic | `claude-sonnet-4-6`, `claude-haiku-4-5` | `ANTHROPIC_API_KEY` | yes |
| OpenAI | `gpt-4o`, `gpt-4o-mini`, `o3…` | `OPENAI_API_KEY` | yes |
| Google | `gemini-…` | `GOOGLE_API_KEY` | yes |
| Ollama | `ollama/<name>` | local Ollama | model-dependent |

### Claude CLI details

Each call runs `claude -p` headless with no tools, no session saved and your settings not loaded. It sends `--system-prompt` and stream-json input (text plus images), and reads the `result` line. It uses your Claude Code login: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL` from `.env` are removed for the child process, because placeholder keys would override the login. Set `CLAUDE_CLI_USE_ENV_KEY=1` to keep them.

Test one model: `ai-worker check-ai claude-cli/haiku`, `ai-worker check-ai deepseek-chat`.
