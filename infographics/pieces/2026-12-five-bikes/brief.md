# Five months, five bikes

**Status: RENDERED 2026-12-31. Approved by Curtis.**

## Question

What did I do on bikes in the second half of 2026?

## Who sees it

**Shareable:** Curtis's Instagram story. It must not show a map, a place or trail name, a start
time, body weight or heart rate. It shows dates of single rides only on the highlights image.

## Formats

- `tall` (1080 × 1920), still, **six images** posted in order.
- Nothing that matters goes in the top 250 px or the bottom 340 px, where Instagram draws its own
  controls. Background only.
- `post` (1080 × 1440), still, the same six images for an Instagram post, which crops to 3:4. Added
  31 Dec, when Curtis found the `tall` ones cut off in the app.

## Data

- **Modules:** rides, garage.
- **Endpoints:** `GET /api/rides` (cycling), `GET /api/garage/rides`, `GET /api/garage/bikes`.
- **Window:** 28 Jul (the first recorded ride) to 31 Dec 2026. It includes the last day on purpose:
  freeze the snapshot after any ride that day has synced.
- **Left out:** two elliptical sessions. The two drives recorded on 26 Sep and 7 Nov were cut on
  their ride pages, so those rides count with the riding only. No ride is over 30 mph.

As counted on 31 Dec, before any ride that day: 93 recordings, 92 rides, 79 ride days, 781.3 mi,
124.3 h, 43,360 ft.

| Bike | On the images | Rides | Miles | Hours | Ascent |
|---|---|---|---|---|---|
| Checkpoint ALR4 | Checkpoint | 31 | 270.6 | 28.6 | 11,056 ft |
| Neuron 6 | Neuron | 33 | 267.2 | 44.2 | 15,928 ft |
| Roscoe 8 | Roscoe | 15 | 169.8 | 25.9 | 10,279 ft |
| Model C | Model C | 10 | 54.2 | 17.5 | 4,469 ft |
| Heinz | **Fit 57** | 3 | 19.5 | 8.1 | 1,627 ft |

- All 23 Monday-start weeks have riding, on at least two days each. The last week is not over.
- December is the biggest month in rides, miles, hours and ascent.

**What the data cannot support:**

- **"Hours riding".** BMX sessions have no pauses taken out, so 25.6 of the hours include standing
  at the park. The images say "hours out".
- **An exact climb.** The ascent sensor is unreliable, and 6,096 ft of it is from BMX sessions. The
  images round it and say "about". No single-ride climbing record is shown.
- **When a bike was bought.** The data has only its first recorded ride.

## Derived figures

- **Rides:** recordings on the same bike less than a minute apart count as one ride. This joins the
  two recordings of 30 Dec and nothing else.
- **Everests:** total ascent ÷ 29,032 ft, to one decimal.
- **Share of miles / share of time, BMX:** the Model C and Fit 57 together, over all bikes.
- **Ribs bruised (3) and helmets retired (1):** Curtis's own count, told in chat on 31 Dec. Typed into
  `Piece.tsx`; no module records them.
- Totals by bike, week and month are sums of the rides' own distance, moving time and ascent.

## Design

The dark look of the earlier pieces: same background, type and teal accent. **Colour is the bike,
taken from its real paint**, for this series only; the kit's bike colours do not change. Every
colour is also labelled by name.

From Curtis's photos (`paint.ts`), a main colour and a thin edge in a second one:

| Bike | Main | Edge |
|---|---|---|
| Checkpoint | sage green | gum sidewalls |
| Neuron | ice blue | slate rear triangle |
| Roscoe | bright red | tan sidewalls and grips |
| Model C | chrome, drawn as reflections across a tube | grey tyres |
| Fit 57 | deep candy red, drawn as a fade (see-through paint) | smoky pink grips |

1. **Cover.** "Five months, five bikes". 781 miles, 92 rides, 79 days. Five stripes, one per bike.
2. **The bikes.** One bar per bike, as long as its miles, with rides and hours beside it. The
   detail: BMX was 9% of the miles and 21% of the time.
3. **Every week.** 23 bars of miles, stacked by bike. "Not one week off."
4. **The climb.** "~43,000 feet up", "About 1.5 Everests". The total drawn as a mountain against Everest's height, banded by bike.
   Only height carries the number.
5. **December.** Miles per month, December picked out: the biggest month in every total.
6. **Highlights.** Longest ride (27.3 mi, Checkpoint, 18 Oct), longest session (4.9 h, Fit 57,
   19 Dec), biggest week (73.3 mi, week of 12 Oct). Closes the series with
   "Ribs bruised: 3 · Helmets retired: 1, not trying to beat these".

## Open questions

None.

## Rendered

**2026-12-31**, from the snapshot frozen that day, read from https://justmy.website. The last ride in it
is 30 Dec; if Curtis rides on the 31st, refresh and render again.

```bash
npm run data -- five-bikes --refresh
npm run still -- five-bikes-1-cover-tall    # or -post; and 2-bikes, 3-weeks, 4-climb, 5-december, 6-highlights
```
