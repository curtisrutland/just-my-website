# Ride cuts: drop a recorded drive, keep the ride (#150)

> **Status: approved and built** (2026-12-03, branch `feat/ride-cuts`). The rules now live in
> `docs/rides-model.md` §Cuts; this is the design record, with the measurements behind it. Two
> details changed in the build: a suggested cut's edges are *sustained* stops (≥ 30 s), not any
> stop, because 11/7's car stopped at a sign a minute after pulling out; and the 9/26 cut ends at
> the timer stop (50:40), which the build found in the file's timer events.

The richer half of #139. The "leave out of totals" flag drops a whole ride. A ride that recorded the drive home was a real ride up to the car, so dropping all of it loses real riding. A **cut** removes just the part that wasn't riding, and every total counts the rest.

**The one honest idea: the device's numbers stay the authority for the riding. We only measure what the cut takes away, from the device's own records, and we always show both.**

---

## What the two real cases look like (measured 2026-12-03)

Both rides were read at full resolution from their raw FIT files in Blob.

| | 11/7 pump track (Model C) | 9/26 MTB (Roscoe) |
|---|---|---|
| Where the drive is | **At the end.** Riding stops at about 58:00. From 59:00, 30–40 mph with heart rate flat at about 80 until the recording ends (65:21). | **In the middle.** The car from the trailhead to the skills course: 45:00 to about 51:00, up to 51 mph, heart rate about 85. Then a recording gap, then real riding from 66:00 to 81:00. |
| Device totals | 5.03 mi, 65.3 min, 387 ft, max 45.4 mph | 5.33 mi, 64.7 min, 377 ft, max 51.3 mph |
| What the cut removes | 2.55 mi, 7.3 min, about 95 ft | 1.57 mi, the timer-running part of 45:00–56:00, about 124 ft |
| Kept | **2.48 mi, about 58 min, about 292 ft, max 15.9 mph** | **3.76 mi, about 253 ft, max 17.0 mph** |

Two consequences shape everything below:

1. **One kept range can't fix 9/26.** A drive can sit in the middle of a ride, so a ride carries a *list of cut ranges*, not a single start/end trim. This replaces the `trim: { startSeconds, endSeconds }` idea in the issue.
2. **The other 72 rides come close but don't qualify.** Every other top speed is under 30 mph, but one ride touched 25.7 mph for 20 s. The detector has to suggest, never decide (see [Detection](#detection-the-suggested-cut)).

---

## Decisions

Settled by approving this spec. Items 4 and 5 were put to Curtis as open calls, and these are the recommended answers; veto either one here.

1. **Cuts are a list of time ranges in the ride's human layer**, beside `name`, `note` and `excludeFromStats`. Each cut has a reason: `drive`, `walk` or `other`. The raw file and the device's fact columns are never changed.
2. **Detection suggests; Curtis confirms.** A suggested cut is computed from the stream whenever the ride is read, and never stored or applied on its own. The ride page shows it; one click makes it a cut. The agent can make the same cut only after asking (Curtis's standing "ask first" rule for questionable rides).
3. **Subtract the cut; don't recompute the riding.** The device's session totals stay the base. What a cut removes is measured from the FIT file's full-resolution records, so only the short cut segment uses our arithmetic. Details in [Adjusted numbers](#adjusted-numbers).
4. **A reader sees what was ridden.** For a ride with cuts, the view's main fields (`distanceMeters`, `movingSeconds`, `maxSpeedMps`, …) carry the adjusted numbers, and a `recorded` block carries what the device said. Every reader then gets the right total by default: the MCP connector, the skill, iOS, the infographics, the stats page. This is the one departure from "the view's numbers are the device's", and the rides model doc says so plainly.
5. **Cut reasons:** `drive | walk | other`. The detector only ever suggests `drive`. A walk-out (9/26 has one after the flat tyre) can be cut by hand.
6. **The exclude flag stays.** It's for a recording with no riding in it at all. Once 11/7 and 9/26 are cut, neither needs the flag, and they stay unflagged.
7. **Charts and map keep the whole recording.** Cut parts are greyed, never deleted. The detail page says what was cut: "cut 2.55 mi · 7 min (drive)".

---

## Data model

Two new nullable columns on `ride` (an additive migration):

- `cuts` (jsonb, nullable), the human layer. `[{ startSeconds, endSeconds, reason }]`. The seconds are offsets from `startedAt`, the same clock as the stream's `t`. Null means never reviewed; `[]` means reviewed with nothing to cut (it hides suggestions; see [Detection](#detection-the-suggested-cut)). Both mean no cuts for the numbers.
- `cut_facts` (jsonb, nullable), derived and never written by a surface. It holds the adjusted numbers, computed by the repo from the raw FIT whenever `cuts` changes, and rebuilt by reprocess. Null whenever `cuts` is empty.

The device's fact columns stay exactly as ingested (immutable; reprocess rewrites them).

**Why a derived column, not per-read math:** the weekly rollup and the stats page sum in SQL. They read `coalesce((cut_facts->>'distanceMeters')::float8, distance_meters)`, and the repo does the same in one place for every view.

### Schema (`src/lib/rides/schema.ts`)

```ts
const cutSchema = z.object({
  startSeconds: z.number().min(0),
  endSeconds: z.number().positive(),      // may equal or exceed elapsed: "to the end"
  reason: z.enum(["drive", "walk", "other"]),
}).strict().refine((c) => c.endSeconds - c.startSeconds >= 10, "a cut is at least 10 s");

// ridePatchSchema gains:
cuts: z.array(cutSchema).max(10).nullable()   // replaces the whole set; [] = reviewed, nothing cut; null = back to unreviewed
```

The repo normalizes before storing: it sorts the cuts, merges any that overlap, and clamps each to the recording. A cut covering the whole ride is a 400: "leave it out of totals instead".

### The view

- The main fact fields are the adjusted numbers when cuts exist, else the device's.
- `cuts`: the stored list.
- `recorded`: present only when cuts exist. The device's values for every field a cut changed (`distanceMeters`, `movingSeconds`, `elapsedSeconds`, `totalAscentMeters`, `totalDescentMeters`, `avgSpeedMps`, `maxSpeedMps`, `avgHeartRate`, `maxHeartRate`, cadence, power, `timeInHrZone`).
- `cutSummary`: what the cuts removed (`distanceMeters`, `movingSeconds`, `totalAscentMeters`), for "cut 2.55 mi".
- **Detail view only:** `suggestedCuts`, the detector's proposals not already covered by a cut. It needs the stream, so the list view doesn't carry it. In the list, the hint is still the top speed, which drops below 30 mph once a ride is cut.

---

## Adjusted numbers

Measured from the FIT records inside each cut, then subtracted from the device's session totals. A record counts toward a cut when its timestamp falls in `[startSeconds, endSeconds)`.

| Field | How | Exactness |
|---|---|---|
| `distanceMeters` | device total − Σ odometer deltas (`record.distance`) inside the cut | **exact** (it's the device's own odometer) |
| `movingSeconds` | device total − timer-running seconds inside the cut, from the file's `timer` start/stop events | **exact**. Note that `movingSeconds` has always been the device's **timer** time (`totalTimerTime`), not a speed-based moving time. Neither of Curtis's devices writes `totalMovingTime`, and the Instinct has no auto-pause, so its timer time is the whole recording. |
| `elapsedSeconds` | device total − the cut's wall-clock length | exact |
| `totalAscentMeters` / `totalDescentMeters` | device total − device total × (our ascent inside the cut ÷ our ascent for the whole ride), our ascent using a 2 m hysteresis on `enhancedAltitude` | **estimate, calibrated**. Our raw ascent doesn't match the device's barometric smoothing (425 vs 387 ft on 11/7), so we take only the cut's *share* of it. |
| `avgSpeedMps` | adjusted distance ÷ adjusted `movingSeconds` | follows |
| `maxSpeedMps`, `maxHeartRate`, `maxCadence`, `maxPowerWatts` | max over the kept records | exact at record resolution |
| `avgHeartRate`, `avgCadence`, `avgPowerWatts` | time-weighted mean over kept, timer-running records | very close (the device averages the same records) |
| `timeInHrZone` | device histogram − the cut's timer-running seconds per zone, using the **device's own** zone limits from the stored message; each bucket clamped at 0 | close; keeps the device's limits |
| `normalizedPowerWatts` | **null** for a cut ride (the module computes no power model); `recorded` keeps the device's | — |
| `calories` | **unchanged**, labelled on the page as covering the whole recording | Nothing sums calories today, and a drive at heart rate ~80 burns little |
| `avgTemperatureC` | mean over kept records when records carry temperature, else unchanged | — |

All of this lives in one pure function, `applyCuts(session, samples, events, cuts) → CutFacts` (`src/lib/rides/cuts.ts`), tested against fixtures. The repo's cut write path is: read the blob, `decodeFitSamples` plus the timer events, `applyCuts`, then store `cuts` and `cut_facts` in one update. Reprocess re-runs `applyCuts` after re-decoding.

---

## Detection: the suggested cut

`suggestCuts(stream) → Cut[]`, a pure function over the stored 10 s stream, run on the detail read.

1. **Find vehicle evidence:** every 10 s bucket at ≥ 11 m/s (~25 mph).
2. **Group it:** buckets within 3 minutes of each other belong to one group, because city driving stops at lights. A group with at least 30 s of evidence in total is a drive. (Requiring 30 s *in a row* misses 9/26, whose drive is bursts of about 20 s between stops.)
3. **Start:** walk back from the group's first bucket to the last moment the speed was under 1 m/s (the stop where the bike went on the car), at most 5 minutes back. With no stop, start at the group.
4. **End:** walk forward from the group's last bucket to the next stop. If the group reaches the last 2 minutes of the recording, cut to the end.
5. **Skip** anything already inside a cut, and every suggestion once the ride has been reviewed (below). The reason is always `drive`.

**Measured on all 74 stored rides (2026-12-03):** it finds exactly the two drives, 11/7 (evidence 60.3–64.7 min) and 9/26 (45.8–50.5 min). **The margin is thin.** The closest other ride reached 25.7 mph for 20 s of buckets, just under the 30 s threshold. A long fast descent could someday be suggested as a drive, which is why this only ever suggests. A test pins all of these outcomes on fixtures cut from the real streams.

**Dismissing a suggestion:** "Not a drive" on the ride page saves `cuts: []`. Null `cuts` means "never reviewed", and `[]` means "reviewed: nothing to cut". A reviewed ride shows no suggestions, so a false positive is dismissed once, for good. Clearing all cuts by hand also saves `[]`, so suggestions don't come back after you've decided.

Heart rate is deliberately **not** a condition. Requiring a resting heart rate would make the detector depend on a sensor some rides lack, and speed alone separates every ride we have. Heart rate shows on the page as supporting evidence.

---

## Surfaces

- **Ride page:**
  - A suggestion banner: "Looks like a drive from 58:00 to the end: 2.55 mi at up to 45 mph. **Cut it** · Not a drive". Cut parts are greyed on the charts, and dashed and greyed on the map.
  - A cut list, each cut with its reason, times and "remove".
  - "Cut a range…" uses the existing playback scrubber with two handles.
  - The stat band shows adjusted numbers, with "cut 2.55 mi · 7 min (drive) · device recorded 5.03 mi" beneath it.
- **Log and stats:** they follow automatically (the main fields), so the stats footer's "counted, but topping 30 mph" clears once a drive is cut. Ride cards show a small `CUT` tag.
- **API:** `PATCH /api/rides/{id}` accepts `cuts`, which the agent token is allowed to send. A change to `cuts` hands the ride to the garage (`attribute`), as `excludeFromStats` does, so bike mileage follows.
- **Skill (`manage-rides`):** `update_ride(id, cuts=[…])` only after asking Curtis. `get_ride` shows `suggestedCuts` so the agent can ask about them.
- **MCP:** `rides_detail` carries `suggestedCuts` and `recorded`. The descriptions swap "treat 30 mph as suspect" for "a ride's numbers already exclude its cuts; `suggestedCuts` lists drives not yet cut; ask before treating one as cut".
- **iOS:** regenerated client. The numbers follow; the detail screen shows the cut summary line. The iOS app gets no cut editing in v1.
- **Infographics:** the full-resolution renderer drops samples inside cuts, which replaces its own 30 mph rule for cut rides (`infographics/src/data/sanity.ts`).
- **Garage:** no schema change. `rideFacts()` already copies the view's main fields, so it copies the adjusted distance and time.

---

## Build order (one PR, about two days)

1. `cuts.ts`: `applyCuts` and `suggestCuts` as pure functions, plus FIT fixtures from the two rides. Check the adjusted numbers against the table above.
2. Migration, schema, repo: the write path, the view mapping with `coalesce`, the weekly rollup and stats reads, and reprocess.
3. API PATCH, garage refresh, OpenAPI, the Swift client.
4. The ride page: banner, greyed charts and map, cut list, scrubber range.
5. Skill, MCP descriptions, infographics, docs (`rides-model.md` gets the "facts vs what was ridden" section).
6. Curtis cuts 11/7 and 9/26 himself in the UI and checks the totals.

## Out of scope

- Editing cuts on iOS.
- Detecting walks. They're cut by hand.
- Auto-applying any cut.
- Renaming `movingSeconds` to say what it is (timer time). That's a module-wide rename across every surface, and gets its own issue.
