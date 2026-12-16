# Trails module — data model & spec

**Status: draft for approval (2026-12-15).** Issue #163. Scoped with Curtis through the
`docs/MODULE-RUNBOOK.md` interview. Nothing here is built until this doc is approved.

You name the trails you ride by marking a stretch of one ride: "Windy Loop starts here and follows
my line to there." From then on the platform recognizes that trail on every ride that covers it, so
each trail carries its own history: how often, how recently, how fast, and how many jumps.

## The signature

**A trail is a place you return to.** The trail page leads with its history (times ridden, last
ridden, best and latest time each way), not with a map or a score. A ride page gains a quiet list of
the trails it covered. There's no rating of you, no leaderboard and no other riders.

## Decisions (interview, 2026-12-15)

| Question | Decision |
|---|---|
| What a trail tells you | Its history: count, last ridden, best and latest moving time per direction, jumps on it |
| Module or part of rides | Its own module, `trails` (see "Where it sits" for one change to how) |
| When a ride counts | It covers the **whole** trail, in **either direction**; direction is recorded |
| Sources in v1 | Marked on your own ride only. GPX upload next, OpenStreetMap name hints later |
| Marking | On the web ride page: pick a stretch along the ride (as cuts are picked), name it |
| Trail line | Copied from the marked ride's raw file at full detail; fixed until you replace it from another ride |
| Who writes | The web marks and replaces lines. Claude (connector) lists, reads, renames, sets the system and difficulty, and soft-deletes. iOS reads only |
| Trail time | Moving time (the device's timer running) leads; elapsed beside it |
| Grouping | An optional free-text `system` ("Walnut Creek"); the trails page groups by it |
| Difficulty | Optional, the posted ski-slope rating: green, blue, black, double black |
| Out of v1 | Leaderboards and other riders; anything sent to the Edge; partial-trail credit |
| Deliverable | This doc |

**Difficulty (confirmed 2026-12-15).** Each trail has an optional `difficulty` on the ski-slope
scale your trails use: green, blue, black, double black. It's the trail's posted rating, entered by
you, never imported or computed. Surface and condition fields stay out.

## Where it sits: a logging module, the garage pattern (flag: a change to round 1)

In round 1 the "new module" option was described as the first server-side **interpretive** module.
Writing this up shows that description was wrong. `docs/CONVENTIONS.md` §9 says interpretive modules
"have no facts of their own", and trails has one: the trails you mark. So the recommendation
changes, and it follows the garage, which solved the same problem:

- **`trails` is a logging module.** It owns the trails you mark and the **passes** (each time a ride
  covered a trail), and it answers every read from its own tables. It never queries rides live.
- **A surface does the matching.** `src/lib/surfaces/trail-matching.ts` (beside
  `garage-tagging.ts`) reads rides through the rides repo's read functions, finds the passes, and
  writes them through the trails repo's own write path. Each pass carries copied-in facts (the
  ride's date, the times, the jump count), snapshotted when it's matched, which is exactly the
  garage test in §9.
- **Rides gains two read functions** (no change to its tables): `rideBounds()`, each live ride's
  GPS box from its session (`necLat`/`swcLat`/…, present on both your devices); and
  `getRideTrack(id)`, the full-detail track from the raw file (`t`, `lat`, `lon`, `distance`, the
  timer spans, and the ride's jumps), as a Zod view like every other rides read. Both wrap code
  that already exists (`decodeFitSamples`, `timerSpansFromEvents`).
- Rides never learns trails exist. Delete the trails module and rides works unchanged.

The result for you is the same as round 1's answer: trails is its own module and rides is
untouched. Only the internal wiring changes.

## Anti-scope for v1 (decided)

- No leaderboards, other riders, sharing or public trail pages.
- Nothing goes to the Garmin: no Edge segments, no live prompts.
- No partial-trail credit: a ride that covers part of a trail has no pass at all.
- No GPX import and no OpenStreetMap or Trailforks data (both are on the roadmap, below).
- No line averaged across rides: the line is the one you marked, until you replace it.
- No parks entity: `system` is a text label.
- No marking on iOS.
- No trail numbers on the riding stats page.

## Units

SI in storage and the API, like rides: meters, seconds, m/s, degrees. Display is imperial (mi, ft,
mph), as on the ride pages.

## Tables

### `trail` — one row per named trail (the human layer, plus its line)

Audit columns as usual: `id`, `createdAt`, `updatedAt`, `deletedAt` (soft delete).

- `name` (text, required, 1–120). Unique among live trails in the same `system`, case-insensitive,
  so two "Main Loop"s can live in different systems.
- `system` (text, nullable): "Walnut Creek". Groups the list. Free text, no table.
- `difficulty` (text enum, nullable): `green | blue | black | double_black`, the trail's posted
  ski-slope rating as you know it.
- `note` (text, nullable).
- `line` (jsonb, required): `{ lat: number[], lon: number[] }`, the marked stretch at full detail
  (about one point per second on the Edge, so a 1-mile trail is roughly 400 points). In the
  direction you marked it, which defines "forward".
- `lengthMeters` (real, required): the device odometer over the marked stretch.
- `bounds` (jsonb, required): `{ minLat, minLon, maxLat, maxLon }`, derived from `line` at write
  time. Stored so candidate filtering is one box test.
- `source` (jsonb, required): `{ kind: "ride", rideId, startSeconds, endSeconds }`. Where the line
  came from; `kind` leaves room for `"gpx"` later.
- `lineVersion` (integer, required, starts at 1): bumped when the line is replaced, so passes from
  an old line are recognizable during the rematch.

### `trail_pass` — one row per time a ride covered a trail (copied-in facts)

A projection, like `ride_stream`: written only by the matching surface, rebuilt wholesale per
(trail) or per (ride), `id` + `createdAt` only, cascade-deleted with the trail. Never written by a
person.

- `trailId` (uuid, FK → `trail.id` cascade), `rideId` (uuid, **no FK**: a different module's id,
  like `garage_ride.rideId`).
- `lineVersion` (integer): the trail line it was matched against.
- `direction` (`forward | reverse`).
- `startSeconds`, `endSeconds` (real): the stretch on the ride's clock.
- `movingSeconds` (real): `endSeconds − startSeconds` minus the time the device's timer was stopped
  in between (the ride's own timer spans, the same source as the ride's `movingSeconds`).
- `elapsedSeconds` (real).
- `distanceMeters` (real): the ride's odometer over the stretch.
- `jumps`, `doubtfulJumps` (integer): the ride's jumps inside the stretch, real and doubtful,
  counted with rides' own `doubtful` flag at match time.
- Snapshots of the ride for sorting and display without a live read: `rideLocalDate` (date),
  `rideStartedAt` (timestamptz).

Indexes: (`trailId`, `rideStartedAt` desc), (`rideId`), unique (`trailId`, `rideId`, `startSeconds`)
so rematching is idempotent. A ride can have several passes on one trail (laps).

## Matching — how a ride is found to cover a trail

Pure functions in `src/lib/trails/match.ts`, unit-tested on synthetic lines and on real fixtures.

1. **Candidates.** Rides whose GPS box (`rideBounds()`) overlaps the trail's `bounds` grown by
   50 m. Rides marked `excludeFromStats` are skipped (no riding in them).
2. **Endpoint visits.** On the full-detail track, every time the ride comes within **25 m** of the
   trail's start and of its end. Each start-then-end pair is a forward candidate; each end-then-
   start pair a reverse one.
3. **Corridor check, both ways.** For a candidate stretch: (a) every trail point lies within
   **15 m** of the ride's line (it covered the whole trail; no partial credit), except within 25 m
   of either end, where the endpoint radius applies (a ride that turns at a junction a few meters
   before where the marked stretch stopped has still ridden the trail), and (b) at least
   **90%** of the ride's distance in the stretch lies within 15 m of the trail (it didn't detour
   down a side trail and come back). The ride's distance over the stretch must also be within
   **±15%** of the trail's length.
4. **Cuts.** A stretch that overlaps a cut on the ride isn't a pass.
5. **Laps.** After a pass is found, the search continues after its end, so three laps are three
   passes. Overlapping candidates keep the shortest.
6. **Times and jumps** as in the `trail_pass` fields.

**Measured on your rides (2026-12-15).** Ten stretches of the 12-15 Walnut Creek ride, marked as
trails and matched against every ride near them (32 rides read): 205 passes. How far a real pass
strays from the marked line: median 3.2 m, 99th percentile 9.6 m, worst 11.5 m, so 15 m leaves
margin. The rejected candidates fall in three groups:

- **At the trail's very ends**, 17–22 m off. Rides turning at a junction just before where the
  marked stretch stopped. That's what the end exception above fixes (it recovered 23 passes).
- **One spot on one stretch, 17–19 m off on 7 rides**, all at the same point 26% along. A
  consistent offset across rides means the marked ride took a different line there, or its GPS
  was off. The fix is to replace the trail's line from a better ride, not to widen the corridor
  (20 m would take those 7 but risks merging neighbouring trails).
- **26–27 m off with only 73–77% of the ride inside**: a genuinely different line. Correctly
  rejected.

Still to check with you by eye: two neighbouring named trails at Walnut Creek, each finding its
own passes and not the other's.

### When matching runs

- **A trail is marked, or its line replaced:** match it against every candidate ride, then replace
  that trail's passes. Run in the request; at ~90 rides with a box filter it touches only the
  rides at that park (about 10 raw-file reads at Walnut Creek today).
- **A ride is uploaded or reprocessed, or its cuts change:** the routes and actions that do that
  (surfaces) call `matchRide(rideId)` afterwards, best-effort, like `refreshRideTag` for the
  garage. A failure never fails the ride's own write.
- **A ride is soft-deleted:** its passes are hidden on read (the surface filters them), and a
  sweep removes them.
- **The sweep:** `POST /api/trails/rematch` (normal tokens) rematches everything. It catches
  anything a best-effort call missed, and serves the first backfill.

## Derived: computed in `repo`, never stored

- **A trail's history:** passes ordered newest first; count; first and last ridden; best and latest
  moving time **per direction** (directions are never mixed); total jumps across passes.
- **Trails on a ride:** that ride's passes, with each trail's name and system.

## Surfaces

### Web UI (Clerk-gated: repo reads in server components, writes via server actions)

- **Ride page, "Mark a trail":** a panel like `CutPanel`. Pick a start and an end along the charts
  or the playback bar; the stretch lights up on the map with its length. Name it, optionally set
  the system (suggested from your existing systems) and difficulty, and save. If a trail
  already starts and ends near those points, it offers "replace that trail's line" instead of
  a duplicate.
- **Ride page, "Trails":** the trails this ride covered, each with direction, moving time and
  jumps, linking to the trail.
- **`/trails`:** grouped by system, each trail with times ridden and last ridden. A map of all
  trails is roadmap, not v1.
- **`/trails/[id]`:** the history first (count, last ridden, best and latest each way), then the
  line on a map, then the passes (date, direction, moving and elapsed time, jumps, each linking to
  its ride). Inline edits for name, system, difficulty and note. "Replace line" sends you to pick a
  stretch on another ride. Delete (soft).

### Token API (`/api/trails/**`)

- `GET /api/trails`: the list (with history summaries), `?system=`.
- `POST /api/trails`: create from a ride stretch: `{ name, system?, difficulty?, note?, source:
  { rideId, startSeconds, endSeconds } }`. Full-access token only (it is "marking", a web action;
  the agent token is refused, per "web marks").
- `GET /api/trails/{id}`: the trail with its line and history.
- `PATCH /api/trails/{id}`: `name`, `system`, `difficulty`, `note`, and `source` (replace the line:
  full-access token only).
- `DELETE /api/trails/{id}`: soft delete (hard delete as every module: full-access token only).
- `GET /api/trails/passes?rideId=`: the trails a ride covered.
- `POST /api/trails/rematch`: the sweep.
- Device tokens (the iOS app) and connector grants get `trails:read`; the connector also gets
  `trails:write` for `PATCH` of the descriptive fields and soft delete. Each allowlist change gets
  its model-doc entry and a test, per AGENTS.md.

### MCP (claude.ai connector)

`trails_list`, `trails_detail`, `trails_on_ride` (reads); `trails_save` (name, system, difficulty,
note only; it can't mark or replace a line); `remove` gains the `trail` kind (soft delete).

### iOS (read only)

The ride detail gains a "Trails" card (trails covered, direction, time) and draws them on its map.
A trails list and trail detail screen mirror the web read (history first). No marking on the phone.

### Skill

`manage-rides` gains a "Trails" section: answer "how many times have I ridden Windy Loop?", "my best
time on it this year?", "which trails did I ride Saturday?", always per direction. Not a health
number, so `manage-health` is unchanged.

## Zod schemas (single source of truth, `src/lib/trails/schema.ts`)

- `trailCreateSchema`: `name`, `system?`, `difficulty?`, `note?`, `source: { rideId,
  startSeconds, endSeconds }` (end after start, at least 30 s, strict).
- `trailPatchSchema`: the same fields, all optional, strict. `source` replaces the line.
- `trailViewSchema` (list and detail share it), `trailDetailSchema` (adds `line` and `passes`),
  `trailPassViewSchema`, `trailHistorySchema`.
- Rides gains `rideBoundsViewSchema` and `rideTrackViewSchema` for its two new reads.

## Build checklist (definition of done)

- [ ] Rides: `rideBounds()` and `getRideTrack(id)` read functions + views + tests.
- [ ] `src/lib/trails/`: `schema.ts`, `repo.ts`, `types.ts`, `match.ts` (+ tests on synthetic lines
      and on two real Walnut Creek trails marked during the build).
- [ ] Tables `trail`, `trail_pass` + migration. (Local dev is the production database: migrate
      only with your OK, additive, before the deploy.)
- [ ] `src/lib/surfaces/trail-matching.ts`: mark, replace, `matchRide`, sweep; hooked into the
      ride upload, reprocess and cut paths, best-effort.
- [ ] API routes under `src/app/api/trails/`, the OpenAPI fragment registered in
      `scripts/build-openapi.ts`, contract tests, auth/allowlist tests for every token kind.
- [ ] Web: the ride page's mark panel and trails list; `/trails`; `/trails/[id]`; nav entry.
- [ ] MCP tools + `remove` kind; `manage-rides` skill section.
- [ ] iOS: regenerate the client; ride detail Trails card and map lines; trails list and detail.
- [ ] Docs: this doc becomes the spec; ARCHITECTURE/CONVENTIONS mention the module; `docs/mcp.md`.
- [ ] Verified on your rides: two neighbouring Walnut Creek trails marked, passes checked by eye
      against what you remember riding, tolerances settled.

## Roadmap — after v1 (issues to file when this is approved)

- **GPX upload as a trail (next).** A trail from a GPX file instead of a ride: your Trailforks Pro
  downloads (by hand, from the trail's page: Trailforks offers no API to personal projects and its
  policy forbids scraping), or any other GPX. `source.kind = "gpx"`; matched the same way.
- **OpenStreetMap name hints (later).** When you mark a stretch, suggest the name of the OSM path it
  follows. Measured 2026-12-15: Walnut Creek has 42 named trails in OSM; the Georgetown ride's area
  has one. No key needed (public Overpass servers, which were overloaded during that check, so
  results should be cached); needs the "© OpenStreetMap contributors" credit, which the map
  already shows.
- A map of all your trails; trail numbers on the stats page; jumps per trail over time.
- Refining a trail's line from all its passes.
- Partial-trail credit; a parks entity; surface and condition fields.

## Open questions for the build (not for approval)

- The tolerances above, settled on real rides.
- Whether the full-detail track should be cached (in trails' own table) if the rematch sweep gets
  slow as rides accumulate. Not needed at today's size.
