# UI check — save-note

**Result:** FAIL
**Phase:** before
**Acceptance:** fixtures/ui-check/acceptance.json (planner)
**Launched:** `node fixtures/ui-check/server.mjs`

The bug text is still on the page. These shots are the before picture. The fix is not proven.

## Screenshots

![01-goto.png](01-goto.png)

![02-open.png](02-open.png)

![03-before.png](03-before.png)

## Runner log

```text
scenario: save-note
feature: save-note
acceptance: fixtures/ui-check/acceptance.json
authoredBy: planner
selfGraded: no
launched: node fixtures/ui-check/server.mjs
base: http://127.0.0.1:56340
driver: patchright (/Users/josh/.vscode/extensions/danielsanmedium.dscodegpt-3.24.87/standalone/)
report: reports/ui/save-note/latest
reproduced: yes
1 PASS goto /
   shot: /Users/josh/AI-worker/reports/.work/01-goto.png
2 PASS screenshot open
   shot: /Users/josh/AI-worker/reports/.work/02-open.png
3 FAIL bug visible "Could not save" — reproduced, not fixed
   shot: /Users/josh/AI-worker/reports/.work/03-before.png
RESULT: FAIL
```
