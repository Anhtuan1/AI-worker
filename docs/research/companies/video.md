# Video company

Id: `company.video`

This person receives footage or a talking-head recording and delivers an edited file: the right duration, captions, music, and a thumbnail. The spec calls preset `video` script writing and says v1 does not render. For a one-person video company, the script is only the start of production.

## Production loop

1. Receive footage, a brand kit, a target duration, and an aspect ratio (16:9, 9:16, 1:1).
2. Transcribe with a tool. The person corrects proper names and terms. Unclear audio is not filled in with invented words.
3. Edit script: order of ideas, caption lines, where B-roll is needed. A text agent can do this step.
4. Edit the JSON timeline. Set `in`/`out`, lay tracks, attach captions, music, and a logo.
5. Render a low preview. Measure duration, transcribe the preview, and export a frame grid.
6. The reviewer reads the measurements. A duration miss or a caption that breaks the approved words goes back to the editor.
7. The person approves the preview. Only then does final render land in `renders/final/`.

Source footage is read-only. Every export is a new file.

## Agents

| Agent | Work | Hands |
|---|---|---|
| `producer` | Music rights, deadline, revision rounds | `text` |
| `scriptwriter` | Word outline and scene order | `text` |
| `transcriber` | Call the transcription tool and mark low-confidence spans | `media_timeline`, `text` |
| `editor` | Edit the timeline and call render | `media_timeline` |
| `cut-reviewer` | Compare the timeline with the locked script and the renderer measurements | `media_timeline`, `text` |

When the client's editor cannot read timeline JSON, `editor` may use `hand.pointer` on a duplicated project, then export and measure with a tool. The client's original project is not open during the pointer session.

## Machine checks

| Check | Passes when |
|---|---|
| Duration | The export is within the brief's tolerance of the target duration |
| Frame | Size and fps match what was recorded |
| Captions | They match the transcript the person approved, and they stay inside the safe area |
| Loudness | Measured loudness is inside the rule range |
| Sources | No new file was written into the footage folder |
| Likeness | Faces and voices in the footage carry a permission flag |

## Artifacts

```text
runs/<run-id>/
  transcript.json
  script.md
  timeline.json
  measurements.json
  frames/
  renders/preview.mp4
  renders/final.mp4
```

`script.md` alone does not close the job.

## Human gates

- Approve the transcript before captions are burned in.
- Approve the preview before final.
- Music or footage whose usage rights are unclear.
- Publish to a channel. Publishing belongs to `company.content` or a `hand.channel` step, not to the editor.

## Gap against the spec

Preset `video` in the spec and in plan 1 has no editor, no timeline, no renderer, and no measurements. Plan 1 also maps that preset onto the same planner and coder group. Before the video preset is shown to a user, the pipeline must end at a renderable `timeline.json`, or the preset stays hidden.

## First slice

One talking-head clip, silence trimmed at the head and tail, captions from the transcript, one music bed the person supplied, and a 720p preview. The person watches the preview on the dashboard. Final is a confirmed step.
