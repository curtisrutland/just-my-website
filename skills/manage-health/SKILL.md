---
name: manage-health
description: >-
  The unified view of Curtis's health data in justmy.website — macros, body weight, lifting,
  rides, and daily watch measurements in one daily or weekly snapshot. Use for check-ins and cross-domain questions: "how am I
  doing", "how's the week going", a morning/evening review, "am I eating enough for how much I'm
  training", or to see what's unlogged or pending. Reads through the justmy.website connector.
  Read-only: it assembles what the per-module
  skills manage; every write belongs to manage-macros / manage-weight / manage-lifting /
  manage-rides. (manage-vitals is read-only everywhere — nothing writes a measurement.)
---

# manage-health

One skill, the whole picture. The health modules are deliberately separate — food, weight,
lifting, rides, vitals each with its own skill — but Curtis's actual question is often about the person,
not a module: *how am I doing?* This skill answers that by reading every module at once.

The signature: **assemble, never invent.** Every number in the view is a module's own number under
the module's own field name. Compute no scores, no "readiness", no cross-module
metrics — the modules don't, so their aggregation doesn't either. The one thing it adds is
`gaps`: factual absences (nothing logged, nothing interpreted). A gap is an observation, never a
judgment.

## Where the data comes from: the justmy.website connector

Every read goes through the **justmy.website connector** in claude.ai: its tools are named
`macros_day`, `weight_rollup`, `rides_list` and so on (claude.ai may show them with a prefix). This
skill has no code to run and needs no network access of its own.

- **If those tools aren't available**, the connector is off or disconnected in this chat. Say so and
  ask Curtis to turn it on (or reconnect it under Settings → Connectors). Never answer from memory or
  guess a number.
- **A tool that says "not granted the … scope"** means the connection predates that module: Curtis
  reconnects the connector and approves it again.
- Each tool's description says its units and what it sums. Trust the description over this file.

Dates are `YYYY-MM-DD` in Curtis's local timezone (America/Chicago). **Today** is `day.date` in
`macros_day` called with no date: anchor every view on that, never on the conversation or a clock of
your own.

## The daily view

For one day (`D`, default today), call these (they don't depend on each other, so call them together):

| Read | Call | Keep |
|---|---|---|
| Food | `macros_day` with `date: D` | `totals`, `estimation`, `target`; skip `entries` unless the food itself matters |
| Weigh-in | `weight_entries` with `date: D` | the entry, or "Not found" = not weighed |
| Weight trend | `weight_rollup` with `window: 30`, `end: D` | `summary` (`currentAvg`, `current`, `trendPerWeek`) |
| Lifting | `lifting_sessions` with `from` = the day before `D`, `to` = two days after (bare dates are midnight UTC) | sessions whose `startedAt`, **converted to America/Chicago**, falls on `D` (an evening lift is the next day in UTC); also the page's `goal` |
| Lifting backlog | `lifting_sessions` with `interpreted: false`, `limit: 1` | `count` |
| Rides | `rides_list` with `from: D`, `to: D` | every activity, **all sports**, not just cycling |
| Watch | `vitals_days` with `date: D` | the day's measurements, or "Not found" = none |
| Watch trend | `vitals_summary` with `window: 30`, `end: D` | `restingHeartRate`, `hrvLastNightMs`, `sleepTotalSeconds`: `current`, `currentAvg`, `deltaPerWeek` |

**Gaps** are yours to list, and only these, as plain facts: no food logged (`estimation.entryCount`
is 0), no weigh-in, lifting sessions awaiting interpretation (the backlog `count`), no watch
measurements.

How to speak it:
- **Lead with what happened**, not with what's missing. Gaps come last, gently.
- **Vitals: measurements, never verdicts.** Lead with `trend.*.currentAvg`, not `current` — one
  night's HRV is noise the same way one morning's weight is. Garmin's scores (readiness, Body
  Battery, stress, VO2max) are deliberately not in the data; do not reconstruct them, and do not
  turn a low HRV into "you should rest". `null` means NOT MEASURED — say so, never render it 0.
- **Weight: the 7-day average (`trend.currentAvg`) is the truth** — a single day's weight is
  noise. Lead with the trend, mention the day's number second if at all.
- **Macros: totals against the day's resolved target — which is not four bars.** It is one goal
  (calories), one floor (protein), and two levers (carbs and fat, the dials you move to land the
  calorie goal). Carbs and fat *are* calories, so a day that ran under on carbs and over on fat
  while landing calories and clearing protein is the plan working, not two misses. **Hard findings —
  report these from here:** calories missed the goal in either direction, or protein short of the
  floor. **The soft findings, the thresholds for them, and the rule for collapsing a shape into one
  finding are deliberately not reproduced here** — they live in manage-macros. Report the hard
  findings, and read manage-macros before characterizing the *shape* of a day (a lever out of
  proportion, protein past the floor) or you will under-report it. One target applies to every day;
  macros no longer records whether a day was training or rest.
- Mention training (a lift, a ride) as part of the day's story — it's context for the eating,
  and vice versa, and since the day-type field was retired, `lifting`/`rides` are the only record
  that training happened at all.

## The weekly view

Weeks are **Monday-start**, matching `rides_weekly` — "this week" means the same thing everywhere.
For the week (Monday `W1` to Sunday `W7`) containing the anchor date:

| Read | Call | Keep |
|---|---|---|
| Food | `macros_range` with `start: W1`, `end: W7` | one `{date, totals, target}` per day; empty days come back **zeroed, never missing** |
| Weight | `weight_rollup` with `window: 30`, `end` = `W7` or today, whichever is earlier | `series` points from `W1` to `W7` (`weight` null when unweighed), and `summary` |
| Lifting | `lifting_sessions` with `from` = the day before `W1`, `to` = two days after `W7`, `limit: 20` | sessions whose Chicago date falls in the week; the page's `goal` |
| Lifting backlog | `lifting_sessions` with `interpreted: false`, `limit: 1` | `count` |
| Rides | `rides_list` with `from: W1`, `to: W7`, `limit: 50` | every activity, all sports |
| Watch | `vitals_days` with `from: W1`, `to: W7`, `limit: 7` | the week's rows |
| Watch trend | `vitals_summary` with `window: 30`, `end` = `W7` or today, whichever is earlier | the three trends |

Clamping `end` to today keeps this week's trends the same as the daily view's. **Gaps cover
elapsed days only** — a week isn't missing its Friday on Tuesday: days with no calories logged,
elapsed days with no weigh-in, the lifting backlog, elapsed days with no watch row.

Aggregate in plain terms as the question needs (days that landed the calorie goal, how often
protein cleared its floor, total riding time, sessions lifted). Macros aggregate along the grain
of the target, not as four over/under tallies — see manage-macros. Don't manufacture a composite
"week score".

## Units — how Curtis speaks

Stored units are each module's canon; Curtis speaks imperial. Convert on presentation:

| Data | Stored | Spoken |
|---|---|---|
| Macros | grams / kcal | as-is |
| Body weight | lb | as-is (trend in lb/week) |
| Lifting weights | **kg** | lb — `kg × 2.2046`, round to whole lb |
| Ride distance / climb / speed | m / m / m/s | mi (`m ÷ 1609.344`, 1 dp) / ft (`m × 3.2808`, whole) / mph (`× 2.2369`, 1 dp) |
| Durations | seconds | `h:mm:ss`, **truncated** not rounded |

## Going deeper — the sibling skills

This skill is the overview; the module skills are the depth and the **only write paths**. Reach
for them the moment the conversation narrows:

| When the conversation turns to… | Use |
|---|---|
| what he ate, logging food, correcting an entry, batches | **manage-macros** |
| the shape of a day's or week's eating — a lever out of proportion, protein past the floor | **manage-macros** |
| logging a weigh-in, correcting one, the long trend | **manage-weight** |
| reading/interpreting a workout, a lift's progression, the goal | **manage-lifting** |
| a specific ride, naming/annotating one, the riding block | **manage-rides** |

If a gap prompts action ("want me to log it?"), the write happens through the sibling skill —
this skill never writes, and the connector's tools are read-only today.
