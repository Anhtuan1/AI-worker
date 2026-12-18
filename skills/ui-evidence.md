---
name: UI evidence
description: Use when the task has a screen, page, or browser scenario to check. Don't use when the task has no interface.
tags: ui, testing
---

The browser runner is the evidence. Read its output before you approve.

- Run `node {pack}/tools/browser-run.mjs find`, then run one scenario whose name matches the task.
- A pass is `RESULT: PASS` with `selfGraded: no` and an acceptance file the planner wrote. A missing acceptance file is not a pass.
- Screenshots and the written report are in `reports/ui/<feature>/latest`.
- `RESULT: FAIL`, a skipped scenario when a page was delivered, or no scenario is a reject. Name the screen and the text that was missing.
- Do not type a password, and do not click pay, delete, or deploy.
