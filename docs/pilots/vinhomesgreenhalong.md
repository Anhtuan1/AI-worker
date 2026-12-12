# Pilot: vinhomesgreenhalong.vn (PHP site)

12/12/2026 · `claude-cli/sonnet` · trade pack `php-site` in `test_SEO/vinhomesgreenhalong.vn/.ai-worker/`

Team: Phân tích → Lập trình → Kiểm thử. Agents use one tool, `.ai-worker/site.mjs`: read code, diff, and `check` (PHP lint, agent-written tests and 65 real pages on a throw-away copy). The tool hides customer data, accounts and `.env*`, and agent-written PHP runs without commands, network or files outside the copy. Nobody on the team can deploy.

| Run | Task | Result |
|---|---|---|
| 1 | Private data files were public; saving an article changed its URL | approved, about 2 minutes |
| 2 | Invalid UTF-8 in a form emptied the whole JSON data file | approved |

Lessons:
- Run 1's agent test only searched the code for strings. A separate end-to-end test (log in, save, look at the data) confirmed the fix and found the run 2 bug. QA approval is not enough for behaviour changes.
- `.htaccess` cannot be tested locally (no Apache), so it must be confirmed on the live site after upload.
- Agents that read many files lost their conclusion: prior work was cut at the end. The engine now cuts the middle.
