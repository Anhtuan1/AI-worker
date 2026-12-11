# One-member company model

AI-Worker serves one person who owns one legal entity and uses agents for almost the whole process. That person still signs, files tax, and answers to the client. Agents prepare, produce, check, and present. They do not replace the signature.

A software company, a design company, and an accounting company differ in production. They share the client lifecycle and the books.

## Shared lifecycle

Every trade passes nine stages. Presets in the current spec cover stage 4 of software, and stage 4 of writing a video script.

| # | Stage | Agent work | Human gate |
|---|---|---|---|
| 1 | Intake | Record the brief, client source, deadline, and the budget already stated | Accept or decline the job |
| 2 | Clarify | Put questions on the Question Queue and record assumptions | Answer `high` questions |
| 3 | Quote and agreement | Draft scope, price, revision count, and delivery terms | Send to the client and close |
| 4 | Produce | Run the trade pipeline with the right `hand.*` | Approve direction when the trade requires it |
| 5 | Check | Run machine checks, then the reviewer reads the machine result | Approve the delivery candidate |
| 6 | Deliver | Pack artifacts and write the delivery record | Press send |
| 7 | Collect | Draft the invoice from the quote and the delivery record | Issue the invoice and record payment |
| 8 | Revise after delivery | Open a revision inside the agreed window. Extra work stays out | Accept out-of-scope revision |
| 9 | Archive | Store brief, delivery, invoice, and decisions | Keep the retention period |

`company.ops` owns stages 1, 2, 3, 6, 7, 8, and 9. A trade preset owns stage 4 and the trade-specific checks in stage 5. Trades attach to ops through `job_id`. One job has one brief, one quote, many production runs, one delivery record, and one invoice.

## One company, several trades

One person often writes software and also designs the interface, or consults and also ships a report. The config is a composition, not one giant preset.

```text
company = company.ops + company.design + company.video
```

Each run declares `trade`. Agents of one trade do not receive tools of another. The coder has no `hand.ledger`. The video editor has no `github_push`.

## Shared job artifacts

Stored under `output/jobs/<job-id>/`.

| File | Writer | Contents |
|---|---|---|
| `brief.json` | ops | Client, work, deadline, constraints, answers already given |
| `quote.json` | ops | Line items, quantity, unit price, revision count, stop condition |
| `decisions.jsonl` | any agent | One line each: time, agent, question, answer or assumption |
| `delivery.json` | ops | Delivered files, paths, checksums |
| `invoice-draft.json` | ops | Money lines taken from `quote.json` and `delivery.json`, computed by a math tool |
| `revision.json` | ops | Revision round, what is in scope, what needs a new quote |

Trade schemas (code plan, Figma file, video timeline, journal) live in `output/jobs/<job-id>/runs/<run-id>/` and are linked from `delivery.json`. The next agent reads the artifact. It does not read the previous agent's transcript.

## A question blocks one branch

The Question Queue in the spec stays. One rule is added: a question blocks only the branch that needs the answer. If the client has not picked a design direction, the Figma branch waits. The quote branch and an already-approved footage cut keep moving.

The three priorities stay:

| Level | Behavior |
|---|---|
| `low` | Write the assumption into `decisions.jsonl` and continue |
| `medium` | Wait for the configured time, then write the assumption |
| `high` | That branch waits until the person answers. The agent does not invent the answer |

Money, anything published outside the machine, and deletes are `high` even if the agent labels them `low`.

## A solo operator still has a clock

The trade PM watches the deadline in `brief.json`. The PM does not loop model calls when nothing new has happened. The PM wakes when an agent finishes, a machine check fails, a question is overdue, a client webhook arrives, or a calendar mark is reached.

A run budget covers model turns, tokens, minutes, and expensive hand calls (video render, pointer actions). When the budget is spent, the run stops as `budget_stopped` and asks the person.

## Legal papers and tax

Ops stores papers the user supplied (business registration, tax id, invoice template, payout account). The agent does not give legal advice and does not file a return. It reminds the user of dates the user already entered, drafts papers from reconciled figures, and stops before a submission to an authority or an invoice portal.

Every figure on an invoice traces to a line in `quote.json` or to an imported statement. A missing source becomes a question, a blank line, and `missing_source`. The form is not filled with a guessed number.
