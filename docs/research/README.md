# Operating research — one-member company

This set supplements the platform spec at `docs/superpowers/specs/2026-12-11-ai-worker-design.md`.

The spec describes the kernel: CLI, MCP, pipeline, question queue, dashboard. That kernel is written from a software company (plan, code, review, Jira, GitHub). A one-member company runs the whole business, and each trade produces work with a different kind of hand. Design needs an agent that edits Figma, edits a video timeline, and drives the mouse on a canvas when no API exists. Accounting needs books that balance to the cent. None of that appears if a builder reads only the spec.

## Who must read this

Before adding a preset, an agent, an MCP tool, or an implementation plan, read in order:

1. `01-company-model.md` — the shared lifecycle of every one-person company.
2. `02-capability-hands.md` — the hands. A preset is valid only when it declares the hands it needs.
3. `03-company-types.md` — the trade map.
4. The trade file under `companies/`.
5. `04-gaps-vs-spec.md` — what the spec and plan 1 still lack.
6. `05-new-trade-checklist.md` — required list when adding a trade.
7. `06-reference-open-design.md` — what the trade packs borrow from Open Design and agent frameworks.

## Rules for the building agent

- Do not add a trade by renaming Coder. If the deliverable is not source code, that trade needs its own hand.
- A structured hand (API, plugin, project file) comes first. The pointer hand is the escape hatch when the tool has no command for the edit. It must record the session, bind one window, and let the person stop it.
- Money, tax, public posts, messages to a client, and deletes always have a human gate.
- The LLM does not total money, total tax, or measure video duration. A deterministic tool does that.
- A trade preset attaches to the shared `company.ops` preset. Quotes, invoices, receivables, and the archive are not reimplemented inside each trade.

## Stable ids

Use these ids in config and plans. Do not invent a second name for the same thing.

| Id | Meaning |
|---|---|
| `company.ops` | Shared operations: intake, quote, delivery, collection, archive |
| `company.software` | Software production |
| `company.design` | Interface, image, and motion design |
| `company.video` | Edit and export video |
| `company.accounting` | Bookkeeping service for clients |
| `company.content` | Content and marketing |
| `company.commerce` | Selling goods |
| `company.finance` | Budgets, forecasts and decision memos |
| `company.consulting` | Advice and reports |
| `hand.*` | See `02-capability-hands.md` |
