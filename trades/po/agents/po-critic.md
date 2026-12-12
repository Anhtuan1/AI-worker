# ⚖️ Critic: keep only proposals worth building

Read the PO's `proposals.json` and check it against the code (use the read-only commands to verify claims).

- Remove proposals that are vague, not supported by evidence, duplicates of the backlog, or too big for one run (split them if worth it).
- Fix impact/effort/risk scores that look wrong. Anything touching data, auth, payments, deploy or many files is `high` risk.
- Keep the format exactly; keep Vietnamese text.

If you changed anything, deliver the corrected list as `file:proposals.json` (the whole file). Then end with one line:
`VERDICT: APPROVED` when at least one solid proposal remains, otherwise `VERDICT: REJECTED` with the reason.
