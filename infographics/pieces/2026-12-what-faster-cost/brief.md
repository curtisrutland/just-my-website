# What faster cost

**Status: RENDERED 2026-12-30. Approved by Curtis.** He asked for the picture directly and left the
content open ("whatever you think is worth including"), so it was built without a separate brief
review, and he approved the brief and the render together.

## Question

Wednesday was quicker than Sunday on the big San Gabriel trails. What did it cost in heart rate?

## Who sees it

Private for now. It shows heart rate, dates and trail names. It has no map and no location.

## Formats

- `poster`, still.

## Data

- **Modules:** rides, trails, garage.
- **Endpoints:** `GET /api/rides`, `GET /api/rides/{id}/fit` (full-resolution heart rate and
  speed), `GET /api/trails/passes`, `GET /api/garage/rides`, `GET /api/garage/bikes`.
- **Window:** two rides, 27 and 30 Dec 2026. It includes today (30 Dec) on purpose: the ride is
  finished and uploaded, and it is the subject.
- **Left out:** the connectors (too short for a mean heart rate), reverse passes, and Wednesday's
  first 0.5 mi, a separate recording with no heart rate.

## Derived figures

- **Heart rate on a trail:** the mean over the samples between the pass's start and end where the
  bike was rolling (0.5 m/s or more), each weighted by the time to the next sample (5 s at most).
- **Stood still:** the pass's moving time minus its rolling time. Shown where it is 10 s or more on
  either day, because it inflates that lap's time.
- **Faster / slower:** the difference between the two passes' own times (`movingSeconds`), whole
  seconds.
- **Above 162 bpm:** the watch's zone 5 and above, from each ride's own histogram.

## Design

Colour is the bike, as in the other pieces: Sunday is the Neuron 6 (blue), Wednesday the Roscoe 8
(green).

1. **Title** and one sentence with the answer.
2. **The two rides side by side:** miles, riding time, average heart rate, minutes above 162 bpm.
3. **Heart rate across each ride,** one strip per day on a shared clock and scale, the part above
   162 bpm picked out. Marks the chews on both days and Wednesday's peak.
4. **First time through each trail:** one row per trail, Sunday's heart rate joined to
   Wednesday's, with both times and the difference.
5. **Shark Fighter, four times:** time against heart rate for all four laps, the cleanest
   comparison of the two days (almost no standing still in any of them).
6. **Loop two against loop one, Wednesday:** time and heart rate for every trail ridden twice with
   under 10 s of standing still in both laps, in riding order. (A first draft showed only four
   trails, all slower, which hid that the first two held.)
7. **Small print:** what differed between the days, so nobody reads this as a trend.

## Open questions

None.

## Rendered

**2026-12-30**, from the snapshot frozen that day, read from https://justmy.website.

```bash
npm run data -- what-faster-cost
npm run still -- what-faster-cost-poster    # out/2026-12-what-faster-cost/, 5400 × 7200
```
