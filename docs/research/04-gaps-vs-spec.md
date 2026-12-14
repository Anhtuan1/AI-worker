# Gaps against the spec and plan 1

Read with `docs/superpowers/specs/2026-12-11-ai-worker-design.md` and `docs/superpowers/plans/2026-12-11-plan1-foundation-core.md`.

The kernel in the spec is still the right orchestration layer: presets, MCP, rules, question queue, history. The gap is that the kernel is being filled with only the software trade, while the product aims at the full process of a one-member company.

## What the spec covers

- Agent pipeline, retry, timeout, and questions that do not block the whole system.
- Tools: filesystem, GitHub, Jira, Slack send, Notion, `figma_read`.
- Preset names `dev`, `report`, `video`, `full`, `custom`.
- A dashboard that shows nodes and logs.

## What the spec leaves open

| Gap | What happens if implementation follows the spec alone |
|---|---|
| No `company.ops` | Each trade invents quotes and invoices, or skips them |
| No `hand.*` catalog | A new agent is a prompt plus text tools |
| `figma_read` and no `figma_write` | A design company cannot edit the file |
| No `hand.pointer` | Canvas and no-API apps are skipped, or clicked with no log |
| Preset `video` is a script and does not render | A video company produces no file |
| No `ledger`, `spreadsheet`, or `doc_parse` | Accounting and money reconciliation become an essay |
| Business rules are sentences for the reviewer | "Must have tests", "contrast passes", "debits equal credits" are never machine-checked |
| No artifact schema between agents | Every trade has to guess what the planner left behind |
| The dashboard can drag nodes, and cannot show a Figma diff, a pointer log, a video preview, or a money break | The solo operator cannot see their own trade's work |
| Plan 1 maps preset `video` onto planner and coder | The preset name ships before the preset's hand |

## Add these to the kernel once, for every trade

These do not belong to design or accounting alone. Built into the kernel, the next trade does not rewrite them.

1. **Job.** A `job_id` wraps many runs. Shared artifacts are in `01-company-model.md`.
2. **Hands declared on each step.** The engine rejects a step when the agent lacks the hand. Fallback runs only after `unsupported_op`.
3. **`external_write` flag.** Push, send, write into a client file, export final, close a period: wait for the person.
4. **Run budget.** Turns, tokens, minutes, pointer actions, renders. When spent, status is `budget_stopped`.
5. **Event-driven PM.** Runs when there is work. Does not loop the model.
6. **Machine-check output** is a required input to the trade reviewer. Missing output means `unchecked`.
7. **Hidden preset** until that trade's first slice actually runs. A name on the CLI is a promise.

## Leave these out of plan 1

Plan 1 builds the CLI, MCP, six software agents, and the question queue. Keep it as a local `company.software` slice plus filesystem and questions.

Still outside that plan:

- Pointer operator
- Figma write plugin
- Video renderer
- Ledger
- Posting and marketplace robots

Putting those into plan 1 delays the kernel and still skips the job contract. This research file is an ordered queue, not the scope of the current plan.

## Order after plan 1

1. Job contract and shared artifacts (`company.ops` as folders and JSON, with no invoice portal yet).
2. A project-wide lint and CI hand is still open. Delivered `*.test.mjs` files now run under `node --test` before a non-browser reviewer, and a secret scan rejects key-shaped text in delivered files. The browser check launches the app, grades the planner's acceptance file (the tester cannot deliver that file), adds boundary samples, and writes `reports/ui`. It does not replace a repo-wide `test_run`.
3. `figma_write` on a draft page, one login-form task, with a diff. That is the first design slice in `companies/design.md`.
4. `hand.pointer` as a one-action fallback, with a log and a take-the-mouse control.
5. Video timeline and preview, and only then show preset `video`.
6. Reconcile one CSV with one folder of PDFs, before any tax return.

Steps 3 and 4 are the gap already called out: software has a workable direction in the spec, and design needs an agent that edits the file, edits video, and can hold the mouse on a canvas.
