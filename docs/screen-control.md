# Screen control (pointer hand)

Agents can **see the screen and use the mouse and keyboard** in desktop apps: CapCut, Figma, Canva, Photoshop, and a terminal for running code and tests visibly. Each step works like this:

```
screenshot of ONE window ──► vision model decides ONE action (JSON) ──► safety checks ──► mouse/keyboard ──► repeat
```

Windows only for now: a resident PowerShell process uses user32 (`SetCursorPos`, `mouse_event`) and is DPI-aware. A macOS driver can be added behind the same `PointerDriver` interface.

## Commands

```bash
ai-worker windows                         # list open windows (pick a title for --window)
ai-worker operate --app capcut --goal "Split the clip at 00:05 and delete the second half"
ai-worker operate --app figma  --goal "Rename the 'Login' button to 'Đăng nhập'" --confirm
ai-worker operate --app terminal --window "AI-Worker demo" --goal "Run pnpm test and report the result"
ai-worker operate --app capcut --dry-run --goal "Find the export button"   # plans 1 action, touches nothing
```

| Option | Meaning |
|---|---|
| `--app <id>` | `figma`, `capcut`, `canva`, `photoshop`, `terminal`, `generic` (app notes, blocked keys) |
| `--window <text>` | bind to a window whose title contains the text (otherwise the app's largest window) |
| `--model <id>` | must be a model that can **see images**: `claude-cli/sonnet` (default), `claude-sonnet-4-6`, `gpt-4o`, `gemini-…`. DeepSeek cannot. |
| `--max-actions <n>` | hard limit (default 30) |
| `--confirm` | ask before every action |
| `--dry-run` | screenshot + plan the first action, no mouse/keyboard |

Outputs go to `output/<time>-operate-<app>/`: `shots/NNN-before.png` (every step), `actions.jsonl` (each action with its reason), and `SUMMARY.md`.

## Safety

- **Takeover:** move the mouse and the agent stops (the cursor moved more than 12 px from where the agent put it). You can also create `~/.ai-worker/STOP`.
- **One window:** clicks outside the bound window's screenshot are refused. So are clicks on the title-bar close/minimise box.
- **Blocked keys per app:** Alt+F4 and Ctrl+W everywhere. Ctrl+Q in CapCut, for example.
- **Terminal allowlist:** in `terminal` the agent may type only build/test/read commands (`pnpm test`, `npx vitest …`, `node x.js …`, `git status|diff|log`, `dir`, `cd`). Anything with `; & | > < \` $` is refused before a key is pressed. So are `git push`, `del` and `rm`.
- **Ask, don't guess:** an `ask` action stops the run and posts a question (`ai-worker answer`). Exporting, publishing and deleting are listed as gated in every app profile.
- **3-second countdown** before the first action.

## Example: run the tests visibly on screen

```powershell
# 1. Open a terminal the agent can bind to
start cmd /k "title AI-Worker demo && cd /d C:\path\to\AI-worker"
# 2. Let the agent drive it
ai-worker operate --app terminal --window "AI-Worker demo" --max-actions 10 ^
  --goal "Run the unit tests with: pnpm test. Wait until they finish, then report how many passed or failed."
```

Real run on 12/12/2026, model `claude-cli/sonnet`:

```
bound to "AI-Worker demo" (979x512)
💭 The terminal is at the repo prompt. Click to focus the window first.     🖱️ click (490,250)
💭 Type the test command.                                                   🖱️ type "pnpm test"
💭 Run it.                                                                  🖱️ key enter
💭 Vitest is running.                                                       🖱️ wait 5000 ms
💭 The prompt is back: 16 files, 97 tests passed.
DONE: Test Files 16 passed (16), Tests 97 passed (97), 0 failed. Duration 3.71s.
```

You see every click and keystroke on screen as it happens; the screenshots stay in the output folder.

## Example: CapCut and Figma

```bash
ai-worker operate --app capcut --goal "Open the project 'battle-rope-v2', add the auto-captions in Vietnamese, then stop before export"
ai-worker operate --app figma --window "Landing" --goal "Change the hero headline to 'Giao hàng 2 giờ' and align it center"
```

Tips: keep the app maximised, and avoid moving the mouse unless you want to take over. Run `--dry-run` first on a new app.

## Using it from code

```ts
import { operate, WindowsDriver, findApp } from '@ai-worker/agent-runtime'
const r = await operate({ goal: '…', app: findApp('capcut')!, model: 'claude-cli/sonnet', driver: new WindowsDriver(), outputDir: 'out' })
// r.status: done | needs_input | stopped | dry_run | error
```

Tests use a fake driver (`packages/agent-runtime/src/hands/pointer/pointer.test.ts`). They cover coordinate mapping, bounds, blocked keys, takeover, STOP, action limit, dry run, ask, and the terminal allowlist.
