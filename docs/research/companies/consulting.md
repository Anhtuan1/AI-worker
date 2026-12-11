# Consulting company

Id: `company.consulting`

One person sells judgment and documents: a proposal, notes from a working session, a report, and a slide deck. This is closer to preset `report` than the other trades. It still has a price, a working session, slides, and a rule that every figure in the report has a source.

## Production loop

1. Brief: the question the client wants answered, what is out of scope, and the presentation date.
2. Propose scope and price through `company.ops`.
3. Collect the client's documents. `hand.doc_parse` builds an index and excerpts with page numbers.
4. Outline the report. The person approves the outline before the full draft.
5. Write. Each claim has a source in the parsed documents, or it is marked as an assumption.
6. Build slides from the approved outline with `hand.slides`.
7. QA: slides match the outline, no figure lacks a source, and no recommendation sits outside the scope.

## Agents

| Agent | Work | Hands |
|---|---|---|
| `principal` | Scope, outline, and which conclusions may be said | `text` |
| `researcher` | Source index and excerpts | `doc_parse`, `text` |
| `author` | The report | `text` |
| `slide-maker` | The deck from the outline | `slides` |
| `qa` | Check sources and scope | `text`, `doc_parse` |

## Machine checks

- Every figure in the report has a `source_id`.
- Items in the brief's out-of-scope section are not written up as recommendations.
- Slide count equals the approved outline items, plus a cover and a closing page.

## Human gates

- Send the proposal and the quote.
- Approve the outline.
- Send the report to the client.
- Any sentence that could be read as legal, tax, or investment advice. The agent drafts research from documents the client supplied. The person owns what goes out.

## Artifacts

```text
runs/<run-id>/
  outline.md
  sources.jsonl
  report.md
  deck/
  qa.json
```

## First slice

One folder of PDFs, one outline the person has edited, and one report with source notes. Slides wait until `hand.slides` can create a page and export PDF.

## Gap against the spec

Preset `report` names PM, PO, Analyst, and Reporter. It does not require a source file, it does not forbid a number with no source, it does not attach a proposal to `company.ops`, and it has no slides. Analyst is named in the preset and is not defined in the agent architecture.
