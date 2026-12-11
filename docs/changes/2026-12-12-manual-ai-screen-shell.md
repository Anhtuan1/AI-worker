# Change log: manual AI choice, screen control, shell hand (12/12/2026)

## What changed

| Area | Change | Files |
|---|---|---|
| AI choice | `ai-worker init` step 2 lists every provider with ✓/✗ and its cost. You pick a provider or model per tier, or per agent. The DeepSeek key is saved to `.env` without being echoed. | `packages/cli/src/commands/init.ts`, `packages/cli/src/company.ts`, `packages/agent-runtime/src/trades/models.ts` |
| Claude CLI | New provider `claude-cli/<sonnet\|haiku\|opus>`: runs `claude -p` headless (stream-json, images, no tools) on the Claude Code login | `packages/agent-runtime/src/providers/claude-cli.ts` |
| DeepSeek | New provider `deepseek-chat` / `deepseek-reasoner` (text only) | `packages/agent-runtime/src/providers/deepseek.ts` |
| Screen control | `ai-worker windows`, `ai-worker operate`: the agent sees one window and drives mouse and keyboard. Profiles: Figma, CapCut, Canva, Photoshop, terminal. Safety: takeover on mouse move, STOP file, bounds, blocked keys, terminal command allowlist, dry run, confirm | `packages/agent-runtime/src/hands/pointer/*`, `packages/cli/src/commands/operate.ts` |
| Shell hand | Agents with `"hands": ["shell"]` run allowlisted commands of a project and read the output. Pack-level `shell` and per-agent `shellAllow` | `packages/pipeline-engine/src/shell.ts`, `packages/pipeline-engine/src/engine.ts` |
| Reviews | A reviewer's **last** `VERDICT:` line decides | `packages/pipeline-engine/src/trade-run.ts` |
| CLI | `start --exit` for scheduled runs; `check-ai claude-cli/haiku` | `packages/cli/src/commands/start.ts`, `packages/cli/src/commands/check-ai.ts` |

## Screen operations you can watch

1. **Run tests on screen:**
   ```
   start cmd /k "title AI-Worker demo"
   ai-worker operate --app terminal --window "AI-Worker demo" --goal "Run pnpm test and report"
   ```
   The agent clicks into the window, types `pnpm test`, presses Enter, waits, reads the result, and reports "16 files / 97 tests passed". You see each step happen, and each screenshot is saved in `output/…-operate-terminal/shots`.
2. **CapCut / Figma:** `ai-worker operate --app capcut --dry-run --goal "Find the export button"`. Dry run first: on CapCut it chose Menu (70,11) without clicking. Then run it without `--dry-run`.
3. **Take back control:** move the mouse, or create `~/.ai-worker/STOP`.

## Tests

`pnpm test`: 17 files, 104 tests. New:
- `pointer.test.ts`: session, operate, toSendKeys, terminal allowlist, claude-cli provider.
- `shell.test.ts`: helpers, an engine run with commands, per-agent lists.

## Real use

The TikTok Shop video desk pilot is described in [../pilots/tiktok-shop.md](../pilots/tiktok-shop.md).
