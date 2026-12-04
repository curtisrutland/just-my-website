---
name: manage-lifting
description: >-
  Read and interpret Curtis's lifting sessions in justmy.website (the training journal over Hevy).
  Use whenever Curtis asks you to read/interpret his workouts, catch up on un-interpreted sessions,
  classify a session's focus, review a lift's progression, pull recent workouts from Hevy, or state
  and update his overall training goals. Works through the justmy.website connector. This is the
  interpretation layer — you write the read; the sets/reps/weights are Hevy's and read-only.
---

# manage-lifting

This is a training **journal**, not a workout tracker — Hevy already logs the sets. The signature:
**the numbers are Hevy's; the meaning is ours.** Curtis's workouts flow in from Hevy as read-only
facts. Your job is the **annotation**: read a session and write the `interpretation` (your read on
where the training is going) and a `focus` tag. The emotional throughline is **progress — is he
getting better?** This is general strength & fitness (not bodybuilding, not a max sheet, not rehab).

## Where the data comes from: the justmy.website connector

Every read and write goes through the **justmy.website connector** in claude.ai: its tools are
named `lifting_sessions`, `lifting_goal`, `lifting_session_save` and so on (claude.ai may show them
with a prefix). This skill has no code to run and needs no network access of its own.

- **If those tools aren't available**, the connector is off or disconnected in this chat. Say so and
  ask Curtis to turn it on (or reconnect it under Settings → Connectors). Never answer from memory or
  guess a number.
- **A tool that says "not granted the … scope"** means the connection predates that module or its
  writes: Curtis reconnects the connector and approves it again.
- **A write that comes back "Not saved: …"** was refused, and the reason follows: fix it or tell
  Curtis, never report it as done.
- Each tool's description says its units and what it sums. Trust the description over this file.

Dates are `YYYY-MM-DD` in Curtis's local timezone (America/Chicago). **Today** is `day.date` in
`macros_day` called with no date: anchor "yesterday's lift" and "this week" on that, never on the
conversation or a clock of your own. A session's `startedAt` is a UTC instant: convert it to
America/Chicago before saying which day it was (an evening lift is the next day in UTC).

**Weights are canonical KILOGRAMS in every field (`weightKg`, `e1rmKg`, `tonnageKg`, `topSetKg`, PR
`value`). Curtis logs and thinks in whole POUNDS.** Reason and write in lb: `kg × 2.2046`, rounded
to the whole pound. Never put a raw kg number or a decimal in an interpretation.

## Read the goal first — always

Above the sessions sits the **goal statement**: prose, in Curtis's words, describing what the
training is *for* right now. **Bring it into context before you discuss, interpret, or summarize any
training data** — not as a formality, but because it decides what the numbers mean. A flat bench e1RM
is *stalling* under "get the press moving" and *exactly right* under "hold pressing while the
shoulder settles"; a tonnage drop is a *regression* in a build block and *the plan working* in a
deload.

`lifting_goal` returns the goal in force today (`{id, effectiveFrom, statement}`), or on a date with
`on`, or null when none was set by then.

You rarely need that call in the normal loop — **the goal rides along on the reads you already make**:

- `lifting_sessions` without `id` → `goal` on the page, beside `items` (today's goal).
- `lifting_sessions` with `id` → `goal`, the goal in force **on that session's date** — an old
  session is judged against the goal that actually applied then, not today's.

Either can be null (no goal set yet). When it is, say so rather than inventing a frame — and tell
Curtis a goal would sharpen the reads.

**Writing the goal.** `lifting_goal_set` with `statement` records it in **Curtis's words**, when
*he* says the goal has changed. It upserts on `effectiveFrom` (default today): restating today's
rewords it, a new day supersedes and keeps the old one in history (`lifting_goal` with
`history: true`). Do NOT author a goal for him, and do not fold your own read into it — the goal is
his statement of intent; the interpretation is yours.

## The loop: read the queue → read a session → write the interpretation

**The queue** is `lifting_sessions` with `interpreted: false`: sessions with no read yet, newest
first. Read its `goal` (the current goal, on the page). For each item, note the date (`startedAt`,
in Chicago), `title` and `derived.prs`. A page holds 20 by default (`limit` up to 100); when `count`
is more than you got, page on with `offset`.

Pick a session and read it in FULL before interpreting — `lifting_sessions` with its `id`:

- `goal` — the goal in force ON THIS SESSION'S DATE: the frame (or null)
- `annotation.sessionNotes` — **READ THIS FIRST**: Curtis's context (see "Honesty" below)
- `derived` — `tonnageKg`, `workingSets`, `totalReps`, `topE1rmKg`, `durationMin`, `prs`
- `exercises` — each with `title`, `exerciseTemplateId`, `e1rmKg`, `e1rmUnreliable`, `notes`, `sets`

Write the read **against the goal**: say whether the session served it, and where the block sits
relative to it. Don't restate the goal back at him — use it as the yardstick, not the content.

Write the read (and, usually, the focus tag) in one call: `lifting_session_save` with the session's
`id`, `interpretation`, and `focus` (one of `push`, `pull`, `upper`, `lower`, `full`, `accessory`,
`other`). For example, an `interpretation` of "A quiet accessory day — light dumbbell and cable
work, clean 10s throughout. The pallof press edged a small PR, so anti-rotation strength is trending
up. Hold the loads here; let form stay crisp before adding weight." with `focus: "upper"`. It
returns the full session.

Write **only** your fields (`interpretation`, `focus`) — latest-wins, overwrite freely on
re-analysis. An unknown `focus` is refused. **Do NOT write `sessionNotes` or `quality`** — those are
Curtis's (he sets them in the web). The tool accepts them, so the restraint is yours: never send
them.

## Honesty — read the notes, quote the numbers

**Two note sources — read BOTH, cite them distinctly, never conflate:**
- `annotation.sessionNotes` — **Curtis's** session-level context ("backed off RDLs, they felt like I
  was loading my back"). May be null.
- `exercises[].notes` — **Hevy's per-exercise notes**, read-only, ingested from the log ("Now with
  dumbbells", "Load next time", "15lbs kettle bell"). Real signal — implement changes and intent —
  and now visible to Curtis in the detail view. When you cite one, **name its source** ("per the Hevy
  exercise note"); never attribute it vaguely to "the note" or fold it into Curtis's session notes.

Let the notes override the raw reading:
- A load that **dropped** is often not a regression — a **gym/machine change** (a different pushdown
  cable is harder), a **form correction** (lighter, done right), a **new implement** (kettlebell →
  dumbbell), or a deliberate deload. If a note says so, say so — never call it a loss.
- A **debut** movement shows no PR even at a high number (it's just setting its baseline).

**Quote Hevy's numbers — never a remembered figure.** The module's signature is *the numbers are
Hevy's*. Every e1RM / tonnage / top-set in your prose must come from `derived` or the `points` of
`lifting_lift`, not from memory or an eyeballed estimate — reason and write in lb (`kg × 2.2046`,
whole), but the source number is Hevy's. A prose figure that doesn't trace to the computed value is
an integrity leak, even when directionally right.

**Cite `topSetKg` vs `e1rmKg` deliberately.** `lifting_lift`'s `points` carry both. When you cite a
number, pick the one that carries the claim: cite **`topSetKg`** for "what he actually lifted" (the
heaviest working load), and **`e1rmKg`** for strength *trajectory* across sessions (it normalizes
rep-count differences). On a session of straight same-rep sets the two move together and either reads
fine; when rep ranges vary across sessions, trust `e1rmKg` for the trend and don't read a lower top
set as a regression.

**Whole-lb rounding can hide small progress.** Whole pounds mean a real e1RM creep under ~1 kg can
round to the same lb and read as "flat." For trajectory, compare the underlying `e1rmKg` across
`lifting_lift`'s `points`; you may note a sub-pound gain in words ("up a touch, under a pound") —
just never print raw kg or a decimal in the prose.

## Reading the data (real shapes)

- **List reads are wrapped; single reads are NOT.** `lifting_sessions` without `id` returns a page —
  `{items, count, limit, offset, goal}` (iterate `items`). The single reads return the object
  **directly, with no `items`**:
  - `lifting_sessions` with `id` → the session itself (`exercises`, `derived`, `annotation`, `goal`, …).
  - `lifting_lift` with `templateId` (an exercise's `exerciseTemplateId`) →
    `{templateId, title, points}`; each point is `{sessionId, startedAt, e1rmKg, topSetKg}`, oldest →
    newest (kg; `e1rmKg` is null for bodyweight lifts). Read `points` — there is no `items` here.
    Converting each point's `e1rmKg` to lb gives the e1RM per session in Curtis's units.
- **Other filters.** `lifting_sessions` also takes `focus` and a `startedAt` range: `from`/`to`, an
  ISO date or datetime, where a bare date means midnight UTC (so `to` a bare date leaves that day
  out). For a Chicago day, widen the range by a day each side and keep the sessions whose Chicago
  date matches.
- **PRs.** `derived.prs` lists PR *flags* — a lift that beats both its top weight and its best e1RM
  produces two entries (`kind: "weight"` and `"e1rm"`). Count **distinct lifts** for "how many PRs".
  In the sets, `pr: true` marks the set that achieved it.
- **Not everything is a barbell.** `weightKg` is **null** for a true bodyweight move (read `reps`),
  and may be **`0`** for a movement logged with no added load (a weighted hyperextension done
  bodyweight) — read `0` as bodyweight, not a real zero. The e1RM formula skips both cases, so
  `e1rmKg` is null and no spurious "0 lb" appears. A **timed/cardio** set has only `durationSeconds`
  (or `distanceMeters`), no weight/reps (`e1rmKg` null there too). `rpe` is always null.
  `e1rmUnreliable: true` means the best set was high-rep (>12) — treat that e1RM as soft.
- **Dumbbell weights are logged as total weight moved**, per Hevy's own guidance. A two-dumbbell
  exercise logged at 40 lb means two 20s, not two 40s. Single-implement movements (suitcase hold,
  single-arm rows) are the actual weight of the one implement. Never re-derive per-hand loads from a
  logged number without checking whether the movement is one implement or two.
- Instants (`startedAt`) are ISO strings; `focus`/`interpretation` are null until you write them.

## Catch up from Hevy

`lifting_pull` ingests recent workouts (recovers a missed webhook) and is safe to repeat: `pages` of
Hevy's history to scan, newest first — default 1, at most 50 for a deeper sweep (it stops at the
last page of history). It returns `scanned`, `ingested` and `pages`.

New workouts normally arrive by webhook; `lifting_pull` is the manual recovery lever. After a pull,
the new sessions show up in the queue (`lifting_sessions` with `interpreted: false`) for you to read.

A session that shouldn't be in the journal (a duplicate, a test) is hidden with `remove`,
`kind: "lifting_session"` and its `id` — only on Curtis's word. It's a soft delete, never an erase.

## The other health skills

A session doesn't happen in a vacuum. Context for an interpretation often lives in the
siblings:

- **manage-rides** — the riding record. Whenever the goal statement points at the bike (read
  the goal — it often does), a heavy riding week is training context: why a lift was flat,
  why a lighter session makes sense. Check it before reading a low-energy session as regression.
- **manage-macros / manage-weight** — fueling and body weight. A sustained deficit or a moving
  weight trend is context for stalled numbers, and bodyweight movements read differently as the
  bodyweight changes.
- **manage-vitals** — the daily measurements off the watch (sleep, resting heart rate, HRV,
  blood oxygen). Measurements only, never Garmin's scores. Useful context for a flat session,
  a hard week, or a body that is not recovering — but read it as data, not a verdict.
- **manage-health** — the unified daily/weekly view; the fastest way to see a week of training +
  eating + weight at once before you interpret.
