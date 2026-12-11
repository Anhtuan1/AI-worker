# Reference: Open Design and agent frameworks

Read 2026-12-11. What AI-Worker took for its trade selection, and what it left.

## Open Design (nexu-io/open-design, Apache-2.0)

A local-first design platform that drives coding-agent CLIs (Claude Code, Codex, …) to make prototypes, decks, images and video.

| Open Design | What it is | AI-Worker equivalent |
|---|---|---|
| Plugin `open-design.json` (`specVersion`, `od.kind`, `od.capabilities[]`, `od.inputs[]`) | Versioned manifest for a runnable workflow | Trade pack `trade.json` (`specVersion`, `hands`, `checks`, `humanGates`) |
| Skill `skills/<name>/SKILL.md` | Agent behaviour as an editable Markdown file | `trades/<id>/agents/<agent>.md` |
| Design system `design-systems/<brand>/DESIGN.md` (+ `tokens.css`) | Brand as a file every artifact follows | Design pack's `brand` agent delivers `DESIGN.md` + `tokens.css`; `ui-builder` must use only the tokens |
| Template `scenario` (design, marketing, finance, hr, …) | Groups templates by line of work | Trade id (`software`, `design`, `accounting`, …) mapped to `company.*` |
| Agent CLI detection + BYOK proxy (`/api/proxy/{anthropic,openai,…}`) | Model choice separate from task choice | `chooseModels()` detects proxy/keys; `init` picks trade first, AI second |
| `od plugin install / validate / scaffold` | Pack lifecycle | `ai-worker trades`, `trades show`, `trades validate`; project packs in `.ai-worker/trades/` override built-ins |
| Capabilities granted minimally on install | Least privilege | Agents declare `hands`; external writes wait in the approval queue |

Not taken (yet): a plugin registry and `install` from a URL, preview images per pack, a design-system catalogue. Open Design's first screen is a free-text brief, not a trade picker. AI-Worker asks the trade first because a one-person company runs one or two trades every day, and the trade decides the hands and the checks.

## Agent frameworks

- **MetaGPT**: fixed roles following an SOP (product manager, architect, engineer). This is close to the `software` pack. AI-Worker keeps roles in data (`trade.json`) rather than classes, so a new trade does not need code.
- **CrewAI**: role + goal + backstory per agent, defined by the developer. The trade pack is a pre-filled crew per trade, editable per project.

## Rules carried over from our own research

- A trade without its deciding hand ships as `preview` and says what is missing (`04-gaps-vs-spec.md`).
- A reviewer reads a deterministic check report; the model never totals money or measures video length (`README.md`, `02-capability-hands.md`).
- External writes always wait for a person (approval queue).
