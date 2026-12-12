---
name: Test first
description: Reproduce the bug with a test before fixing; prove the fix with a passing test
tags: code, testing
---

- Reproduce the problem first: a failing test, or a command whose output shows the bug.
- Fix, then run the same test or command again and show it passes.
- Add a test for the edge case most likely to break again.
- In the report, quote the before/after output. "Should work" is not evidence.
