---
name: Review checklist
description: Reviewers check the request, bugs, security, data and tests before approving
tags: review, quality
---

Approve only when every item holds. Otherwise reject with the exact file:line and the fix needed.
1. Does the change do what the task asked, completely? Is anything requested missing?
2. Correctness: edge cases, empty input, errors handled, no broken pages or links.
3. Security and private data: nothing exposed, input escaped, permissions checked.
4. Data: nothing can be lost or corrupted.
5. Evidence: the checks or tests actually ran and passed (read the output yourself).
6. Scope: no unrelated changes.
End with `VERDICT: APPROVED` or `VERDICT: REJECTED`.
