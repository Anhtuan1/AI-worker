Add a first-run trade picker to the AI-Worker web dashboard (dashboard/, Vite + vanilla TypeScript, no framework).

Context:
- Trade packs live in trades/<id>/trade.json (type TradePack in packages/shared/src/types.ts). listTradePacks() in packages/agent-runtime/src/trades/registry.ts loads them.
- The dashboard server is packages/dashboard-server/src/server.ts (Express). The CLI command `ai-worker init` (packages/cli/src/commands/init.ts) already writes .ai-worker/company.json via writeCompany() in packages/cli/src/company.ts.

Build:
1. GET /api/trades on the dashboard server: [{ id, name, name_vi, description_vi, status, deliverable, missingHands, agents: [{id,name,emoji}] }] — no file paths.
2. GET /api/company: the current company.json or null.
3. dashboard/src/trade-picker.ts: when /api/company is null, show a full-screen card grid (one card per trade: emoji row of its agents, Vietnamese name, description, a "preview" badge with the missing hands). Multi-select, then "Tạo đội agent" posts the choice.
4. POST /api/company { trades: string[], defaultTrade: string } — localhost only (reuse isLocalOrigin/isLoopback in server.ts), validates ids against listTradePacks(), calls the same logic as writeCompany (move writeCompany into a package both CLI and server can import).
5. Escape every string rendered into HTML (see escapeHtml in dashboard/src/sidebar-left.ts).
6. Vitest tests for the three endpoints (see packages/dashboard-server/src/webhooks.test.ts for the server test pattern).

Done when: pnpm test passes, pnpm -r build passes, and a fresh folder shows the picker on first open of the dashboard.
