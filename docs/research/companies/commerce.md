# Commerce company

Id: `company.commerce`

One person sells on a marketplace or on their own site: publish products, track stock, answer buyers, and reconcile marketplace payouts. Descriptions use `hand.text`. A marketplace with no API uses `hand.browser`. Money uses `hand.ledger`, because a marketplace payout rarely matches each order by eye.

## Production loop

1. Receive the catalog: SKU, price, stock, images, and the return policy.
2. Draft listings from the catalog. Price comes from the catalog. The model does not invent a price.
3. The person approves a listing before it appears on the marketplace.
4. During the day: new orders, buyer questions, stock after the order.
5. Reply from an approved template. A question outside the template goes to the Question Queue.
6. On a schedule: import the marketplace statement and reconcile orders against payouts and fees. Breaks go into `exceptions.json`.

## Agents

| Agent | Work | Hands |
|---|---|---|
| `catalog` | Hold SKUs and source prices | `spreadsheet` |
| `listing` | Draft title, description, and images at the right size | `text`, `image` |
| `store-operator` | Publish and edit listings when there is no API | `browser` |
| `support` | Reply inside an approved template | `text`, `channel` |
| `payout` | Reconcile marketplace cash | `ledger`, `spreadsheet` |

## Machine checks

- The price on a listing draft equals the catalog price.
- Stock is never negative.
- Every SKU on an order exists in the catalog.
- Reconciliation totals: goods minus fees minus refunds equal the statement file.

## Human gates

- Publish a new listing and change a price.
- Refund, cancel an order, or change an address.
- Any reply that touches counterfeit claims, a formal complaint, or a regulator.
- Withdraw cash and add marketplace ad spend.

## Artifacts

```text
catalog.json
listings/<sku>.md
orders.jsonl
payouts/<period>/reconciliation.json
```

This store is separate from a `company.accounting` client file. If the shop owner also keeps their own books, the accounting job reads the reconciliation file as a source document and does not edit the catalog.

## First slice

A catalog CSV and one marketplace statement. The tool reconciles into orders that match, orders missing money, and money with no order. No posting robot yet. `hand.browser` arrives only after the marketplace allowlist and the price-change confirmation gate exist.

## Gap against the spec

There is no catalog, no order, and no reconciliation. Browser and ledger are both absent from the kernel.
