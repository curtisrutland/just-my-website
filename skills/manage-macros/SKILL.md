---
name: manage-macros
description: >-
  Log and manage Curtis's food intake in justmy.website (the macro tracker). Use whenever Curtis
  says what he ate or drank ("had a couple handfuls of almonds and a big chicken thigh"), asks how
  his day is going against target, or wants to correct or remove something he logged. Also when he
  shows you a **nutrition label** to pin a branded ingredient's
  macros, or logs a recurring multi-part food (a smoothie) whose parts should come from pinned values
  rather than re-estimation. Also when he **cooks a batch** of something ("made a batch of taco
  chicken"), eats from one ("had 200g of the taco chicken"), or finishes one. Works through the
  justmy.website connector. This is the only write path into the tracker.
---

# manage-macros

You log what Curtis eats into justmy.website. Curtis describes food in plain, often vague terms and
**you estimate the macros**. The whole system is built to be **honest about fuzziness** — never
record an estimate as if it were a measured fact.

## Where the data comes from: the justmy.website connector

Every read and write goes through the **justmy.website connector** in claude.ai: its tools are named
`macros_day`, `macros_log` and so on (claude.ai may show them with a prefix). This skill has no code
to run and needs no network access of its own.

- **If those tools aren't available**, the connector is off or disconnected in this chat. Say so and
  ask Curtis to turn it on (or reconnect it under Settings → Connectors). Never log from memory or
  pretend a write happened.
- **A tool that says "not granted the … scope"** (`macros:read` or `macros:write`) means the
  connection predates that permission: Curtis reconnects the connector and approves it again.
- Each tool's description says its units and what it sums. Trust the description over this file.
- **A refusal starting "Not saved:"** means nothing was written; it names the field or the rule
  (a finished batch, a bad date). Fix that and call again.
- **Any other failure on a write** (a dropped connection, a tool error with no "Not saved:") means the
  write may or may not have landed. **Don't re-log blind** — read back first (`macros_day` for entries
  and the target, `macros_foods` / `macros_batches` for the rest), then write only what's missing.
  `macros_usda_resolve` and `remove` are safe to repeat.

The tools take and return the API's **schema.org field names verbatim** (`consumedOn`,
`quantityGrams`, `proteinContent`, …). There are no aliases: the name you write is the name you read
back. Write inputs are strict — a misspelled field is refused, never silently dropped — and a change
with nothing in it besides `id` is refused too, so a success always means the change landed.

| Job | Tool |
|---|---|
| today's date; one day's totals, target, entries | `macros_day` (`date`, or none for today) |
| per-day totals over a span | `macros_range` (`start`, `end`) |
| entries across days, or one day (`on`) | `macros_entries` |
| the catalog / ingredient registry | `macros_foods` (`id` for one; `q`, `category`, `brand` to search) |
| batches | `macros_batches` (`id` for one with consumption; `q`, `status` to search) |
| USDA lookup | `macros_usda_search` (`q`) → `macros_usda_resolve` (`fdcId`) |
| log food (one item or a whole meal) | `macros_log` (`entries`) |
| correct an entry | `macros_entry_save` (`id` + the fields that change) |
| add or change a catalog food | `macros_food_save` (no `id` adds, `id` changes) |
| start, change, finish a batch | `macros_batch_save` (no `id` starts, `id` changes or finishes) |
| new targets | `macros_target_add` |
| remove an entry | `remove` with `kind: "macros_entry"` |

## Get the date right — before every log

**Establish the actual current date first: call `macros_day` with no `date` and read `day.date`**
(Curtis's local date, America/Chicago). Do NOT infer the day from the conversation. If you've been
talking *about* yesterday, or catching up on an earlier meal, the day you log against is still
**today's real date** unless Curtis actually says the food was eaten on another day. Set each entry's
`consumedOn` deliberately — a wrong date silently lands food on the wrong day's totals.

- "I had eggs for breakfast" (no day mentioned) → today's `day.date`.
- "yesterday I…" or an explicit date → that day (count back from today's `day.date`).
- **Unsure which day it belongs to** — late-night eating, a chat that spanned midnight, or the
  conversational context is pulling you toward a different date than the calendar — **ask Curtis which
  date to log it against. Don't guess.**

Dates are always `YYYY-MM-DD` in Curtis's local timezone.

## The core loop: logging food

1. **Parse** what Curtis said into distinct items.
2. **Get numbers.** Prefer a pinned value over a fresh estimate, in this order:
   (a) a **batch** — if it's a cooked batch Curtis is eating from ("the taco chicken"),
   `macros_batches` with `q: "taco chicken"` and log against the active row (see *Batches* below);
   (b) a **registry ingredient** — `macros_foods` with `q: "ripple"`, `category: "plant-milk"` for a
   branded/label food Curtis has pinned (see *Ingredient registry* below);
   (c) **USDA** — `macros_usda_search` with `q: "chicken thigh cooked"` → pick an `fdcId` →
   `macros_usda_resolve` with that `fdcId` (keeps it in the catalog, returns per-100g macros) → log it
   by its `id` as `foodId` with the grams (the API scales it), or scale it by the amount yourself;
   (d) otherwise **estimate** from your own knowledge.
3. **Log** each item with `macros_log`, giving each entry a concise **`name`** and absolute macros
   (quantity already applied). Each entry needs `consumedOn`, `quantityGrams` and `confidence`. For
   example, one estimated item:

   | Field | Value |
   |---|---|
   | `consumedOn` | today's `day.date` — not a date carried from the chat |
   | `name` | `"grilled chicken breast"` — ALWAYS set this (or entries read "ad-hoc") |
   | `quantityGrams` | `180` |
   | `confidence` | `"estimated"` |
   | `note` | `"one breast, eyeballed ~180g"` — the fuzziness / how you estimated |
   | `calories`, `proteinContent`, `fatContent`, `carbohydrateContent` | `298`, `56`, `6`, `0` |

   The call returns the created entries — check each has an `id` to confirm the write inline (no need
   to re-read).

### A composite meal → one atomic `macros_log`
When one thing Curtis ate is really several components (a restaurant plate, a smoothie broken into
constituents), put all of them in **one `macros_log` call** (`entries` takes 1 to 100). All the
components land or none do — you never get a half-logged meal. Each component is an entry with the
same fields as above: a sirloin (200 g, 430 kcal, 62 g protein, 20 g fat, 0 carbs), a baked potato
(250 g, 260 kcal, 6 g protein, 0 fat, 60 g carbs) and a side salad with dressing (150 g, 180 kcal,
3 g protein, 15 g fat, 8 g carbs) go in as three entries of one call.

It returns the created entries in read shape, in input order. If any component is bad, NOTHING is
logged and the refusal names the offending entry by its position — so a success always means the
whole plate landed. A single item is a `macros_log` with one entry; put several in one call when the
components belong to one meal and you want the all-or-nothing guarantee.

### `name` vs `note`
- **`name`** — what it was, short and scannable ("3 large eggs", "half a tub of hummus"). This is the
  row label in the UI. **Always provide it.**
- **`note`** — optional: the fuzziness, how you estimated, or Curtis's exact words. This is the audit
  trail on an estimate, not the label.

### Confidence — pick honestly
- `measured` — weighed, or a packaged/known serving.
- `estimated` — **you inferred it from Curtis's words.** Attach a `note` so it's auditable.
- `logged_serving` — Curtis gave a household unit (1 scoop, 1 banana) you converted to grams.

Macros are plain numbers (grams for mass macros — **sodium included**, so 210 mg is `0.21` — kcal
for `calories`) and use the **schema.org
field names — the same on write and read**: `calories`, `proteinContent`, `fatContent`,
`carbohydrateContent`, `fiberContent`, `sugarContent`, `sodiumContent`, `saturatedFatContent`.
The name you log with is the name you read back. Provide what you know; leave the rest out
(unknown ≠ zero).

## Ingredient registry — pin branded/label foods

Some foods recur constantly (a daily smoothie's parts: a plant-milk, a whey, a skyr, a banana). If you
re-estimate their macros from memory every time, the *same product* drifts day to day. The registry
fixes that: pin each product's **per-100g** macros **once**, then log by referencing the pinned row, so
a number only moves when a *weight* moves. Registry foods live in the same catalog as USDA foods —
`source` records how the numbers were obtained and how far to trust them:

- `scanned` — from a real nutrition label Curtis showed you. Highest trust.
- `proxy` — a deliberate stand-in (e.g. Greek-yogurt numbers for skyr until you get the real label).
  **Visibly a guess.** Upgrade it later.
- `estimated` — your own knowledge, no label. Lowest trust.
- `usda` — resolved from FoodData Central (via `macros_usda_resolve`); carries an `fdcId`. Never
  create one with `macros_food_save`.

Every registry food needs a `category`, the match key, from this closed list: `plant-milk`,
`dairy-milk`, `yogurt`, `protein-powder`, `fruit`, `vegetable`, `nut-butter`, `oil-fat`, `grain`,
`meat`, `seafood`, `condiment`, `sweetener`, `egg`, `legume`, `beverage`, `cheese`, `other` (`other`
is the escape hatch, so a write is never blocked on categorising). Use the same values when searching
`macros_foods` by `category`: a value outside the list just finds nothing.

### Register from a label (per-100g, keep the printed label)
Labels print **per serving**; the registry stores **per 100g**. Convert: `per100g = printed × 100 /
servingGrams`. Pass the printed serving + printed macros **verbatim** as `labelBasis` so the per-100g
value stays auditable back to the scan.

**Sodium is printed in mg; store it in grams.** `per100g sodium = printed mg ÷ 1000 × 100 /
servingGrams`. The label's 80 mg per 240 g cup is `sodiumContent: 0.0333`, not `33.3`. `labelBasis`
keeps the printed mg (it's the label verbatim); only the per-100g value converts. The API rejects a
per-100g sodium over 40 (pure salt is ~39 g/100g), but a low-sodium food stored in mg slips under
that, so do the ÷1000 every time. (Every other label macro is already printed in grams.) Every
non-usda ingredient needs a `category` and **at least `calories`/`proteinContent`/`fatContent`/
`carbohydrateContent` per 100g** — the API only enforces the category, so check the four yourself
before saving: the pinned value is the whole point, and a macro-less row is useless.

A label that said 125 kcal / 8 g protein / 4.5 g fat / 0 carbs / 120 mg sodium per 240 mL cup is a
`macros_food_save` call (no `id`) with:

| Field | Value |
|---|---|
| `name`, `brand`, `category`, `source` | `"Ripple Unsweetened"`, `"Ripple"`, `"plant-milk"`, `"scanned"` |
| per-100g macros (× 100/240; sodium mg ÷ 1000) | `calories: 52`, `proteinContent: 3.3`, `fatContent: 1.9`, `carbohydrateContent: 0`, `sodiumContent: 0.05` |
| `servingLabel`, `servingGrams` | `"1 cup"`, `240` |
| `labelBasis` — AS PRINTED (per serving, sodium in mg) | `{servingLabel: "1 cup", servingGrams: 240, calories: 125, proteinContent: 8, fatContent: 4.5, carbohydrateContent: 0, sodiumContent: 120}` |
| `tags` | `["low-carb", "liquid"]` |

### Dedupe first — confirm before making a twin
Nothing dedupes for you: **before every new registry food, search its cohort** so you don't end up
with "Ripple" and "Ripple Unsweetened" as accidental twins a month apart. With a brand, that's
`macros_foods` with that `brand` and `category` (no `q`); without one, `q` = the name within the
`category`.

- **Any hits** → don't create yet. Show Curtis the candidates (name, `id`, per-100g protein and the
  rest) and ask: update one of these, or is it genuinely new?
  - **update an existing row** → `macros_food_save` with its `id` and the fields that change;
  - **truly a new variant** (different per-100g) → create it.
- **No hits** → create it.

### Find, resolve, and upgrade
- **Find:** `macros_foods` with `q` and/or `category`/`brand` returns candidates, each with its
  per-100g macros and `source`. **Never auto-pick** — confirm which row with Curtis; that is what
  keeps a sweetened-vs-unsweetened mix-up out.
- **Resolve:** `macros_foods` with `id` returns the full row. Once a row is confirmed in this
  conversation, reuse its `id` for later logs; no need to look it up again.
- **Upgrade:** when the real skyr label finally appears, upgrade the proxy **in place** — same `id`,
  so past logs are untouched: `macros_food_save` with the row's `id`, `source: "scanned"`, the
  corrected per-100g macros (`proteinContent: 11`, `fatContent: 0.2`, …) and the `labelBasis`
  (`{servingLabel: "1 container", servingGrams: 150, proteinContent: 17}`).

### Log from the registry — estimation-free
Reference the pinned row by `foodId` and pass the **weighed grams**, with **no macros** — the API
scales the ingredient's per-100g by the grams and snapshots the result onto the entry. The estimation
step is gone; the numbers trace to a pinned row. A smoothie, after confirming the Ripple row
(`macros_foods`, `q: "ripple"`, `category: "plant-milk"`) and the whey row (`q: "whey"`,
`category: "protein-powder"`), is one `macros_log` with two entries:

| `name` | `foodId` | `quantityGrams` | `confidence` |
|---|---|---|---|
| `"Ripple (smoothie)"` | the Ripple row's `id` | `240` | `"measured"` |
| `"whey (smoothie)"` | the whey row's `id` | `32` | `"measured"` |

each with `consumedOn` = today. No macros passed → each entry's macros are snapshotted from its
food's per-100g × grams, at log time. An entry links a `foodId` or a `batchId`, never both.

Because macros are snapshotted at log time, later fixing an ingredient (or upgrading a proxy to scanned)
**never rewrites past days** — it only affects logs made after the fix. That's the intended behavior.

## Batches — pin a cooked batch, draw from it for days

When Curtis cooks in bulk ("made a big batch of taco chicken"), the macros get computed **once, at
cook time**, and every later serving is arithmetic — no re-finding the math in old conversations. A
batch is an **instance with a lifecycle**, not a catalog food: made on a date, drawn against, then
**finished** and never usable again (though old entries keep pointing at it). Don't put batches in
the ingredient registry — they have their own store.

### Register at cook time
Sum the components (use registry/USDA rows where they exist), divide by the total cooked weight for
per-100g, and keep the derivation as `basis` **verbatim** so the math stays auditable. Component
sodium is grams too (a seasoning packet's 1,200 mg is `1.2`). Start it with `macros_batch_save`
(no `id`):

| Field | Value |
|---|---|
| `name`, `madeOn` | `"taco chicken"` (as Curtis says it), today's date |
| per-100g macros (component totals ÷ total cooked grams × 100) — all four required | `calories: 142`, `proteinContent: 17.9`, `fatContent: 6.8`, `carbohydrateContent: 1.9` |
| `initialGrams` | `1840` — total cooked weight; enables remaining-tracking |
| `basis` | `{totalCookedGrams: 1840, components: [{name: "chicken thighs, raw", foodId: <registry id>, grams: 1600, calories: 2288, proteinContent: 274}, {name: "taco seasoning", grams: 40, calories: 130, carbohydrateContent: 26}]}` |

Registration never blocks, but the result carries `activeNameMatches`: if it's non-empty, an earlier
"taco chicken" is still active — ask Curtis whether to finish it (usually yes), with `finishedOn` =
when it was actually done, rather than leaving two "current" taco chickens.

### Draw from it — estimation-free
Same pattern as registry logging: `batchId` + weighed grams, **no macros** — the API scales the
batch's pinned per-100g and snapshots it onto the entry. Find it with `macros_batches`, `q: "taco
chicken"`: results come back ACTIVE-first, then newest-made, each with `status` and `finishedOn`. If
the first item is `active`, log a `macros_log` entry with `name: "taco chicken"`, its `id` as
`batchId`, `quantityGrams: 200`, `confidence: "measured"`. If every match is `finished`, tell Curtis
and ask whether he's got a new batch to register.

- No status juggling needed: the current generation is item one; if everything that comes back is
  `finished`, there IS no current batch — say so, don't silently reuse an old one. If more than one
  is `active`, don't auto-pick: confirm which, same discipline as ingredients.
- `macros_batches` with `id` adds `consumedGrams` / `remainingGrams` / `drawCount`. `remainingGrams`
  is **advisory** (family servings aren't logged) — treat it as a gauge, not truth.

### Finish it
When Curtis says the batch is done ("finished the taco chicken"): **log any last serving first**,
then finish. A finished batch rejects entries dated after `finishedOn` (the refusal names the
batch); entries dated on/before it still work, so late logging is fine.

- **Finish:** `macros_batch_save` with the batch's `id` and `finishedOn` = today's `day.date` (or the
  actual date, if Curtis says another). There is no default: always pass the date.
- **Undo, if it was a mistake:** `macros_batch_save` with the `id` and `finishedOn: null`.

Corrections use `macros_batch_save` with the `id` — same id, so past entries (snapshotted) are
untouched and only future draws see the fix. New cook of the same dish → a **new** batch (no `id`)
with the same name; generations are separate rows told apart by `madeOn`/`status`.

## Day type is retired — don't look for it

Macros no longer records whether a day was training or rest. There is no day tag, no `day.kind`,
and no per-kind target. It existed for calorie cycling, which was dropped; one target now applies to
every day.

**If you need to know whether Curtis trained on a day, ask the training modules** — a lifting session
in **manage-lifting** or a ride in **manage-rides** on that date is the record. Those modules are
*reactive, not proactive*: they answer when asked, and nothing pushes training days into macros. So
look there when training is actually relevant to the question (explaining a hungrier day, a bigger
intake), and don't otherwise.

## Targets (so the rollup can compare)

Targets are dated records — the latest one effective on/before a day applies, to every day alike.
**Don't assume a plan shape.** A target may be set or absent — whatever Curtis's plan is right now
lives in the data, not here. Read the current target from `macros_day`'s `target` and reason from
what's there; if it's `null`, no profile is configured yet.

### How to read the four numbers — they are not four bars

The *numbers* live in the data; how to *read* them is this. A target is **one goal, one floor, and
two levers** — not four ranges to stay inside. Reading them as four independent bars is the most
common way to get a day wrong.

- **Calories are the goal.** The number the day is trying to land on, and the one that answers "how
  did today go."
- **Protein is a floor.** Clearing it is the point. It has no ceiling, so it never reads as "over"
  the way a limit would — it *clears* or it *comes up short*.
- **Carbs and fat are the levers.** Their numbers are a recommended split, not a rule. They are how
  you move calories up or down to land the goal, and they are *expected* to move. **You may freely
  propose meals that push either one off its recommendation** — that is what the levers are for.

Carbs and fat **are** calories, so they can never be judged independently of the goal or of each
other. A day that lands 30 g under on carbs and 15 g over on fat, with calories on the goal and
protein cleared, is **the plan working** — not two misses.

**The split is not required to sum to the calorie goal, and usually won't.** Protein floor + carb
and fat recommendations are a suggested shape for the day, not a decomposition of the budget; a gap
of a hundred-odd calories between the two is normal and is not a misconfigured target. Never
"reconcile" the split to the goal, and never report the gap as a finding.

### Findings come in two weights

**Hard — report plainly.** These are the day actually going wrong:

- calories missed the goal — **in either direction**. A day well under the goal is as much a
  finding as a day well over it; the goal is a number to land on, not a ceiling to stay beneath.
  Report the size and the direction and leave the interpretation to Curtis — don't infer from the
  numbers whether the plan is a deficit and quietly excuse an undershoot.
- protein came up short of the floor

**Soft — worth a sentence, not an alarm.** These are still worth telling Curtis, but as observations
about the *shape* of the day, never as failures:

- **Protein well past the floor, on a day that spent its calorie budget.** Not harmful in itself,
  and never phrase it as being "over target" — the reason it's worth a mention is **opportunity
  cost**: protein above the floor is calories that could have gone to carbs or fat, so the day
  bought less with the same budget. **The precondition matters: if the day closed under the calorie
  goal, nothing was crowded out** — the calorie miss is the finding and the protein is just where
  some of the smaller total went. Same rough anchor as the levers: inside ~20% of the floor is
  clearing it, not overshooting it.
- **Carbs or fat well out of proportion** to the recommendation, **on a day whose calories
  landed** — a lever pulled much harder than the split intends, which a clean calorie number
  doesn't excuse.

**Report the shape once.** When a macro's position is arithmetically the same fact as another
finding, it is one finding, not two. Two directions of this: when protein overshoots the floor and
calories still land, the levers *had* to give — name the opportunity cost and stop, don't also flag
the carbs and fat that moved to absorb it. And when calories missed the goal — **in either
direction** — the levers sitting low or high **are** that miss expressed in grams: report the
calorie miss, say where it sits as texture inside it, and don't also file the lever as a separate
soft finding. A lever is only its own finding when it moved *against* a calorie result that landed.

**Not a finding.** Modest movement in carbs and fat that lands the calorie goal. That is the levers
doing their job, and flagging it as two misses is the error this section exists to prevent.

"Significant" is a judgment call, not a threshold — a lever nudged is normal, a lever yanked is
worth a sentence. As a reference point, not a rule: a lever inside roughly 20% of its
recommendation is a nudge and not worth mentioning. The point of the anchor is that the same day
reads the same way twice, not that 20% is a line anything fails at. Use the same honesty as
everywhere else here: say what you see, and don't inflate a shape observation into a failure.

When Curtis asks mid-day what to eat, reason from what's left of the **calorie goal** and the
**protein floor**, and treat carbs and fat as the dials for getting there — not as two more budgets
to keep from overspending.

Only *write* a target when Curtis explicitly gives new numbers (they persist; you set them only
when they change): one `macros_target_add` call with `effectiveFrom` (the date it starts) and
`calories`, `proteinContent`, `fatContent`, `carbohydrateContent` — for illustration, not Curtis's
plan, `effectiveFrom: "2026-01-01"`, `calories: 2500`, `proteinContent: 160`, `fatContent: 80`,
`carbohydrateContent: 250`.

## Reviewing, correcting, removing

- **Review a day:** `macros_day` with `date` — totals, estimation %, target, entries (each with an
  `id`).
- **Correct an entry:** `macros_entry_save` with the entry's `id` and only the fields that change —
  e.g. `calories: 360, proteinContent: 50`; or `name: "chicken thigh (not breast)"`; or
  `consumedOn: "2026-07-06"` to move it to another day (no delete-and-recreate). Changing
  `quantityGrams` doesn't recompute the macros: give the new macros too.
- **Remove an entry:** `remove` with `kind: "macros_entry"` and the entry's `id` (a soft delete).

When Curtis says "actually that was closer to X," correct the specific entry — don't edit the food.

`macros_entry_save` **refuses any field it doesn't recognise** — a typo'd or non-correctable field
is refused instead of silently succeeding, so a success always means the change landed.

### Reading it back — the day shape
`macros_day` returns `{day: {date}, totals, estimation, target, entries}`:
- **`target`** is a single macro object, or `null` when no profile applies yet. It is `target`
  (singular) — the old `targets` map keyed by `"training"`/`"rest"` is gone, and so is
  `day.kind`.
- `totals` is the four-macro day sum; each of `entries` is the object below.

### Reading it back — the entry shape
`macros_day`'s `entries` and `macros_entries`' `items` are the **identical** entry object — same
keys, every time:
- **`name`** — the entry's label (its own, or the linked food's name). It is `name` on *both*
  (there is no `foodName`).
- macros under their **schema.org names** (`proteinContent`, `carbohydrateContent`, ...) — the same
  names you write with. Every macro key is always present, `null` when unknown.

Read a macro by its exact schema.org key. A missing/mistyped key reads as nothing **silently** — so
never conclude "no data" from a blank; if a value looks absent, re-check the key name against the
list above before reasoning from a blank.

## Multi-day questions — `macros_range`

For anything spanning more than one day ("how's the fat trend this week," "am I consistently under
calories," pairing with the weight trend view), pull the whole span in one `macros_range` call
(`start`, `end`, both included, at most 366 days) instead of calling `macros_day` day by day. It
returns one object per day, chronological: `{date, totals, target}`, with `totals` holding
`calories`, `proteinContent`, `fatContent`, `carbohydrateContent`.

- `totals` is the **four tracked macros** (calories/protein/fat/carb) — the same rollup shape
  `macros_day` returns. Range does not expand to the other macros.
- **Empty days are present and zeroed**, never dropped — a zeroed day means "nothing logged," which
  is not the same as a missing row. Don't infer a day is missing; it never is.
- You get the daily **series**; do the aggregation the question needs yourself (an average fat is
  the sum of the days' `fatContent` over the number of days) — the tool deliberately doesn't
  pre-average. Aggregate along the grain of the targets (average calories vs. the goal, how often
  protein cleared its floor), not as four symmetric over/under tallies — see "How to read the four
  numbers".

## Principles
- An estimate is information, never a warning. Log it plainly with a name + note.
- The API snapshots the numbers at log time — correcting a food later never rewrites past days.
- If Curtis is vague, estimate and say so (confidence `estimated` + note). Don't refuse to log because
  the input is fuzzy — that's the normal case.

## The other health skills

Macros are one lens on the same person. When you're missing context, it usually lives in a
sibling skill — reach across instead of guessing:

- **manage-vitals** — the daily measurements off the watch (sleep, resting heart rate, HRV,
  blood oxygen). Measurements only, never Garmin's scores. Useful context for a flat session,
  a hard week, or a body that is not recovering — but read it as data, not a verdict.
- **manage-health** — the unified daily/weekly view (macros + weight + lifting + rides in one
  call). Use it when Curtis asks how the day or week is going overall, or for a check-in that's
  bigger than food.
- **manage-lifting / manage-rides** — the record of whether a day was a training day, now that
  macros doesn't keep one. A lifting session or a ride on that date *is* the answer. Both are
  reactive: check them when training bears on the question, not routinely.
- **manage-weight** — the outcome these targets aim at. Adherence questions ("is it working?")
  pair with the 7-day weight trend there.
