# UI check — save-note

**Result:** PASS
**Phase:** after
**Acceptance:** fixtures/ui-check/acceptance.json (planner)
**Launched:** `node fixtures/ui-check/server.mjs`

## Screenshots

![01-goto.png](01-goto.png)

![02-open.png](02-open.png)

![03-property-1.png](03-property-1.png)

![04-property-1.png](04-property-1.png)

![05-property-1.png](05-property-1.png)

![06-check-expect.png](06-check-expect.png)

![07-check-absent.png](07-check-absent.png)

## Before (bug reproduced on an earlier run)

![before 01-goto.png](../before/01-goto.png)

![before 02-open.png](../before/02-open.png)

![before 03-before.png](../before/03-before.png)

## Runner log

```text
scenario: save-note
feature: save-note
acceptance: fixtures/ui-check/acceptance.json
authoredBy: planner
selfGraded: no
launched: node fixtures/ui-check/server.mjs
base: http://127.0.0.1:56399
driver: patchright (/Users/josh/.vscode/extensions/danielsanmedium.dscodegpt-3.24.87/standalone/)
report: reports/ui/save-note/latest
reproduced: no
properties: 3/3
1 PASS goto /
   shot: /Users/josh/AI-worker/reports/.work/01-goto.png
2 PASS screenshot open
   shot: /Users/josh/AI-worker/reports/.work/02-open.png
3 PASS property 1 sample ""
   shot: /Users/josh/AI-worker/reports/.work/03-property-1.png
4 PASS property 1 sample "a"
   shot: /Users/josh/AI-worker/reports/.work/04-property-1.png
5 PASS property 1 sample "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
   shot: /Users/josh/AI-worker/reports/.work/05-property-1.png
6 PASS expect "Saved"
   shot: /Users/josh/AI-worker/reports/.work/06-check-expect.png
7 PASS absent "Could not save"
   shot: /Users/josh/AI-worker/reports/.work/07-check-absent.png
RESULT: PASS
```
