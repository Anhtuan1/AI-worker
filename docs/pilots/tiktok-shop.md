# Pilot: TikTok Shop video desk (real project)

**Project:** `test_SEO/tiktok-video-tool`, a TikTok Shop channel. Its autopilot already picks products, writes scripts, makes clips (Seedance/Veo), assembles them with voice-over, and posts in golden hours with the AI label.
**Goal:** put an AI-Worker team on top as an editing desk: review → fix (script/subtitles, or regenerate a bad scene) → re-review → approve, run like a real job.
**Date:** 12/12/2026 · Models: `claude-cli/sonnet` (reasoning), `claude-cli/haiku` (fast).

## Setup

```
tiktok-video-tool/
  .ai-worker/company.json                  default trade tiktok-shop, Claude CLI models
  .ai-worker/trades/tiktok-shop/trade.json pack: 4 agents + shell allowlist
  lib/agent-cli.js                         agent commands with channel-rule checks
```

| Agent | Can run | Job |
|---|---|---|
| 🎬 Showrunner | `list`, `info`, `claim`, `release` | pick the weakest video, claim it, diagnose, write `brief.md` |
| ✂️ Editor | `info`, `patch`, `assemble`, `review`, `regen` | fix text by `patch.json`, re-assemble and re-review, or regenerate ONE scene |
| 🔍 QA | `list`, `info` | check the **current** scores and rules, then APPROVE or REJECT (REJECT sends the editor back once) |
| 📤 Publisher | `info`, `approve`, `release` | approve so the autopilot posts it, or release; write `report.md` |

Commands added to `tool.js` (they enforce the owner's rules, whatever the agent asks for):

- `claim <id>`: the autopilot will not auto-approve or post the video while agents work on it.
- `patch <id> <file>`: may change only caption, voice-over, overlays, trim and scene prompts. It refuses prices and on-screen "AI" text.
- `regen <id> <scene>`: needs a claim. Allowed at most twice per video and only inside the Seedance budget. Old clips are kept in `clips/rejected`.
- `approve <id>`: only if `final.mp4` is newer than the last edit, compliance ≥ 7 and product_accuracy ≥ 5. **Only the autopilot presses Post**, so a video is never posted twice and Chrome is never opened twice.

Run:

```bash
cd tiktok-video-tool
node ../AI-worker/packages/cli/dist/index.js start --trade tiktok-shop --no-browser --exit \
  --task "Take the weakest video waiting in review, fix it, and approve it if it is good enough"
```

## What happened (3 real runs)

**Run 1: blocked video `xe-dap-single-speed-trang`**
- Score: 6.5, product_accuracy 4. The bike was missing its Tsunami/Dalex logos, and the autopilot had blocked the video.
- The showrunner diagnosed a visual problem and sent scene 1 back. Scene 2 continues from scene 1's last frame, so it is redone too.
- The autopilot regenerated scene 1 with Seedance within minutes (0.42 USD, 11.16/30 used this month), then scene 2.
- Lesson: the showrunner ran `regen` itself. **Per-agent allowlists (`shellAllow`) were added**, so only the editor can change a video.

**Run 2: `may-tap-leo-cau-thang`, never reviewed**
- The editor's `review` failed four times with "AI lỗi –". The editor still patched the voice-over (removed an unverifiable "không rung" claim) and re-assembled.
- QA rejected because there was no score, so the publisher **released instead of approving**. The rule held: nothing unscored is approved by the desk.
- Root cause, found from the transcript: `config.llm.providers` was `["deepseek"]`, and DeepSeek cannot see video. **Every video review had been failing**, including the autopilot's ("agent 0/10" in its log).
- Fix: a `claude-cli` route in `lib/llm.js`. Videos are sent as frames (2/s, max 30) with the script and voice-over text, using the Claude Code login and no API tokens. Review now takes about 26 s and gives timestamped issues, for example "cảnh 2 0:08–0:10 [high] chân đi xuyên qua khung máy".

**Run 3: same video, now with a working review (6.1)**
- The editor patched the scene 2 prompt: same outfit, hands on top of the handrail with no clipping, real pedalling and sweat. It also added a "Bấm giỏ hàng" CTA overlay to scene 3 and sent scene 2 to regen.
- The publisher noticed QA's approval relied on a review of the old render (`final_is_current: false`) and **did not approve**. The video waits for the autopilot's re-render and re-review.

## The loop now

```
autopilot: script → clips → assemble → review (Claude frames) ─┐
                                                               ▼
AI-Worker desk: claim → diagnose → patch / regen → re-review → approve | release
                                                               │
autopilot: post in golden hour (AI label + product link) ◄─────┘   → stats → report
```

Schedule the desk like the autopilot, e.g. every 3 hours: `ai-worker start --trade tiktok-shop --no-browser --exit --task "…"`.

## Not done yet / next

- Claude cannot hear audio, so voice/music checks rely on the script text. Add a speech-to-text check of `final.mp4`.
- The desk could also pick up `approved` videos that were never reviewed (posted by fallback) and review them before golden hour.
- CapCut editing through screen control (`ai-worker operate --app capcut`) is ready to try for manual-style fixes. The pipeline currently re-assembles with ffmpeg.
