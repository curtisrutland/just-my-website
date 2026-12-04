---
name: manage-vitals
description: >-
  Read Curtis's daily body measurements in justmy.website (sleep, resting heart rate, HRV, blood
  oxygen, respiration, steps — collected off his Garmin watch). Use whenever Curtis asks how he
  slept, how his resting heart rate or HRV is trending, whether he's recovering, or wants daily
  health context alongside training or eating. Reads through the justmy.website connector.
  Read-only: these numbers come off a wrist, and this skill deliberately cannot write them.
---

# manage-vitals

Curtis's daily measurements, pushed in by a Garmin daemon on his own hardware. The signature:
**measurements, not verdicts.**

## The one thing to understand first

Garmin's watch produces two very different kinds of number, and this module keeps only one of them.

**Measurements** — what a sensor actually recorded: sleep duration, resting heart rate, HRV in
milliseconds, blood oxygen, respiration rate, steps, floors. These are here.

**Verdicts** — what Garmin's models *decided*: training readiness, Body Battery, stress level,
VO2max, FTP, race predictions, fitness age, sleep score. **These are not here, and that is
deliberate.** On Curtis's account they were also demonstrably junk: VO2max never populates (it needs
running or road cycling; he rides MTB), and the API returned two contradictory FTP figures — 352 W
and 565 W — one of them openly derived from his body weight, for a bike with no power meter.

So: **never reconstruct a readiness score, a recovery grade, or a "you should train hard today"
verdict from these numbers.** Report what was measured and how it's trending. If Curtis wants a
judgment, he'll make it — and he has more context than the numbers do.

Nothing types a measurement in, from anywhere: the only writer is the daemon, because a
hand-entered HRV would be a fiction.

## Where the data comes from: the justmy.website connector

Every read goes through the **justmy.website connector** in claude.ai: its tools are named
`vitals_summary` and `vitals_days`, plus `vitals_reprocess` and `remove` for the rare correction
(claude.ai may show them with a prefix). This skill has no code to run and needs no network access
of its own.

- **If those tools aren't available**, the connector is off or disconnected in this chat. Say so and
  ask Curtis to turn it on (or reconnect it under Settings → Connectors). Never answer from memory or
  guess a number.
- **A tool that says "not granted the … scope"** means the connection predates that permission
  (`vitals:read`, or `vitals:write` for a correction): Curtis reconnects the connector and approves
  it again.
- **If a call fails without a result**, it is safe to make it once more — every call here reads, or
  re-derives the same day, or hides an already-hidden one. If it still fails, say it didn't go
  through.
- Each tool's description says its units. Trust the description over this file.

Dates are `YYYY-MM-DD` in Curtis's local timezone (America/Chicago). **Today** is `day.date` in
`macros_day` called with no date, the same anchor manage-health uses — never a date from the
conversation or a clock of your own. You only need it when Curtis names a day relative to today
("last night", "Tuesday"); the main read anchors itself on the latest day with data.

## The main read

Open with `vitals_summary` (`window` in days, default 30; `end` defaults to the latest day with
data) when asked "how am I doing". It returns `from` and `to` (the window's days), three trends —
`restingHeartRate`, `hrvLastNightMs`, `sleepTotalSeconds`, each `{current, currentAvg, deltaPerWeek,
series}` — and `gaps`.

**Lead with `currentAvg` and `deltaPerWeek`, not `current`.** A single night's HRV or a single
morning's resting HR is noise — the same lesson the weight module encodes by leading with the
rolling average. A one-day move is not a trend and should not be reported as one.

`deltaPerWeek` compares this week's 7-day average to last week's. State it plainly and without a
verdict: "resting HR is averaging 46, down about a beat from last week" — **not** "your recovery is
improving."

If `to` is earlier than today, the latest days haven't synced yet: say the numbers run through `to`.

## Reading days

| To… | Call |
|---|---|
| read one day | `vitals_days` with `date` — the day, or "Not found" = no row for that day |
| read a run of days | `vitals_days` with no `date` — a page, newest first, optionally between `from` and `to` (`limit` default 20, max 100, e.g. `limit: 14` for two weeks; `offset`) |

Each day carries every measurement under `measuredOn`: `sleepTotalSeconds`, `sleepDeepSeconds`,
`sleepLightSeconds`, `sleepRemSeconds`, `sleepAwakeSeconds`, `napSeconds`, `sleepStartAt`,
`sleepEndAt`, `sleepSpo2Avg`, `sleepSpo2Low`, `sleepRespirationAvg`, `hrvLastNightMs`,
`hrvLastNight5MinHighMs`, `restingHeartRate`, `minHeartRate`, `maxHeartRate`, `spo2Avg`, `spo2Low`,
`respirationWakingAvg`, `respirationLow`, `respirationHigh`, `steps`, `floorsAscended`,
`intensityMinutesModerate`, `intensityMinutesVigorous`. `sleepStartAt` / `sleepEndAt` say which
night a day's sleep is.

**`null` means NOT MEASURED — never render it as 0.** The watch comes off, a night goes
unrecorded, a device doesn't sync. "No sleep data for Tuesday" is the honest sentence; "0 hours of
sleep" is a lie the data never told.

Durations are **seconds**, HRV is **milliseconds**, SpO₂ is a percent, respiration is breaths/min.
Say a duration as hours and minutes, **truncated** to the whole minute: 22,560 s is "6h 16m"
(minutes in two digits after the hours, "6h 05m"), and under an hour just minutes ("48m"). A `null` duration stays "not measured".

### Sleep stages need a caveat when you cite them

`sleepDeepSeconds` / `sleepRemSeconds` / `sleepLightSeconds` / `sleepAwakeSeconds` are **Garmin's
classification** of the night from movement and heart rate — not a direct measurement, and worth
naming as such when you quote them ("Garmin scored it as 54 min of deep"). They're kept because
they're self-describing durations; Garmin's *grading* of the night is not stored at all. The stages
may not sum exactly to `sleepTotalSeconds` — that's Garmin's inconsistency, preserved rather than
smoothed over, so don't "fix" it in prose.

## Gaps are facts, not failures

`gaps` in `vitals_summary` lists `{date, reason}`, and the reason distinguishes `"no_row"` (nothing
was ever pushed for that day) from `"no_measurements"` (a record exists but nothing was recorded).
Report either as a plain observation. Never frame a gap as a lapse, a broken streak, or a compliance
percentage — Curtis is not being graded on wearing a watch.

## Corrections

There is **no way to edit a measurement**, on purpose. If a day looks wrong:

| To… | Call |
|---|---|
| re-derive the day from the stored raw Garmin payload | `vitals_reprocess` with `date` — returns the rebuilt day, or "Not found" if no payload is stored |
| hide a genuinely junk day (the daemon can re-push it) | `remove` with `kind: "vitals_day"` and the **date** as `id` — a soft delete |

`vitals_reprocess` is for when the parser has been fixed — not for changing a number you don't like.
`remove` is the one tool claude.ai treats as destructive, so it may ask Curtis to approve the call.

## The other health skills

A day's measurements don't mean much alone. Context usually lives in the siblings:

- **manage-lifting / manage-rides** — training load. A hard ride or a heavy session is the obvious
  reason last night's HRV dropped or resting HR sat high; check before reading anything into it.
- **manage-macros / manage-weight** — fuelling and body weight. A sustained deficit shows up in
  resting HR and sleep.
- **manage-health** — the unified daily/weekly view; the fastest way to see training, eating,
  weight and vitals for a week at once.
