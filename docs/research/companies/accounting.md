# Accounting company

Id: `company.accounting`

The owner receives a client's source documents and delivers classified, reconciled books, plus a list of what still does not match. Their client may be another one-member company. AI-Worker prepares and checks. The person who carries the professional duty is the one who locks the figures and files.

This is not the feature that issues this company's own invoices. Those invoices belong to `company.ops`. Each accounting client's file lives in its own store, separate from design jobs and software jobs.

## Rules for figures

- Every figure in the books has a `source_id` back to a PDF, a photo, a bank CSV, or a client file.
- A calculation tool adds, subtracts, and applies tax from a configured table. The model does not do that arithmetic in its reply.
- A missing document leaves the line as `missing_source` and raises a question. The table is not completed with an estimate.
- The same input produces the same books on a second run.
- The tax table version and the chart of accounts are in the client config, with an effective date. Changing the table is the person's act, dated. It is not something the model remembers.

The agent does not file a return, does not log into a tax portal to press submit, and does not alter source documents to make the numbers look tidy.

## Production loop

1. Open a period: client, start date, end date, chart of accounts, and the prior period already locked.
2. Drop source documents into the period folder. `hand.doc_parse` extracts date, number, counterparty, goods amount, tax, and total.
3. The person reviews lines the parser marked low confidence.
4. Classify to accounts. The model proposes. Client rules (for example "the phone carrier posts to account X") apply first.
5. A tool builds the journal. Debits must equal credits.
6. Import the bank statement. Reconcile: statement lines with no document, documents with no cash movement.
7. Draft reports: listings, receivables, and breaks. The reporter may write a narrative only from these tables.
8. The person approves. Export a file for the software the client already uses (Excel, or an import format that already has an adapter). Posting the official books and filing sit with the person, outside the tool.

## Agents

| Agent | Work | Hands |
|---|---|---|
| `engagement-lead` | Period, scope, questions for the client | `text`, `ticket` |
| `collector` | Check that the document types named in the brief are present | `doc_parse` |
| `bookkeeper` | Propose classifications and call the tool that writes journal lines | `ledger`, `spreadsheet`, `doc_parse` |
| `reconciler` | Run bank and receivable reconciliation | `ledger`, `spreadsheet` |
| `reporting` | Write the narrative from tables that already balance | `text` |

There is no agent whose job is to change figures until they match. A break is listed.

## Machine checks

| Check | Passes when |
|---|---|
| Balance | Debits equal credits on each voucher and for the period |
| Source | Every money line has a source that can be opened again |
| Duplicate | The same invoice number, counterparty, and amount is flagged |
| Period | The document date is inside the period, or marked as another period |
| Statement | The total matches the imported bank file, to the cent |
| Lock | A period in status `closed` accepts no further writes |

## Artifacts

```text
clients/<client-id>/periods/<period>/
  sources/
  extracted.jsonl
  journal.jsonl
  reconciliation.json
  exceptions.json
  statements/
```

`exceptions.json` is a product. It is not an error to hide. The client receives a list of documents they still need to supply.

## Human gates

- Every parser line marked low confidence.
- Close the period.
- Export a file that will be loaded into the client's bookkeeping software.
- Any action that sends something off the machine.

`hand.browser` is not used to log into a tax portal in v1 of this trade.

## Gap against the spec

The spec has no source documents, no books, no reconciliation, and no calculation tool. Preset `report` writes an article. Pointing Reporter at a folder of invoice PDFs produces an article whose numbers cannot be checked. `hand.ledger` comes before the writing agent.

## First slice

One period, one bank CSV, one folder of invoice PDFs. The parser extracts figures, the person corrects low-confidence lines, and the tool reconciles into matched and unmatched lists. No tax return. No external accounting product. The slice passes when two runs on the same folder produce the same `reconciliation.json`.
