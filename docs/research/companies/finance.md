# company.finance — Finance & planning

## What the client hands over and gets back

They hand over their own figures: revenue by client, costs, quotes, loan terms, bank balance. They get back an assumptions table, a monthly cash-flow model, and a one-page decision memo with scenarios and risks.

Looks like a deliverable and is not: a memo with numbers in prose that no table produced; a forecast whose inputs were invented.

## Place in the company

- `company.ops` keeps quotes, invoices and collections for this company. `company.finance` plans with those figures. It does not issue anything.
- `company.accounting` keeps books for clients. Finance looks forward (budget, forecast, decision); accounting records what happened.

## Hands

| Agent | Hands | Notes |
|---|---|---|
| Analyst | `text`, `spreadsheet` | Asks (`high`) for any figure that decides the answer |
| Modeler | `spreadsheet` | Every figure from `assumptions.csv`; closing = opening + inflow − outflow |
| Risk reviewer | `text` | Reads the check report; recomputes sample rows |
| CFO memo | `text` | Options and trade-offs; the owner decides |

Deciding hand: `spreadsheet` with a formula engine that recomputes the model. Missing → pack status `preview`.

## Machine checks

`csv-valid` on every CSV. Next: a `cashflow-continuity` check (each opening equals the previous closing, net = inflow − outflow) computed by tool, not by the model.

## Person

Any payment, transfer or investment, and sharing figures outside the company, wait for the owner. Missing figures are `high` questions; the run continues on other branches with labelled assumptions.

## First slice

Input: three clients with monthly retainers, rent, two salaries, opening balance. Output: `cashflow.csv` for 12 months where a rerun of the continuity check passes, and `memo.md` naming the month cash goes below one month of costs.
