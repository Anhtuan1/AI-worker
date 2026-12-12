---
name: Data safety
description: Writing files or the database never loses data; back up before changing structure
tags: data, reliability
---

- Write files atomically: write to a temp file, then rename. Never truncate before the new content is ready.
- If encoding or validation fails, keep the old data and log the error. Never write an empty or partial file.
- Before a migration or a bulk change: back up, make the change reversible, test on a copy.
- Concurrent writes: lock (flock) or use a database transaction.
- Never put customer data (names, phones, emails) into logs, reports or the repository.
- Test the failure path: bad input, a full disk, a corrupt file.
