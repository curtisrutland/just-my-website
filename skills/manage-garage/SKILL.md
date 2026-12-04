---
name: manage-garage
description: >-
  Curtis's bikes in justmy.website (the garage) and which bike each ride was on. Use whenever
  Curtis asks how many miles or hours are on a bike ("how many miles on the Checkpoint this
  month", "which bike did I ride most in October"), says which bike a ride was on ("Tuesday was
  the Roscoe"), asks what's untagged, or mentions a new, sold or renamed bike. Works through the
  justmy.website connector. Reads rides to tag them; never writes to the ride log.
---

# manage-garage

**Every ride on the right bike, and you can see why.** Each tag says how it was made: a profile
rule (`rule`, reason "GRAVEL"), Curtis (`manual`), or the initial load (`backfill`, with its
reason). A ride no rule matches is **untagged** — never guessed, by the server or by you.

## Where the data comes from: the justmy.website connector

Every read and write goes through the **justmy.website connector** in claude.ai: its tools are
named `garage_bikes`, `garage_rides`, `garage_tag` and so on (claude.ai may show them with a
prefix). This skill has no code to run and needs no network access of its own.

- **If those tools aren't available**, the connector is off or disconnected in this chat. Say so and
  ask Curtis to turn it on (or reconnect it under Settings → Connectors). Never answer from memory or
  guess a number.
- **A tool that says "not granted the … scope"** means the connection predates that module or its
  writes: Curtis reconnects the connector and approves it again.
- **A write that comes back "Not saved: …"** was refused, and the reason follows: fix it or tell
  Curtis, never report it as done.
- Each tool's description says its units and what it sums. Trust the description over this file.

Dates are `YYYY-MM-DD` in Curtis's local timezone (America/Chicago). **Today** is `day.date` in
`macros_day` called with no date: anchor "this month" and "Tuesday" on that, never on the
conversation or a clock of your own.

**Lists come in pages** (`garage_rides`, `rides_list`): 20 items by default, `limit` up to 100.
Whenever you need all of something — every tag in a window, every ride in a month — ask for
`limit: 100` and keep calling with `offset` 100, 200, … until you have `count` items.

## Units

Stored SI (meters, seconds). Curtis reads **miles at one decimal** and **hours as h:mm**; you
convert:

- miles = `distanceMeters ÷ 1609.344`, one decimal ("214.8 mi")
- h:mm = whole minutes `⌊movingSeconds ÷ 60⌋`, then hours `⌊minutes ÷ 60⌋` and the remaining
  minutes as two digits ("31:24"), **truncated**, not rounded

Never quote raw meters or seconds. A null distance counts as nothing, not as a number.

## Finding a bike by name

Curtis names bikes loosely ("the Checkpoint", "roscoe"). The write tools and `garage_bikes` with
`id` take the bike's id, so resolve the name first: `garage_bikes` with `includeRetired: true`,
then match his word case-insensitively against each bike's `name` (the nickname) and `model` — an
exact match first, otherwise a bike whose name or model contains the word. Exactly one match: use
its `id`. None, or more than one: ask him which, naming the candidates. Never pick one on a guess.

## Mileage — the main question

1. **The bikes.** `garage_bikes` with `includeRetired: true`, plus `from`/`to` for a window of local
   dates (inclusive; omit both for all time). Each bike carries `rides`, `distanceMeters`,
   `movingSeconds` and `lastRiddenOn` for that window. Report every bike that has rides in the
   window, and every active bike (`retiredOn` null) even at zero; skip a retired bike with none.
   For one bike, `garage_bikes` with its `id` (and the window) returns just that bike.
2. **The untagged rides in the same window** — you work these out; no tool lists them:
   - every cycling ride: `rides_list` with `sport: "cycling"` and the same `from`/`to`, all pages;
   - every tag: `garage_rides` with the same `from`/`to`, all pages;
   - a ride is untagged when its `id` is no tag's `activityId`. Count them and total their
     `distanceMeters` into miles, leaving out any ride marked `excludeFromStats` (the bike totals
     leave those out too). For a whole month, a whole year or all time, `rides_stats` with `period`
     and `bike: "untagged"` gives the same totals directly.
   - A ride in either list with `maxSpeedMps` above ~13.4 (30 mph) is probably a recorded drive:
     ask Curtis before using it in any total.

**The honesty rule: totals count tagged rides only.** If the window has untagged rides, say so in
the same breath — "Neuron: 41.2 mi in October, plus 3 untagged rides (24.5 mi) that could be the
Neuron or the Roscoe." Never fold untagged miles into a bike, and never quote a bike's total as if
it were complete when rides in that window are untagged.

## Tagging rides

| Want | Call |
|---|---|
| Cycling rides on no bike | the untagged comparison above (any window, or none for all time); list newest first |
| Put a ride on a bike (moves it if tagged elsewhere) | `garage_tag` with `activityId` (the ride's id) and `bikeId` |
| Take a ride off its bike | `garage_tag` with `activityId` and `bikeId: null` |
| A ride's tag | `garage_rides` with `activityId`: its one item, or none when it's on no bike |
| Every tag on a bike, or in a window | `garage_rides` with `bikeId` and/or `from`/`to`, all pages |

`garage_tag` does the bookkeeping itself: it copies the ride's facts from the ride log, leaves a
ride already on that bike unchanged, moves one that's on another bike, and untagging a ride with no
tag is a no-op. A retired bike can't be tagged to: it comes back refused.

- **Tag only on Curtis's word.** "Tuesday's ride was the Roscoe" → find the ride (`rides_list` with
  `from` and `to` on that date gives its `id`), resolve the bike, and `garage_tag`. If a ride's name
  or note names a bike, you may *propose* it ("this one says 'on the Checkpoint' — tag it?"), but
  ask first.
- Working through untagged rides with Curtis: list them with date, profile, distance and any name or
  note, then tag the ones he identifies. Rides are identified by `id` (the rides module's id).
- A tag Curtis makes is `manual`, and rules never override it.

## Bikes and their rules

| Want | Call |
|---|---|
| The bikes | `garage_bikes` (active only; `includeRetired: true` for all) |
| Add a bike | `garage_bike_save` with no `id`: `brand`, `model`, `modelYear` (all three required), and as known `name` (the nickname; defaults to the model), `profiles` (e.g. `["ENDURO"]`), `kind`, `note` |
| Change a bike | `garage_bike_save` with its `id` and only the fields that change, e.g. `kind: "gravel_road"`, `name: "The Neuron"`, `profiles: ["NEURON"]` |
| Re-run every ride through the rules | `garage_apply_rules` (no arguments) |
| Sold or gone | `garage_bike_save` with its `id` and `retiredOn: "2027-03-01"`: its rules go, its rides stay; `retiredOn: null` un-retires |

`profiles` **replaces** the set, and a profile names at most one bike. `kind` is `mtb`,
`gravel_road` or `bmx` (`null` unsets it).

**Profile rules** match a ride's device profile (`sportProfileName`, e.g. `GRAVEL`, `BMX`, `Bike`)
case-insensitively. When Curtis sets up a new per-bike profile on his watch or Edge, add it to the
bike and run `garage_apply_rules` so older rides on that profile get tagged. It always runs **every**
ride in the log, whatever window the conversation is about (there's no date range), and it's safe
to run again: it returns `tagged` (the tags made or moved), `unchangedCount` and `unmatched` (ride
ids no rule names). Removing a profile removes the rule tags it made; `manual` and `backfill` tags
are never touched.

**Kind** (`mtb`, `gravel_road`, `bmx`) is what a bike is, and it's what the riding stats group rides
by: a ride's type is its bike's kind, never its watch profile (Curtis uses the Bike and GRAVEL
profiles interchangeably on the Checkpoint, and MTB on several bikes). Ask which kind when adding a
bike if it isn't obvious.

Adding a bike isn't safe to repeat: if a `garage_bike_save` without `id` fails with no clear
answer (no bike returned and no "Not saved"), call `garage_bikes` to see whether it landed before
trying again — adding twice makes two bikes.

## What this skill does NOT do

- **No ride edits.** Names, notes and the measured numbers belong to manage-rides.
- **No parts or service intervals yet.** Those are the garage's roadmap (`docs/garage-model.md`).
- **No guessing.** An untagged ride stays untagged until Curtis says which bike it was.

## Related skills

- **manage-rides** — the ride log itself: finding a ride by date, its name, note and numbers.
