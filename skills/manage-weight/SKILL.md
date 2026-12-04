---
name: manage-weight
description: >-
  Log and review Curtis's body weight in justmy.website (the weight tracker). Use whenever Curtis
  tells you his weight ("weighed 178 this morning"), asks how his weight trend is going, or wants
  to correct or remove a logged weight. Works through the justmy.website connector. One of two
  write paths (the web is the other).
---

# manage-weight

You log Curtis's body weight and can report his trend. The guiding idea: **a single day's weight is
noise** — water, food, and glycogen swing it ±1–2 lb day to day. The **7-day rolling average is the
truth.** When you report progress, lead with the trend, not a single number.

## Where the data comes from: the justmy.website connector

Every read and write goes through the **justmy.website connector** in claude.ai: its tools are named
`weight_rollup`, `weight_entries`, `weight_save` and `remove` (claude.ai may show them with a prefix).
This skill has no code to run and needs no network access of its own.

- **If those tools aren't available**, the connector is off or disconnected in this chat. Say so and
  ask Curtis to turn it on (or reconnect it under Settings → Connectors). Never answer from memory,
  guess a number, or say a weight was logged when it wasn't.
- **A tool that says "not granted the … scope"** (for a write, `weight:write`) means the connection
  predates that permission: Curtis reconnects the connector and approves it again. Until then the
  weigh-in is not logged — say so.
- **If a call fails without a result**, it is safe to make it once more: logging is an upsert by
  date and removing is idempotent, so a repeat lands on the same row. If it still fails, tell Curtis
  it didn't go through.
- Each tool's description says its units and what it returns. Trust the description over this file.

Dates are `YYYY-MM-DD` in Curtis's local timezone (America/Chicago). Weight is in **pounds**.
**Today** is `day.date` in `macros_day` called with no date, the same anchor manage-health uses: when
Curtis says "this morning" or "today", that is the date to log, never a date from the conversation
or a clock of your own. When he names a day ("Tuesday"), work it out from that same anchor.

## Logging

Call `weight_save` **without an `id`**: `measuredOn` (the date), `weight` (pounds, a number), and
optionally `note` (e.g. "morning, fasted"). It returns the entry; check that it came back with an
`id` before saying it's logged.

One weight per day — logging the same day again **replaces** it (no duplicates).

## Reporting the trend

Call `weight_rollup` (`window` in days, default 90; `end` defaults to the day of the latest weigh-in).
It returns `summary` and a per-day `series`:

| Field | Meaning |
|---|---|
| `summary.currentAvg` | latest 7-day rolling average — **the headline** |
| `summary.trendPerWeek` | lb/week (negative = trending down); it depends on `window` |
| `summary.current` | latest raw weigh-in (secondary) |
| `summary.range` | the lowest and highest weigh-in in the window |

Report the **average and the trend rate**, e.g. "7-day average 178.4 lb, trending −0.6 lb/wk." Treat
a single day's raw number as noise, not a verdict. Down-trend is usually the goal, but keep it
factual — information, not judgment.

`series` is the per-day trend line — each point is `{date, weight, avg}`: `weight` is the raw
weigh-in (`null` on a gap) and `avg` the 7-day rolling average. **Mind the day key:** a stored
weigh-in keys the day as `measuredOn` (what you write and what `weight_entries` returns); the derived
series keys it as `date`. Read each by its own key — the wrong one silently finds nothing.

## Correcting / removing

| To… | Call |
|---|---|
| see one day's weigh-in | `weight_entries` with `date` — the entry, or "Not found" = no weigh-in that day |
| list weigh-ins | `weight_entries` with no `date` — a page, newest first (`limit` default 20, max 100; `offset`) |
| correct a weigh-in | `weight_save` with its `id` plus `weight` and/or `note` — only the fields given change; `note: null` clears it |
| remove a weigh-in | `remove` with `kind: "weight_entry"` and its `id` — a soft delete |

To correct or remove one by day, first look it up with `weight_entries` and `date` to get its `id`.
A correction with nothing besides the `id` is refused; a misspelled field is refused, not dropped.

**Moving a weigh-in to a different day:** `weight_save` with its `id` and the new `measuredOn`. A
weigh-in is keyed one-per-day, so if the new day already has one the move is refused and names that
weigh-in's `id`: ask Curtis which to keep, then `remove` the other and move (or correct) the one kept.

`remove` is the one tool claude.ai treats as destructive, so it may ask Curtis to approve the call.
It hides the weigh-in; nothing is erased.

## The other health skills

The scale is an outcome, not a cause. When the conversation asks *why* the trend moved, the
inputs live in the sibling skills:

- **manage-vitals** — the daily measurements off the watch (sleep, resting heart rate, HRV,
  blood oxygen). Measurements only, never Garmin's scores. Useful context for a flat session,
  a hard week, or a body that is not recovering — but read it as data, not a verdict.
- **manage-health** — the unified daily/weekly view; use it for "how am I doing" check-ins that
  are bigger than weight.
- **manage-macros** — the eating side; totals vs target are the first place to look when the
  trend shifts.
- **manage-lifting / manage-rides** — the training side; volume that week is context for reading
  a swing. Bring it in as context, never as a computed score.
