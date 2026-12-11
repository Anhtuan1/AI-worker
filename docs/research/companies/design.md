# Design company

Id: `company.design`

One person takes identity, product UI, social posts, and sometimes motion. The client hands over a brief and a Figma file, or only the sentence "make it like this page". The deliverable is an editable design file, an asset set, and a prototype link. A screenshot is not the deliverable.

The spec has `figma_read`. This company needs an agent that can edit the file, and an agent that holds the mouse on the canvas when the edit command does not exist.

## Production loop

1. Read the brief and the assets already on hand (logo, fonts, old file, competitor site).
2. Ask what blocks the design direction: platform, real copy or placeholder copy, screen count, language.
3. Make 2–3 directions on a draft page. Leave the production page untouched.
4. The person or the client picks one direction. That question is `high`.
5. Build the UI with `hand.figma_write`: frames, components, text, auto-layout, state variants.
6. Where the connector has no command, `hand.pointer` works inside the draft file, then the tree is read back.
7. Machine QA: contrast, type size, token spacing, required states, no overflow.
8. Export assets and the prototype. Pack them into the job's `delivery.json`.
9. Revision rounds count against the number in `quote.json`.

Campaign video is not inside this pipeline. The job opens a separate `company.video` run on the same `job_id`, and that run receives the storyboard from the design run.

## Agents

| Agent | Work | Hands |
|---|---|---|
| `producer` | Deadline, revision rounds, what the client must answer | `text`, `ticket` |
| `creative-director` | Hold the brand, pick a direction, refuse breaks in the system | `text`, `figma_read` |
| `ui-builder` | Edit the Figma file on the draft page | `figma_read`, `figma_write` |
| `canvas-operator` | Mouse and keyboard when no structured command exists | `pointer`, `figma_read` |
| `asset-maker` | Icons, images, export @1x @2x, SVG | `image`, `figma_write` |
| `design-qa` | Run the machine checklist and read the diff | `figma_read`, `image` |

`canvas-operator` does not start itself. `ui-builder` calls it when a command returns `unsupported_op`.

## What ui-builder can do in v1

On one draft page:

- Create desktop and mobile frames from sizes in the brief.
- Place heading, body, and button with the file's text styles. A missing style is a question. The agent does not invent a style name.
- Build rows and columns with auto-layout, including padding and gap.
- Instance an existing component (button, input, card) instead of drawing a new rectangle.
- Produce the states named in the brief: default, hover, empty, error, loading. If the brief is silent, ask at `medium` and record the assumption.
- Replace text from the client's content table. New copy does not overwrite legal text, prices, or phone numbers.
- Export PNG and SVG into the run folder.

Outside v1: free illustration, multi-branch micro-prototypes, a new design system for a whole organization, and FigJam edits.

## Canvas and the mouse

The v1 surface is Figma in the browser, one tab, one draft file. The desktop app comes later.

A canvas step has a narrow goal, for example "select the Checkout frame and turn on vertical auto-layout, gap 16". There is no step called "make the page nicer".

After the action sequence:

1. Take `figma_snapshot` again.
2. If the node tree did not change toward the goal, the step is `failed`. An explanation does not stand in for the result.
3. The pointer log sits next to the diff for the person to read when the step is `low_trust`.

When the person presses "take the mouse", the operator stops on that beat. The agent does not click onward to finish the step.

## Machine checks before design-qa

| Check | Passes when |
|---|---|
| Right page | Every edit is on this run's draft page |
| Locked nodes | Node ids the client marked `locked` are unchanged |
| Readable type | Type size and contrast meet the thresholds in the rule |
| No overflow | Text and children stay inside the frame, unless the brief allows overflow |
| States | Each screen in the brief has the variants that were listed |
| Assets | Exported files open and have the required size |

Design-qa receives this table. Taste comments are written separately. They do not replace a failed row.

## Artifacts

```text
runs/<run-id>/
  direction.md
  figma.json            # file key, draft page, root node
  snapshot-before.json
  snapshot-after.json
  pointer-log.jsonl     # only when fallback ran
  qa.json
  export/
```

`figma.json` points at the client's file. The working copy is a draft page or a branch, named in that file.

## Human gates

- Choose the design direction.
- Apply the draft page onto the page the client is using.
- Show a real face, the client's logo, or live figures.
- Send the prototype link to the client.

## Gap against the spec

The spec has a "Figma design changed" webhook and a read tool. It has no write commands, no draft page, no pointer operator, no machine QA checklist, and none of the agents in the table above. Plan 1 gives the planner `figma_read` so it can plan software. That does not deliver a design file.

## First slice for this trade

One command: a file key and the sentence "add an error state to the login form on the draft page". `ui-builder` edits with structured commands, QA runs, and the person reads the diff. Video and the mouse wait. The mouse is the next slice, on the same file, with one operation the connector is known not to support, so the fallback can prove it logs and it stops.
