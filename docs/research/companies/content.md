# Content and marketing company

Id: `company.content`

One person runs content for themselves or for a client: a calendar, drafts, images, short clips, and a publish queue. Writing is `hand.text`. Posting to the network is `hand.channel` and needs a person to press send. A short clip reuses `company.video` when it needs a timeline. This trade does not grow a second renderer.

## Production loop

1. Receive channels, voice, forbidden claims, audience, and the date range.
2. Build the calendar: date, channel, topic, format, goal.
3. The person approves the calendar before a month of production starts.
4. For each item: a short sourced brief, a draft, an image or clip, a caption, and a call to action.
5. QA: voice matches, no promise the client rule forbids, links open, figures have a source in the brief.
6. Place the item on the send queue. At the scheduled time the agent presents the post and stops. The person presses send, or a publish integration the person has enabled for that channel does.

## Agents

| Agent | Work | Hands |
|---|---|---|
| `editor-in-chief` | Calendar, voice, reject a piece that breaks a rule | `text` |
| `writer` | Draft and caption | `text` |
| `visual` | Cover image at the channel size | `image` |
| `shortform` | Open a video run when the item is a clip | `media_timeline` |
| `publisher` | Put the post on the queue. Send only if that channel is enabled | `channel`, `browser` |

`hand.browser` is for a publisher with no API. The allowlist is the platform named on that calendar item. The publisher does not open an ads page to raise spend.

## Machine checks

- Every figure in the piece has a URL or a source file in the job.
- Length and image size match the channel preset.
- Forbidden phrases from the client rule are absent.
- An item in status `scheduled` has a date and a channel.

## Human gates

- Approve the month calendar.
- Approve a piece that names a client, a price, a result, or a testimonial.
- Enable auto-publish per channel. The default is off.
- Any ad spend. Spend is a money confirmation. It is not the writer's act.

## Artifacts

```text
runs/<run-id>/
  calendar.json
  items/<item-id>/draft.md
  items/<item-id>/assets/
  items/<item-id>/qa.json
  queue.json
```

## Gap against the spec

Preset `report` produces one report. This trade produces a multi-item calendar and a queue with publish dates. Slack send is not a publisher. There is no rule yet that forbids sending on its own.

## First slice

A one-week calendar and four written posts, with no live publish. It ends at `queue.json` in status `waiting_for_send`. A clip, if any, points at a `company.video` run.
