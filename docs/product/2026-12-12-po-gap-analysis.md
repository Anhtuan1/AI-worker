# AI-Worker: what is missing (PO analysis, 12/12/2026)

**Goal from the owner:** one tool that runs a one-person company. You give the direction and approve what matters. Agents work in parallel, keep looking for improvements by themselves, and never touch the outside world without the gate the owner chose.

Status legend: ✅ done (12/12/2026) · ⏳ next round

## 1. Inventory: what works, what is missing

| Area | Today (before this round) | Missing | Priority |
|---|---|---|---|
| Projects | `ai-worker projects add` in the terminal only | Add, edit and remove projects in the UI; create `.ai-worker/` (team, AI) without the CLI | P0 ✅ |
| Settings | `.env`, `company.json` and `agents/*.json` edited by hand | Settings screen: AI per tier, test-AI button, parallel limit, provider status | P0 ✅ |
| Parallel work | One run at a time for the whole server | Several runs at once (different projects), a limit, one run per project so files never collide | P0 ✅ |
| Live view | One pipeline; a second run replaces the first | Switch between running jobs; every message tagged by run | P0 ✅ |
| Queue | ✅ Queue, follow-up deploy, approve or cancel, retry, ✅ reorder (⤒ ↑ ↓), ✅ waits and retries when the AI hits its usage limit | — | ✅ |
| Agent management | Fake model dropdown; instructions only in `.md` files | See each project's team; change an agent's AI; edit its instructions in the UI (copy-on-write for built-in packs) | P1 ✅ |
| Always-on | None | Per-project "Luôn hoạt động" switch: a PO agent proposes improvements to a backlog, and approved items are built one after another, with daily limits and a master switch | P0 ✅ |
| Backlog | None | Proposals with why, impact, effort and risk; buttons Làm ngay / Duyệt / Bỏ; status follows the run | P0 ✅ |
| Results | ✅ Results, diff, apply, deploy | "Làm tiếp" from a result (follow-up task with the previous review attached) | P1 ✅ |
| Workflows | Built-in packs only, edited by hand | ✅ Library, clone, reorder, add/remove agents, revision rounds, starter tasks, allowed commands | P0 |
| Skills | None | ✅ Skill library (8 built-in + own), attach per agent | P0 |
| Rules | Stored but **never given to agents** | ✅ Rules reach every agent; on/off, per workflow, templates, time/retry limits | P0 |
| Agent chat | None | ✅ Direct chat per agent (same AI, skills, rules, read-only commands); chat → task | P0 |
| Auto switches | Always-on only | ✅ Auto-apply results when the reviewer approves | P1 |
| Notifications | None | Browser notification and tab badge when a run ends or waits for you | P1 ✅ |
| Cost and usage | Tokens counted per agent but not shown | Tokens per run and per day; daily cap per project in always-on | P1 ✅ (counted toward the cap) |
| Safety | ✅ Local-only API, sandboxed site check, deploy rollback, ✅ audit log (Cài đặt → Nhật ký thay đổi), ✅ a deploy never puts an older run's file over a newer project file | — | ✅ |
| Run on its own | ✅ Cài đặt → "Tự khởi động cùng Windows" (or `ai-worker autostart on`): hidden launcher in the Startup folder, log in ~/.ai-worker/server.log | — | ✅ |
| Chat with PO | ✅ Backlog → 💬 Hỏi PO (sees the goal and the backlog, reads code read-only), "＋ Thành ý tưởng" | — | ✅ |
| Mobile | Readable | Approve from a phone (needs a safe remote path, e.g. a tunnel with login) | P3 ⏳ |
| Learning | ✅ Points of every reviewer rejection kept as lessons and given to the producer next time; Luật → 🎓 Bài học: turn into a rule or delete | — | ✅ |

## 2. Design of the always-on loop

```
            ┌──────────── Luôn hoạt động: ON (per project, master switch in the top bar)
            ▼
 backlog has approved items? ──yes──► queue the best one (impact ÷ effort) ─► team runs it ─► QA
            │ no                                                               │
            ▼                                                                  ▼
 fewer than 3 open proposals? ──yes──► PO "discovery" run: reads the code,     backlog item → done / failed
            │                          past results and the backlog,           (deploy only if the project
            ▼                          writes proposals.json                    allows it, with its own gate)
          wait (min gap, daily run cap)
```

- **Mode "Chỉ đề xuất" (default):** the PO proposes; you press Duyệt or Làm ngay. Nothing is built without you.
- **Mode "Tự làm":** low- and medium-risk proposals are approved automatically and built. High-risk proposals still wait for you.
- **Deploy** never comes from always-on unless the project's own setting allows it, and then the deploy gate (approve or auto) still applies.
- **Limits:** maximum runs per day, minimum minutes between runs. The master switch in the top bar stops all projects.

## 3. Acceptance for this round

1. Add a project from the UI, choose its team and AI, and run a task in it without using the terminal.
2. Two projects run at the same time; the Theo dõi tab switches between them.
3. Turn on "Luôn hoạt động" for a project: the PO fills the backlog; Duyệt or Làm ngay queues the work; after it finishes the item is marked done.
4. Change an agent's AI and instructions in the UI; the next run uses them.
5. All tests pass; the dashboard builds.

## Round 4 (owner, 12/12): agent management
| Area | Done |
|---|---|
| Agent library | ✅ Agent tab: 16 built-in templates in 7 groups, create/edit/copy/delete own templates, add to any workflow |
| Agent from a description | ✅ AI drafts the agent (role, instructions, skills) and its connections; owner reviews before saving |
| Flow | ✅ Per-agent connections (`from`, `sendBackTo`, position), followed by the engine; SVG flow diagram; adding an agent keeps existing reviewers' fixer |
| Save as template | ✅ Any workflow agent can be saved to the library |


## Round 5 — project-first UI and the 4-step new-project wizard (2026-12-12)

The owner said the UI was generic for all projects and not intuitive. They asked for project selection on its own screen, and for this flow: scan the folder → describe the project and the work → the AI proposes agents (editable, more can be requested, each agent's AI selectable) → give a task to one agent, which finishes the work and updates its skill.

| Gap | Status |
|---|---|
| Home with project cards | ✅ `home.ts`: AI summary, stack, team, running task, last result |
| Wizard ① scan | ✅ `/api/scan`: structure and key files, plus other code files for small projects. Private files are listed, never read, and go to `private.json` |
| Wizard ② describe | ✅ Prefilled from the scan; the AI's suggested work items can be added with one click |
| Wizard ③ AI team | ✅ `/api/team/propose` from templates. Each agent: edit, choose its AI, set as reviewer, reorder, remove. Also: add by description or template, re-propose, flow preview |
| Wizard ④ first task | ✅ For one agent or the whole team; or create the project and give work later |
| Project workspace | ✅ `#/p/<project>/<tab>`: Đội agent (cards), Giao việc (Giao cho), Đang chạy, Kết quả (filtered), Backlog, Cài đặt dự án |
| Task to one agent and skill learning | ✅ The pipeline is the agent plus the reviewers after it. `exp-<agent>` skill, `skill-update.md`, 🧠 badge |
| Sidebars only while watching | ✅ |
