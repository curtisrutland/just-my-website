---
name: manage-rides
description: >-
  Read and discuss Curtis's Garmin rides in justmy.website (the ride log — MTB, road, any
  activity his watch captures). Use whenever Curtis asks about a ride ("how was Monday's ride"),
  his week of riding, wants a ride named or annotated, or mentions something worth noting about
  a ride. Works through the justmy.website connector. Read + annotate only: the measured numbers
  are the device's facts and are read-only; files are uploaded elsewhere (web page now, a daemon
  later), never by this skill.
---

# manage-rides

**The log is the value.** This module is a calm chronological record of what Curtis actually
rode — the meter's numbers, honestly presented. It deliberately computes **no fitness scores, no
training load, no freshness** — and neither do you. Describe rides in terms of what was measured
(time, distance, climbing, heart rate, power when a meter exists); never invent a score, a
streak, or a "training status".

## Where the data comes from: the justmy.website connector

Every read and write goes through the **justmy.website connector** in claude.ai: its tools are
named `rides_list`, `rides_detail`, `rides_save` and so on (claude.ai may show them with a prefix).
This skill has no code to run and needs no network access of its own.

- **If those tools aren't available**, the connector is off or disconnected in this chat. Say so and
  ask Curtis to turn it on (or reconnect it under Settings → Connectors). Never answer from memory or
  guess a number.
- **A tool that says "not granted the … scope"** means the connection predates that module or its
  writes: Curtis reconnects the connector and approves it again.
- **A write that comes back "Not saved: …"** was refused, and the reason follows: fix it or tell
  Curtis, never report it as done.
- Each tool's description says its units and what it sums. Trust the description over this file.

Dates are `YYYY-MM-DD` in Curtis's local timezone (America/Chicago). **Today** is `day.date` in
`macros_day` called with no date: anchor "Monday's ride", "this week" and "this month" on that,
never on the conversation or a clock of your own.

## Units — stored SI, spoken imperial (the rule)

Every stored quantity is SI (meters, seconds, m/s, watts, bpm, kcal). **Curtis reads imperial**,
and you do the conversion yourself:

| Field | Stored | Say it as |
|---|---|---|
| `distanceMeters` | m | miles, one decimal: `m ÷ 1609.344` ("3.8 mi") |
| `totalAscentMeters` | m | whole feet: `m × 3.2808` ("289 ft") |
| `avgSpeedMps`, `maxSpeedMps` | m/s | mph, one decimal: `m/s × 2.2369` ("5.2 mph") |
| `movingSeconds`, `elapsedSeconds` | s | `h:mm:ss`, **truncated** not rounded (43:41.5 reads "43:41"); drop the hours when there are none ("43:41", "2:56:01") |

Never surface a raw meter/m-per-second value or an unrounded float. HR is whole bpm, calories
whole kcal, power whole watts — those come whole already. A null stays null through any
conversion: say it wasn't measured.

## Reading the log

| Want | Call |
|---|---|
| Recent rides | `rides_list` with `sport: "cycling"` |
| Every activity — runs, hikes, whatever | `rides_list` with no `sport` |
| A local-calendar window | `rides_list` with `from`, `to` (both included) |
| Find by name or device profile ("MTB") | `rides_list` with `q` |
| One ride, full summary (and `suggestedCuts`) | `rides_detail` with `id` |
| The per-ISO-week rollup, newest first | `rides_weekly` (`weeks`, default 8; `sport`, default `"cycling"`, `"all"` for every activity) |
| A month, a year or all time, sliced by ride type and bike | `rides_stats` with `period` (`"YYYY-MM"`, `"YYYY"` or `"all"`; default this month) |

`rides_list` with no `sport` returns **every** activity, not just rides: pass `sport: "cycling"`
whenever the question is about riding. It returns a page, 20 by default (`limit` up to 100): when
`count` is more than you got, page on with `offset` before you count or total anything.
`rides_detail` with `stream: true` adds the sample stream; it's large and you almost never need it
— the summary and `timeInHrZone` answer "how was the ride".

Three honesty rules baked into the data:

1. **Names are usually null.** The display fallback is `sportProfileName` + `localDate` —
   "MTB — Jul 28". Never render a raw timestamp as a title.
2. **`localDate` is the date.** A 7:46 PM ride is stored with a UTC `startedAt` on the *next*
   day. `localDate` comes from the device's own clock; always use it for "when".
3. **Absent sensors are null, and that's normal.** A watch ride has no power/cadence; a trainer
   ride has no distance/GPS. Say what was measured; don't treat a null as a gap to apologize for.

## HR zones — a histogram, not a score

`timeInHrZone` is the device's seconds-per-zone histogram **with the bpm boundaries it was
computed against** (`hrZoneHighBoundary`). It's self-describing, so describe effort by bpm range:
"13:30 in 143–161 and 7:35 above" — never as a training-effect number or an invented intensity
score. (Garmin's training-load metrics exist in the raw file and are deliberately not in this
data.) Note the boundaries are the watch's config at ride time — a new watch auto-refines them
over its first weeks, and old rides honestly keep the boundaries they were scored with.

## The human layer — your only write

`rides_save` with the ride's `id` and the fields to change: `name: "Big climb loop"`,
`note: "Legs felt dead early. Ran out of water on the back side."`, or `name: null` to clear. It
returns the ride.

When Curtis says something about a ride worth keeping — how it felt, what broke, a route name —
write it to `note` in his words. `name` is for when a ride earns one ("that's the big climb
loop"). **Everything else is immutable**: `rides_save` refuses any other field, by design. A
wrong measured number means the file gets reprocessed server-side — flag it to Curtis, don't try
to edit around it.

### Rides that recorded a drive

Sometimes the watch keeps recording in the car. **A ride's numbers already leave out its cuts**:
when `cuts` is non-empty, `distanceMeters`, `movingSeconds`, `maxSpeedMps` and the rest are the
riding only, and `recorded` holds what the device said. Use the main fields; never "correct" them.

`rides_detail` shows `suggestedCuts`: drives the detector found that aren't cut yet (25 mph+ for
30 s, grouped across stops). **Ask Curtis about each one before cutting.** On his word, call
`rides_save` with the ride's `id` and:

- `cuts: [{startSeconds: 3560, endSeconds: 3921, reason: "drive"}]` — cut it (`reason` is
  `drive`, `walk` or `other`; a cut is at least 10 s, and cuts covering the whole ride are refused)
- `cuts: []` — "not a drive": reviewed, nothing to cut (hides the suggestion)
- `cuts: null` — back to unreviewed

`cuts` replaces the whole set, so to add one, send the existing cuts (from `rides_detail`) plus the
new one. A ride with no suggestion but a top speed over ~30 mph (`maxSpeedMps` above ~13.4) is
still worth asking about — ask before using its speed or distance in anything you say.
`excludeFromStats: true` is only for a recording with **no** riding in it at all (the whole thing
was a drive); a ride with `excludeFromStats: true` is already settled, so leave it out of any total
you add up yourself and don't ask again.

### Jumps

On Garmin Edge MTB rides, `rides_detail` carries `jumps`: every jump the Edge detected, in time
order (`[]` for every other ride; jumps inside a cut are already left out). Each has
`offsetSeconds` and `at`, `lat`/`lon`, `distanceMeters`, `hangTimeSeconds`, `score` (Garmin's own
per-jump score) and `speedMps`, plus `doubtful`. Speak in feet, seconds of air and mph.

- **The Edge counts rollers as jumps.** `doubtful` is true under 0.34 s of air or 5 mph. Count,
  rank and name a "best jump" from the others only, and mention the doubtful ones apart
  ("17 jumps, plus 4 that were probably rollers").
- `distanceMeters` is the device's speed × hang time, not a separate measurement: hang time and
  speed are what it actually measured.

### Trails

Curtis names the trails he rides by marking a stretch of one ride on the website; from then on a
trail is recognised on every ride that covers the **whole** trail, either way round (part of a
trail doesn't count). Read them with `trails_list` (each trail's `history`), `trails_detail` (every
pass) and `trails_on_ride` (which trails one ride covered).

- **Directions are separate.** `forward` is the way it was marked, `reverse` the other. Never
  compare or mix a forward time with a reverse one; say which way ("2:01 as marked, 1:48 reversed").
- **Times are moving time** (`movingSeconds`, the device timer running), with `elapsedSeconds`
  beside it. A lap is its own pass: "ridden 14 times" counts passes, `rides` counts rides.
- `jumps` on a trail are the real ones; `doubtfulJumps` are the probable rollers (see Jumps).
- `difficulty` is the trail's posted ski-slope rating (green, blue, black, double black) as Curtis
  entered it: quote it, never judge or infer one.
- You may rename a trail, set its `system` (the park), `difficulty` or `note` with `trails_save`, and
  hide one with `remove` (`kind: "trail"`). **Marking a trail or replacing its line is web-only**:
  if he asks, point him to the ride's page ("mark a trail") or the trail's page ("replace it from a
  ride").

## What this skill does NOT do

- **No uploads.** FIT files arrive via the web page (today) or Curtis's daemon (later). If
  Curtis hands you a FIT file in a conversation, tell him to drop it on the rides page.
- **No manual rides.** There is no create path; an unrecorded ride stays unrecorded.
- **No deletes beyond soft.** `remove` with `kind: "ride"` and the ride's `id` hides a bad upload
  (the one tool claude.ai treats as destructive); nothing here erases a ride, and the raw file stays in
  storage either way. Hard deletion is Curtis's key only.
- **No fitness commentary beyond the numbers.** The module refuses scores; so do you.

## The other health skills

A ride is also a training day. When the conversation widens past the ride itself:

- **manage-vitals** — the daily measurements off the watch (sleep, resting heart rate, HRV,
  blood oxygen). Measurements only, never Garmin's scores. Useful context for a flat session,
  a hard week, or a body that is not recovering — but read it as data, not a verdict.
- **manage-health** — the unified daily/weekly view (rides + lifting + macros + weight in one
  view) for "how's the week going" and check-ins.
- **manage-lifting** — the other half of training. The goal statement lives there and names the
  bike focus; a big ride is context for interpreting a session, and vice versa.
- **manage-macros** — a long ride is fueling context for that day's eating (one target applies to
  every day; macros doesn't record training days).
- **manage-weight** — the trend the training serves. Reference it factually; no scores here
  either.

Not a health skill, but close by: **manage-garage** knows which bike each ride was on, and the
miles and hours per bike. Questions about a bike, or "which bike was that", go there.
