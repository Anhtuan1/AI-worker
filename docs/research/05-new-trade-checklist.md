# Checklist for adding a trade

Copy `companies/_template.md` to a new file. Fill every item below. A missing item means the preset stays off the CLI.

## Product

- [ ] One sentence on what the client hands over and what they get back.
- [ ] One sentence on what looks like a deliverable and is not (a screenshot, an essay that contains numbers, a script with no picture).
- [ ] The `company.*` id is not already in `03-company-types.md`.

## Place in the company

- [ ] Which stages `company.ops` keeps.
- [ ] Which `job_id` this run receives, and where it writes artifacts.
- [ ] Which work must be a different run (design separate from video, ops separate from a client accounting engagement).

## Hands

- [ ] Every agent lists its hands. Each hand exists in `02-capability-hands.md`.
- [ ] The trade's deciding hand has concrete commands, not only a name.
- [ ] The doc says when fall-through to `hand.pointer` is allowed.
- [ ] Every `external_write` hand has a human gate.
- [ ] Agents of this trade do not hold another trade's hands.

## Machine checks

- [ ] At least one check reruns to the same result. A model's taste score does not qualify.
- [ ] The reviewer receives the machine result file. No file means `unchecked`.
- [ ] A missing source becomes a question or `missing_source`. It is not invented to complete a form.

## Person

- [ ] List the steps that touch money, client data, sending outward, deletes, or overwriting the canonical file.
- [ ] Which questions are `high`, and which branches may continue while they wait.

## First slice

- [ ] One example input and one example output.
- [ ] How a second run shows the result is still right.
- [ ] The preset is hidden from `ai-worker start` until this slice works.

## Paperwork when the file is done

- [ ] Add one row to the table in `03-company-types.md`.
- [ ] If there is a new hand, add a row to `02-capability-hands.md` with its check and its risk.
- [ ] If that hand changes the kernel, record it in `04-gaps-vs-spec.md`.
