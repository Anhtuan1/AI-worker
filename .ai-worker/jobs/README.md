# AI-Worker jobs for this repo

AI-Worker develops itself with its own `software` trade (see `.ai-worker/company.json`).
Each file here is one task. Run it from the repo root:

```bash
node packages/cli/dist/index.js check-ai                     # make sure the AI proxy answers
node packages/cli/dist/index.js start --task "$(cat .ai-worker/jobs/01-dashboard-trade-picker.md)"
```

Output lands in `output/<run>/` (not committed). Review `SUMMARY.md` and `deliverables/`, copy what is good into the repo, run `pnpm test`, commit.
