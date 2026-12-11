# Capability hands

An agent is more than a prompt plus a list of text tools. Each trade needs a kind of hand. A hand is a group of tools with the same input and output shape, the same check, and the same risk.

The spec already has a text hand, a file read/write hand, a ticket hand, a GitHub hand, and `figma_read`. Design and accounting need the hands below. When a structured hand has no command for an action, the agent may fall through to `hand.pointer`, and that fall-through shows on the dashboard.

## Catalog

| Id | Can do | Pass condition | Human gate |
|---|---|---|---|
| `hand.text` | Write, summarize, plan, comment | Artifact schema, checklist | Send prose to the client |
| `hand.repo` | Read and write code in the workspace, branch, PR | Tests, lint, diff | Push, merge, deploy |
| `hand.ticket` | Read and create tracker work | The work id exists | Close a client's ticket |
| `hand.figma_read` | Read file, frame, component, comment | Node id matches | None |
| `hand.figma_write` | Create and edit frames, text, auto-layout, components, variants, styles | Node-tree diff before and after | Write into the client's live file |
| `hand.pointer` | See the screen, move, click, drag, scroll, type, and use shortcuts in one window | Before/after images and a coordinate log | Any click outside the locked region |
| `hand.media_timeline` | Edit an edit project: cut, join, caption, music, graphics, export | Duration, transcript, sample frames | Export final and overwrite source footage |
| `hand.image` | Generate, cut out a background, resize, export an asset set | Size, format, palette | Use a real person's face from the client |
| `hand.spreadsheet` | Read and write sheets, formulas, column reconciliation | The formula reruns to the same number | Overwrite the client's number file |
| `hand.ledger` | Source documents, journal lines, reconciliation, invoice draft | Debits equal credits, every figure has a source | Issue an invoice, post the official books |
| `hand.doc_parse` | Pull text and tables from PDFs and photos of documents | Required fields present, confidence score | None |
| `hand.browser` | Operate a logged-in web app in a separate profile | URL matches the allowlist | Pay, publish, delete |
| `hand.channel` | Draft and send Slack, email, and posts | Recipient is on the job list | Press send |
| `hand.slides` | Edit a deck page by page | Page count matches the outline | Send the deck |

## How to choose a hand

1. Work that has a project file or an API uses a structured hand. Figma write, timeline JSON, ledger, git.
2. Work the tool cannot command uses `hand.pointer` or `hand.browser`, marked `low_trust`.
3. A `low_trust` step does not pass the reviewer on its own. The person reviews the action log or the diff.
4. An agent declares only the hands of its own trade. Adding a hand is a deliberate config change. The model does not grant itself a hand mid-run.
5. A hand that writes to an external system carries `external_write`. That flag waits for confirmation by default.

## `hand.figma_write`

The Figma REST API is mainly for reading. Edits to the design tree go through the Plugin API running inside the file, or through an MCP connector that has write commands. `figma_read` is not enough for a design company.

Minimum commands:

| Command | Work |
|---|---|
| `figma_snapshot` | Save the node tree and frame images before an edit |
| `figma_create_frame` | Create a frame at a size and position |
| `figma_set_text` | Change the characters of one text node |
| `figma_set_auto_layout` | Direction, padding, gap |
| `figma_instance` | Place an existing component |
| `figma_set_style` | Fill, stroke, and text style from that file's design system |
| `figma_export` | Export PNG, SVG, or PDF at the preset |
| `figma_diff` | Compare the current node tree with the snapshot |

If the needed command is missing from the connector, the agent calls `hand.pointer` on the Figma window and records the reason `no_structured_op`.

The agent does not draw freely on the production file. Order: duplicate the page or branch the file, edit the draft, run QA, get human approval, then apply to the main page.

## `hand.pointer`

This hand is for a canvas and for software with no API: Figma when a command is missing, a web editor, a tool the client sent for one job, a drag-and-drop builder.

Loop:

1. Bind exactly one window or one tab. Coordinates outside that region are rejected.
2. Capture the screen.
3. Choose one action: move, click, double-click, drag from one point to another, scroll, type, or a shortcut.
4. Capture again. Compare with the step's stop condition.
5. Append one log line: time, action, coordinates, image before, image after.

Limits for v1 of this hand:

- One surface per step. Prefer the browser. Desktop apps come later, because operating-system accessibility rights are wider.
- A maximum number of actions per step, set in a rule. At the maximum, stop and ask.
- A control for the person to take the mouse. When they take it, the agent stops on that beat.
- Forbidden regions: the address bar typing an unknown URL, payment dialogs, delete-account controls, and operating-system dialogs outside the app.
- Each session has a recording to replay on the dashboard, next to the agent log.

The pointer does not replace the reviewer. After a click sequence, if the product has a file (Figma, timeline), the agent reads that file again with the structured hand. The screenshot proves the clicks. It is not the deliverable.

## `hand.media_timeline`

The agent edits an edit project. It does not invent an mp4 from a prompt. The project file is the source of truth. A renderer exports the preview and the delivery.

Minimum project, JSON:

```json
{
  "fps": 30,
  "size": { "w": 1920, "h": 1080 },
  "tracks": [
    {
      "id": "v1",
      "clips": [
        { "src": "footage/a.mp4", "in": 1.2, "out": 4.0, "at": 0 }
      ]
    },
    {
      "id": "captions",
      "cues": [
        { "at": 0.2, "dur": 2.0, "text": "Caption line" }
      ]
    }
  ]
}
```

Minimum commands: place a clip, set `in`/`out`, order clips, insert captions from a transcript, bed music and duck it under speech, place a logo, export a thumbnail, render preview, render final. The renderer may be FFmpeg or a Remotion-style engine, as long as both read the same project file.

Writing over source files in `footage/` is forbidden. Every export lives in `runs/<run-id>/renders/`.

The reviewer receives the duration measured by a tool, the transcript of the export, and a frame grid (start, middle, and end of each clip). A lone mp4 plus a general comment is not a review.

## `hand.ledger` and `hand.spreadsheet`

Every figure passes through a calculation tool. The model may classify a document ("this is a tools expense") after extraction already produced the number. The model does not add tax, round on its own, or fill a missing amount.

Invariants:

- Every money line has a `source_id` pointing at a `hand.doc_parse` file or at `quote.json`.
- Total debits equal total credits on each voucher.
- Rerunning the tool on the same input yields the same output.
- A bank reconciliation that does not match has status `unbalanced`.

`hand.spreadsheet` is for a client who lives in Excel. `hand.ledger` is for when the product is the books. An accounting company needs both.

## `hand.browser`

The pointer's surface is a window. This hand's surface is a web page with a URL. Use it for a marketplace, a posting tool, or a client portal that has no API. The browser profile is separate from the user's personal browser. The domain allowlist lives in the job config. Downloads land in the job folder, not in `~/Downloads`.

## How a step declares hands

In a pipeline rule, a step looks like this:

```json
{
  "id": "build-ui",
  "agent": "ui-builder",
  "hands": ["figma_write"],
  "fallbackHands": ["pointer"],
  "externalWrite": true
}
```

The engine rejects the step if the agent lacks that hand. The fallback runs only after a structured command returns `unsupported_op`.
