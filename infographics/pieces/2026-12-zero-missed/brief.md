# 180 days, zero missed

**Status: RENDERED 2026-12-31. Approved by Curtis.** He agreed the three images in chat, so there was no
separate brief review.

## Question

What did showing up every single day do?

## Who sees it

**Shareable:** Curtis's Instagram story. **Real weights are shown** (Curtis, 2026-12-31). No foods,
calories, sleep, heart rate or notes.

## Formats

- `tall` (1080 × 1920), still, **three images** posted in order, inside Instagram's safe area.
- `post` (1080 × 1440), still, the same three images for an Instagram post, which crops to 3:4. Added
  31 Dec, when Curtis found the `tall` ones cut off in the app.

## Data

- **Modules:** weight, macros.
- **Endpoints:** `GET /api/weight/entries`, `GET /api/weight/rollup`, `GET /api/macros/range`.
- **Window:** the first weigh-in, 5 Jul 2026, to 31 Dec 2026. It includes the last day on purpose:
  that day's weigh-in is done, and the food log only has to have been used, not finished.

**Found on 2026-12-31:** 180 days, 180 weigh-ins, 180 days with food logged. No gap in either. One
weigh-in (11 Dec) was entered the next day from memory because the original did not save.

**Looked at and left out:** foods and protein, and the bikes (Curtis wants this one pointed);
resting heart rate, HRV and sleep (flat); lifting (none since 28 Sep).

## Derived figures

- **Went up / down / same:** each day's weigh-in against the day before's, 179 comparisons.
- **Down 61 pounds:** the weight module's 7-day average on the last day minus its average on 11 Jul,
  the first day it covers a full week. The same definition as "The descent".

## Design

The five-bikes story page, moved into the kit (`src/kit/story.tsx`) because a second piece needs it.
Teal is the scale, amber is the food log.

1. **180 days. Zero missed.** One square per day, half teal and half amber. "On the scale and in the
   food log, every single day."
2. **The scale went up 71 times.** One bar per day, up or down from the day before. Up is bright.
   "I logged those too."
3. **Down 61 pounds.** The 7-day average as a long downhill, 285 to 224 lb, with the raw weigh-ins as
   dots. "Including the 71 days it went the wrong way."

## Open questions

None.

## Rendered

**2026-12-31**, from the snapshot frozen that day, read from https://justmy.website.

```bash
npm run data -- zero-missed --refresh
npm run still -- zero-missed-1-streak-tall    # or -post; and 2-ups, 3-down
```
