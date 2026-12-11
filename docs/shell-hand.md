# Shell hand: agents that run a real project's commands

The pointer hand drives apps through the screen. The **shell hand** lets agents run a project's own command-line tool, read the output, and continue. This is how a trade pack becomes a team that works on a running project instead of only writing files.

## How it works

1. An agent with `"hands": ["shell"]` writes commands in a fenced `run` block, one per line:
   ````
   ```run
   node tool.js info xe-dap-single-speed-trang
   ```
   ````
2. The engine checks each command against the allowlist, runs it in the pack's working folder, and gives the agent the exit code and output (last 6000 characters).
3. The agent continues: more commands, or a final report with no `run` block. Up to `maxTurns` rounds per step (default 6).
4. The whole transcript (commands and output) goes into `steps/NN-<agent>.md`, so the next agents and the reviewer see what really happened.

`{deliverables}` in a command becomes the folder where the agent's ```` ```file: ```` blocks were saved. An agent can deliver `patch.json` and then run `node tool.js patch <id> {deliverables}/patch.json`.

## Pack configuration

```json
"shell": {
  "cwd": ".",
  "allow": ["node tool\\.js (list|status)", "node tool\\.js (info|claim) [a-z0-9-]+"],
  "timeoutSec": 900,
  "maxTurns": 6
},
"agents": [
  { "id": "qa", "hands": ["shell"], "shellAllow": ["node tool\\.js info [a-z0-9-]+"] }
]
```

- `cwd` is relative to the project root (the folder that holds `.ai-worker/`).
- `allow`: regular expressions. Each must match the **whole** command (the engine anchors them).
- `shellAllow` on an agent narrows the list for that agent. Example: QA can only read; only the publisher can approve.

## Safety

- No shell is involved. The command is split into arguments and spawned directly (on Windows, `npm/npx/pnpm` go through cmd.exe).
- `; & | < > \` $ %VAR%` and line breaks are refused, so commands cannot be chained or redirected.
- A command not on the list is not run. The agent sees `(REFUSED: …)` and can change course.
- Each command has a timeout (`timeoutSec`) and is killed after it.
- The project's tool decides what is allowed on its data. For example, `tool.js patch` refuses prices and on-screen "AI" text. The allowlist only decides which tool commands an agent may call.

Tests: `packages/pipeline-engine/src/shell.test.ts`.
