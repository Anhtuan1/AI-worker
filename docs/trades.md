# Trades: pick what your company does, get the matching team

AI-Worker starts by asking which trade you work in. Each trade is a **trade pack**: a team of agents with their own instructions, the capability hands they use, the files they must deliver, deterministic checks, and the steps that wait for you.

```bash
ai-worker init          # choose trade(s) and the AI, writes .ai-worker/
ai-worker trades        # list packs
ai-worker trades show design
ai-worker start --task "Landing page for a coffee subscription"            # default trade from init
ai-worker start --trade accounting --task "Draft entries for these receipts"
```

## Built-in packs

| Trade | Status | Team | Deliverable | Machine checks |
|---|---|---|---|---|
| `software` — Phát triển phần mềm | ready | PM → Planner → Coder → Reviewer | Source + tests; push/PR after approval | files-present |
| `design` — Thiết kế | ready | Design lead → Brand system → UI builder → Design reviewer | DESIGN.md, tokens.css, HTML prototype | html-present, files-present |
| `video` — Sản xuất video | preview | Producer → Scriptwriter → Editor → Video reviewer | script.md, shotlist.md, timeline.json | json-valid, timeline-schema (measures duration) |
| `content` — Nội dung & marketing | ready | Strategist → Writer → Editor | calendar.csv + one file per post | csv-valid, files-present |
| `accounting` — Kế toán | preview | Intake → Bookkeeper → Reviewer | journal.csv with source_id per line | csv-valid, balanced-journal (exact cents) |
| `finance` — Tài chính & kế hoạch | preview | Analyst → Modeler → Risk reviewer → CFO memo | assumptions.csv, cashflow.csv, memo.md | csv-valid, files-present |
| `consulting` — Tư vấn & báo cáo | ready | Engagement lead → Analyst → Writer → Partner review | report.md | files-present |

**preview** means the pack produces real drafts but the trade's deciding hand is not built yet (video has no renderer, accounting no ledger, finance no formula engine). `ai-worker trades show <id>` lists what is missing. This follows `docs/research/04-gaps-vs-spec.md`: a trade name must not promise a hand it lacks.

## What a run produces

```
output/<time>-<trade>-<run>/
  SUMMARY.md          verdict, deliverables, check results, what needs a person
  checks.json         deterministic check results
  deliverables/       files the agents delivered (```file:<path> blocks)
  steps/01-<agent>.md every agent's full answer, including revisions
```

Agents deliver files as fenced blocks with the info string `file:<relative path>`. Paths that leave the folder (`../`, absolute) are dropped.

Reviewer agents (`receivesChecks`) get the machine-check report in their input. If a reviewer answers `VERDICT: REJECT`, the nearest producer before it revises with the review as feedback, then the reviewer runs again (one round by default).

## Models

`init` picks a model per tier from what `.env` can reach: AI proxy → Anthropic → OpenAI → Gemini → local Ollama.

| Tier | Used by | Example |
|---|---|---|
| `reasoning` | planning and production agents | claude-sonnet-4-6 |
| `fast` | reviewers, intake | claude-haiku-4-5 |

Change one agent: edit `.ai-worker/agents/<id>.json` (`model`, `tools`). `init` never overwrites a file you edited.

## Write your own pack

Put it in `<project>/.ai-worker/trades/<id>/`. A pack with the same id as a built-in one replaces it for that project.

```
trades/<id>/
  trade.json          manifest (below)
  agents/<agent>.md   instructions for each agent, appended to its system prompt
```

```json
{
  "specVersion": "1.0",
  "id": "translation",
  "company": "company.translation",
  "name": "Translation", "name_vi": "Biên dịch",
  "description": "…", "description_vi": "…",
  "status": "preview",
  "deliverable": "translated.md and glossary.csv",
  "missingHands": ["doc_parse"],
  "agents": [
    { "id": "terminologist", "name": "Terminologist", "emoji": "📚", "role": "Builds the glossary first.",
      "tier": "reasoning", "tools": ["fs_write"], "hands": ["text", "spreadsheet"], "color": "#22d3ee" },
    { "id": "translator", "name": "Translator", "emoji": "🌐", "role": "Translates with the glossary.",
      "tier": "reasoning", "tools": ["fs_write"], "hands": ["text"], "color": "#38bdf8" },
    { "id": "proofreader", "name": "Proofreader", "emoji": "🔍", "role": "Checks terms and numbers.",
      "tier": "fast", "tools": ["fs_read"], "hands": ["text"], "color": "#ff6600", "receivesChecks": true }
  ],
  "pipeline": ["terminologist", "translator", "proofreader"],
  "checks": [{ "id": "csv-valid", "files": "glossary.csv" }],
  "humanGates": ["Send the translation to the client"],
  "businessRules": [{ "id": "numbers", "description": "Figures and proper names are never translated" }],
  "starterTasks": ["Translate this contract into English"]
}
```

Check it: `ai-worker trades validate .ai-worker/trades/translation`. Hands must come from `docs/research/02-capability-hands.md`; a `preview` pack must list `missingHands`. Before adding a trade to the product, fill `docs/research/05-new-trade-checklist.md`.

Available checks: `files-present`, `json-valid`, `csv-valid`, `balanced-journal`, `timeline-schema`, `html-present`.
