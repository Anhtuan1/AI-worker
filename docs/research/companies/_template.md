# [Trade name]

Id: `company.[id]`

One paragraph: what this person receives from the client and what they hand back. State what is not a deliverable.

## Production loop

Steps that belong to production only. Quote, collection, and archive stay with `company.ops`. Mark which step needs a `high` question.

## Agents

| Agent | Work | Hands |
|---|---|---|
| | | |

Every hand must exist in `02-capability-hands.md`. A new hand is added to the catalog first, then to this table.

## Machine checks

| Check | Passes when |
|---|---|
| | |

At least one check is not a model's written opinion.

## Artifacts

```text
runs/<run-id>/
```

List each file, who writes it, and which later agent may read it.

## Human gates

Steps that touch money, client data, sending outward, deletes, or overwriting the canonical copy.

## Gap against the spec

Tools and agents the spec does not have. Which current preset is easy to misuse for this trade.

## First slice

One concrete input, one concrete output, and how a second run shows it is still right. Cut everything that is not needed to prove the trade's deciding hand.
