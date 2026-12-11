# Company types

Each row is a way of producing work. The "deciding hand" column is the hand that, if missing, leaves the preset as a chatbot with the trade's name.

| Id | Company | Deliverable | Deciding hands | In the current spec | Doc |
|---|---|---|---|---|---|
| `company.software` | Software | Code, tests, PR | `repo` | Preset `dev` covers production | `companies/software.md` |
| `company.design` | Design | Figma file, assets, prototype | `figma_write`, `pointer`, `image` | `figma_read` only | `companies/design.md` |
| `company.video` | Video edit | Timeline and export | `media_timeline` | Preset `video` writes a script only | `companies/video.md` |
| `company.accounting` | Accounting service | Books, reconciliation, workpapers | `ledger`, `spreadsheet`, `doc_parse` | Absent | `companies/accounting.md` |
| `company.content` | Content, marketing | Posts, calendar, images, short clips | `text`, `image`, `channel`, `media_timeline` | Preset `report` is close to the writing step | `companies/content.md` |
| `company.commerce` | Commerce | Listings, orders, stock, buyer replies | `browser`, `ledger`, `spreadsheet` | Absent | `companies/commerce.md` |
| `company.finance` | Finance & planning | Assumptions, cash-flow model, decision memo | `spreadsheet`, `doc_parse` | Absent | `companies/finance.md` |
| `company.consulting` | Consulting | Proposal, slides, report | `text`, `slides`, `doc_parse` | Preset `report` is a part of this | `companies/consulting.md` |

Built-in trade packs for these companies live in `trades/` (see `docs/trades.md`).

## Trades without their own file yet

These trades share the lifecycle in `01-company-model.md`. When one enters the product, copy `companies/_template.md` and fill `05-new-trade-checklist.md`. The hands are listed here so they are not forgotten.

| Trade | Deliverable | Hands to remember |
|---|---|---|
| Courses and training | Curriculum, slides, exercises, lesson video | `text`, `slides`, `media_timeline` |
| Photography | Selected set, retouch, print and web export | `image`, and `pointer` when the retouch app has no API |
| Interior and architecture | Plans, views, material board | `image`, `pointer`, a CAD file when a parser exists. A render is not a construction drawing |
| Brokerage | Listing copy, viewing schedule, property file | `text`, `doc_parse`, `channel`. The person confirms every price |
| Translation | Translation, term memory, term QA | `text`. A glossary is a required artifact. Figures and proper names stay untranslated until they are in the glossary |

## How to compose

A one-person studio that takes both brand and a commercial:

```text
company.ops + company.design + company.video
```

A person who writes software and issues their own invoices:

```text
company.ops + company.software
```

`company.accounting` is a service for the accounting firm's clients. It is separate from `company.ops` issuing invoices for the company that runs AI-Worker. Ops keeps this company's own papers. Accounting keeps each client's books in a separate store.

## What stays separate

- Coder does not edit Figma by writing a one-off plugin per job.
- Reporter does not build a balance sheet. Reporter writes the words. The ledger holds the figures.
- The current `video` preset does not complete an edit job. That preset ends at a script.
- One "general" agent does not hold every hand. A failure in one hand would touch another hand's data.
