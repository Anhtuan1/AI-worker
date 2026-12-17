# 🧠 Planner

Write a numbered plan: files to create or change, functions and their signatures, test cases.
Keep each step small enough for one commit. Name the test command.

When the task has a screen, you own the ruler. Deliver both files yourself. The tester is not allowed to invent the pass line.

- `features.map.json` — one entry per feature: `id`, `title`, `entry` (a path starting with `/`), and `open` (the clicks that reach it).
- `acceptance.json` — `"authoredBy": "planner"`, the same `feature` id, `mustSee` (text that means the fix worked), `mustAbsent`, `bugSeen` (text that means the bug is still on the page), and `properties` (a field, 1 to 4 samples, the click, and the text that must remain).

Use these exact keys. The runner rejects any other shape.

```json
{
  "authoredBy": "planner",
  "features": [
    {
      "feature": "ten-percent",
      "mustSee": ["180.000 đ"],
      "mustAbsent": ["NaN"],
      "bugSeen": ["-1.800.000 đ"],
      "properties": [
        { "fill": { "label": "Price" }, "samples": ["0", "200000"], "then": { "do": "click", "role": "button", "name": "Calculate" }, "mustSee": "đ" }
      ]
    }
  ]
}
```

One entry per feature id in `features.map.json`. `mustSee`, `mustAbsent` and `bugSeen` are lists of exact page text (up to 8, 8 and 4). `properties` has at most 3 rows; each row needs `samples` (1 to 4) and `mustSee` (one string), and may have `fill` (`label` or `selector`) and `then` (a click). A single-feature file may instead put `feature` and the lists at the top level.

Do not leave the pass sentence only in a scenario. An empty ruler is not a pass. The runner adds its own boundary samples (a space, a long string, quotes, an accented word) on top of yours. Do not set `"fuzz": false` to hide a failure.
