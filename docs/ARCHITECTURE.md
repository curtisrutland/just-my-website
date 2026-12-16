# justmy.website — architecture & project overview

A tour of what this repo is, the stack it runs on, and the one structural idea it keeps
repeating: the **module / API / skill** pattern. Written for a developer who has *not*
worked with this particular set of tools before — every unfamiliar piece is introduced
before it is relied on.

If you want the binding rules rather than the narrative, read
[`CONVENTIONS.md`](CONVENTIONS.md) (the platform kernel) and [`AGENTS.md`](../AGENTS.md)
(the non-negotiables). This document is the *why* and the *shape*; those are the *law*.

---

## 1. What this is

**justmy.website** is a private, single-user personal-data platform. It has exactly two
users, forever:

- **Curtis** — the human. He reads and corrects data through a web UI.
- **Claude** — the machine. It *writes* most of the data, over an HTTP API, driven by a
  natural-language conversation ("I had a couple handfuls of almonds and a big chicken
  thigh").

Everything sits behind authentication. There are **no public pages and no anonymous
reads** — this is not a product with a signup funnel, it is one person's data with a
second, machine-shaped door into it.

Five feature modules are live today:

| Module | What it stores | The honesty principle it encodes |
|---|---|---|
| **macros** | Food-intake log + calorie/macro targets | An estimate is never dressed up as a measured fact. Every entry carries a `confidence` and (for estimates) a `note` explaining the guess. |
| **weight** | One body-weight measurement per day | A single day's number is noise; the **7-day rolling average is the truth.** The trend leads, the raw weigh-in is subordinate. |
| **shopping** | A single flat list of items, one category level deep | Restraint: a plain working utility, not a dashboard. No quantities (the words carry it), no normalization, no history beyond a 7-day "recently bought". Its web UI is a **full editor** (add/check/edit/delete), not just review. |
| **lifting** | Hevy workouts (read-only facts) + a thin annotation layer | *The numbers are Hevy's; the meaning is ours.* The first **ingestion** module — sets/reps/weights are pulled from Hevy and immutable; what it owns is the annotation (session notes + quality are Curtis's; the interpretation + focus are Claude's). Derived e1RM/tonnage/PRs, never stored. A dated **goal statement** sits above the sessions — freeform prose, written by both surfaces — and rides along on every session read, so an interpretation is never written goal-blind. Bends the kernel twice, deliberately: ingested-not-authored data, and a Hevy-webhook route with a dedicated secret. |
| **rides** | Garmin FIT activities (rides first; any sport lands here) — summary facts + a downsampled stream per ride, the raw file kept forever in private Vercel Blob | *The log is the value.* The second ingestion module and the first with a **binary** input: decode → `fitRideSchema.parse` → repo, so the no-unvalidated-writes rule survives the file. Every parsed column is immutable from the surfaces (`name`/`note` are the only writable fields; corrections happen by **reprocessing** the stored file). No fitness scores, ever — device-computed training-load numbers stay unexposed in `rawSession`; the HR-zone **histogram** (self-describing, boundaries included) is kept because it's a measurement, not a model. Bends the kernel once more: a third bearer token, `JMW_PUBLISHER_TOKEN`, accepted by exactly one route (`POST /api/rides/upload`) — the upload daemon's least-privilege credential (the vitals module later widened it to exactly two push routes, and the garage to three). |
| **vitals** | One row per calendar day of Garmin measurements — sleep, resting HR, HRV, SpO₂, respiration, steps — with the raw responses kept forever in `rawPayload` | *Measurements, not verdicts.* The third ingestion module, and the first with **no human write path at all**: the sole writer is a daemon on Curtis's own hardware, so there is no PATCH and corrections happen by **reprocessing** the stored payload. Inherits rides' no-fitness-scores rule and pushes it further — training readiness, Body Battery, stress, VO2max, FTP, race predictions and sleep scores are simply not modelled (the schema is `.strict()`, so pushing one fails loudly). The evidence was decisive: VO2max never populates for an MTB rider, and the API returned two contradictory FTP figures, one derived from body weight. Sleep **stages** are kept with an explicit call-out — they are Garmin's classification, not a measurement — on the same footing as the rides HR-zone histogram. |
| **garage** | The bikes, the device-profile rules that auto-tag rides ("GRAVEL" → the Checkpoint), and which bike each ride was on | *Every ride on the right bike, and you can see why.* Each tag records how it was made (rule, by hand, or backfill with its reason); a ride no rule matches is listed, never guessed, and a person's tag always beats a rule. A **logging** module that **copies facts in** (§9's garage test): a tag snapshots the ride's date, profile, moving time and distance, so per-bike totals never read the rides module. Auto-tagging is one `attribute` call made by whoever holds the ride (the daemon after upload — the publisher token's third route — the web upload, a `/garage` sweep). v1 of a larger plan: parts, service intervals and hours are its roadmap. |
| **trails** | Trails Curtis names by marking a stretch of one ride, and every time a ride covered one (docs/trails-model.md) | *A trail is a place you return to:* how often, how recently, how fast each way. A **logging** module on the garage pattern: it owns the trails and their passes, and a surface (`src/lib/surfaces/trail-matching.ts`) reads rides through two rides read functions (`rideBounds`, `getRideTrack`) and copies each pass in, so trails answers every read from its own tables. A ride counts only when it covers the whole trail, either direction. Web marks; the connector renames; the phone reads. |
| **panel** | Device/service tokens + the panel's one active recipe; a KV-backed version stamp per section | Does less on purpose. A glanceable kitchen appliance, not an app — read-mostly, no text entry, anything better on a phone stays there. A distinct surface (device-token-scoped API + kiosk UI), not a skill module. See `docs/panel-contract.md`. |

Those two "honesty" principles aren't decoration — they're the reason the data model
looks the way it does (snapshotted macros, a derived-not-stored rolling average). Keep
them in mind; they explain a lot of the design.

---

## 2. The stack (for someone new to it)

Every dependency below is load-bearing. Here's what each one is and the job it does here.

### Next.js 16 — the framework (App Router)
A React framework that runs code on **both the server and the client**. This repo uses the
**App Router**, where the folder structure under `src/app/` *is* the routing table, and
where three concepts matter:

- **Server Components** — React components that run only on the server. They can talk to
  the database directly and send finished HTML to the browser. No API round-trip, no
  client-side data-fetching library. Most of the web UI is server components.
- **Server Actions** — server-side functions (marked `"use server"`) that the browser can
  call like a form handler. This is how the web UI *writes* without exposing an API to the
  client. See `src/app/(app)/weight/actions.ts` for a clean example.
- **Route Handlers** — plain HTTP endpoints (`route.ts` files under `src/app/api/`). This
  is the token API that Claude talks to.

> ⚠️ **This is not the Next.js in your training data.** Next 16 has breaking changes — for
> example, middleware is now called **`proxy`** (`src/proxy.ts`), and it runs on the
> Node.js runtime. When in doubt, read the vendored guides under
> `node_modules/next/dist/docs/` rather than trusting memory. `AGENTS.md` says this in
> bold for a reason.

### Neon + Drizzle ORM — the database layer
- **Neon** is serverless Postgres. It speaks HTTP, so it works from Vercel's serverless
  functions without a long-lived connection pool. The connection is a `DATABASE_URL`
  injected by the Neon–Vercel integration.
- **Drizzle** is a TypeScript ORM where the schema is *code* (`src/lib/db/schema.ts`), and
  the table types flow into the rest of the app via `$inferSelect` / `$inferInsert`. You
  write queries in a typed builder (`db.select().from(weightEntry).where(...)`) rather than
  raw SQL strings. `drizzle-kit` generates/applies migrations (`npm run db:generate` /
  `db:migrate`) or pushes the schema straight to the DB in dev (`db:push`).

### Clerk — auth for the *web* only
Clerk is a hosted authentication provider. It gates the entire web UI: `src/proxy.ts` wraps
the app in `clerkMiddleware` and calls `auth.protect()` on every non-public route. Crucially,
Clerk **only** guards the human surface — the token API is deliberately excluded from the
Clerk matcher and authenticates itself (more on that below).

### Zod 4 — validation and the source of truth
Zod is a schema/validation library. A Zod schema (e.g. `weightCreateSchema`) both **validates**
incoming data at runtime and **produces the TypeScript type** (`z.infer<...>`). In this repo a
module's `schema.ts` is the *single source of truth*: the DB columns, the API's OpenAPI spec, and
both write paths all trace back to it.

### Tailwind 4 — styling
Utility-first CSS. Version 4 is CSS-first (`@theme` blocks in `globals.css` rather than a JS
config). The UI is dark-mode-first with a terminal aesthetic. Design details live in
[`UI-CONTRACT.md`](UI-CONTRACT.md); you don't need them to understand the architecture.

### Vercel — hosting
Deploys the Next app and runs the API routes as serverless functions. `vercel env pull`
populates `.env.local` for local dev. Production is live at
[justmy.website](https://justmy.website).

### The Skill + the connector — Claude's door
A **Skill** is a `SKILL.md` instruction file Claude loads that teaches it *how and when* to act.
Here, each skill names the justmy.website connector's tools (the MCP surface, `docs/mcp.md`), so
Claude logs food or weight by calling `macros_log` / `weight_save` instead of hand-rolling HTTP.
(Until #148 each skill carried a Python client over the token API instead.) This is covered in
depth in §4.

**One-line mental model:** Next 16 on Vercel serves both a Clerk-gated **web UI** and a
token-authenticated **HTTP API**; both read and write the same Neon/Postgres database through
one Drizzle **repo** layer and one Zod **schema** layer; Claude reaches the API through a
**skill**.

---

## 3. The core idea: two surfaces, one data

Everything in this repo is organized around a single rule, and understanding it makes the rest
obvious:

> **There are two surfaces onto the data. They may differ in how they *read*. They must be
> identical in how they *write*.**

| | Reads | Writes |
|---|---|---|
| **Web UI** (`/`, Clerk-gated) | server component → `repo` (direct DB) | server action → `schema.parse()` → `repo` |
| **Token API** (`/api/**`, machines + the iOS app) | route handler → `repo` | route handler → `schema.parse()` → `repo` |

Two layers make this guarantee real, and they are the *only* two shared choke points:

- **The repo layer** (`src/lib/{module}/repo.ts`) is the **only** place Drizzle tables are
  touched. Both read surfaces go through it. That's the "same data" guarantee — there is no
  second, subtly-different query path.
- **The schema layer** (`src/lib/{module}/schema.ts`) is the **only** validator. Both write
  surfaces call `schema.parse()` before the repo. That's the "same rules" guarantee — you
  cannot write data that skipped validation, no matter which door you came through.

The surfaces themselves are **thin shells**. A route handler (`src/app/api/weight/entries/route.ts`)
is ~25 lines: check the token, parse the body, call the repo, format the response. A server
action is similarly thin. Because the shells are thin, they can't drift apart — all the real
logic lives in the two shared layers.

Why two surfaces at all? Because the two *users* are shaped differently. Curtis wants to
review and correct in a browser; a browser session (Clerk) is the natural auth for that, and
server components let the UI read the DB with zero API surface exposed to the client. Claude
wants to write from a conversation; a bearer token over HTTP is the natural interface for
that. Forcing both through one interface would compromise one of them. Splitting the
*surfaces* while sharing the *data and rules* gives each user the right ergonomics without
letting the two diverge into two codebases.

The native iOS app (`ios/`) doesn't add a third surface. It's another token-API client, like the
skills and the panel. Curtis gets native navigation on his phone, and the guarantee holds
unchanged: the app's writes are API writes, through the same `schema.parse()` and the same
repo. See [`ios-app.md`](ios-app.md).

The infographics renderer (`infographics/`) is one more token-API client, and a
read-only one: it runs on Curtis's Mac, fetches through the API, and renders one-off stills and
videos. It never writes. See [`infographics.md`](infographics.md).

### Auth, concretely

The API is **token-only, always** (`src/lib/auth/tokens.ts`). Two bearer tokens:

- `JMW_API_KEY` — "primary": full access, including hard `DELETE`.
- `JMW_AGENT_TOKEN` — "agent": Claude's token. Good for `GET` / `POST` / `PATCH` /
  soft-delete, but **structurally rejected for hard `DELETE`** in the auth layer itself
  (returns 401) — not by asking the caller to behave. Claude can take data *down*
  (soft-delete sets a `deletedAt` timestamp; reads exclude it), but it can never physically
  destroy a row.

The web UI never presents a token; it authenticates via Clerk session and never calls
`/api`. The two auth mechanisms never cross: Clerk guards `/`, tokens guard `/api`, and
`src/proxy.ts` keeps the API out of the Clerk matcher so a session cookie can never
accidentally authorize an API call.

Two later, deliberately-scoped additions bend this without weakening it:
`JMW_PUBLISHER_TOKEN` is a third bearer token accepted by exactly three routes
(`POST /api/rides/upload`, `POST /api/vitals` and `POST /api/garage/rides/attribute` — least
privilege for the Garmin daemon, which pushes facts and can never read, PATCH or DELETE anywhere), and the panel
surface has its own hashed/revocable `device_tokens` guarding `/api/panel/**` only (that
surface also accepts a Clerk session, a documented exception for the no-hardware dev path —
see `panel-contract.md`).

The **iOS app** reuses those `device_tokens` on module routes. Each route on its allowlist
calls `requireScope(request, "{module}:read|write")`, scopes like `weight:read` and
`shopping:write`. The token is paired once by QR from `/settings/devices`, kept in the
Keychain behind Face ID, and revocable from the web. Like every scoped credential, it can
never pass `requireBearer` and can never hard DELETE. See [`ios-app.md`](ios-app.md) §3.

---

## 4. The module / API / skill pattern

This is the pattern the title promised. A **module** is a vertical, self-contained slice of
the platform. Adding a feature means adding a module, not threading changes through a dozen
shared files. Every module owns the same set of pieces:

```
src/lib/{module}/
  schema.ts     # Zod schema + normalization — the single source of truth
  repo.ts       # Drizzle queries — the ONLY place this module's tables are touched
  types.ts      # domain + response types (shared by repo AND UI)
src/lib/db/schema.ts        # the module's tables, namespaced (weight_entry, macro_food, …)
src/app/api/{module}/**     # token API route handlers (thin)
src/app/(app)/{module}/**   # Clerk-gated UI pages + server actions (thin)
src/components/{module}/**  # module-specific UI components
openapi/{module}.json       # OpenAPI fragment — GENERATED from schema.ts, never hand-written
skills/manage-{module}/     # SKILL.md — Claude's playbook; the connector's tools do the reads and writes
```

The `weight` module is the smallest complete example; trace it end to end to see the whole
pattern:

1. **`src/lib/db/schema.ts`** declares `weight_entry` (one row per day, with the shared
   `id / createdAt / updatedAt / deletedAt` audit columns and a partial-unique index that
   enforces "one *live* weight per day").
2. **`src/lib/weight/schema.ts`** declares `weightCreateSchema` / `weightPatchSchema` in Zod.
   Weight is a positive finite number; the date is a strict `YYYY-MM-DD` calendar date. The
   patch schema is literally `createSchema.partial()` — that's how `PATCH` semantics ("only
   supplied fields change") fall out for free.
3. **`src/lib/weight/repo.ts`** is the only file that queries `weight_entry`. It also derives
   the trend (the 7-day rolling average and least-squares slope) here — the average is
   **computed on read, never stored**, because storing it would be a second source of truth
   that could drift from the raw weigh-ins.
4. **`src/app/api/weight/entries/route.ts`** is the token surface: `requireBearer` → `parseJson`
   with the Zod schema → `repo`. ~25 lines.
5. **`src/app/(app)/weight/`** is the web surface: a server component page reading through the
   repo, plus `actions.ts` server actions (Clerk-gated) that `schema.parse()` → `repo`.
6. **`openapi/weight.json`** is generated from the Zod schemas by `scripts/build-openapi.ts`.
7. **`skills/manage-weight/`** is Claude's door.

### Why generate the OpenAPI spec instead of writing it?

`scripts/build-openapi.ts` reads the Zod schemas and emits one OpenAPI fragment per module
(`z.toJSONSchema(...)`). It runs automatically before every build (`prebuild`). The rule is:
**`schema.ts` is the source of truth; the spec is downstream of it.** A hand-written spec is a
second description of the same shapes that rots the moment the schema changes. Generating it
means the documented API and the enforced API cannot disagree — the disagreement is impossible
to express. (A doc audit caught exactly this: the weight module existed but
wasn't wired into the generator, so the "per-module fragment" convention was quietly untrue
until it was fixed.)

### Why a skill, and what is it?

The **skill** is what makes Claude a first-class writer instead of an afterthought. Since #148 a
skill is one file:

- **`SKILL.md`** — a natural-language instruction file with a structured `description` that
  tells Claude *when* to reach for the tool ("whenever Curtis says what he ate…") and *how* to
  behave (parse the food, get real numbers from USDA when possible, log with an honest
  `confidence` and a `note`). It encodes the product's *values*, not just its API. The
  macro skill's whole job is to be **honest about fuzziness**, and the SKILL.md is where that
  is taught. It names the **justmy.website connector's** tools (the MCP surface, `docs/mcp.md`)
  for every read and write.

The connector does what each skill's Python client and baked-in agent token used to: it reaches the
platform over OAuth, with a grant Curtis approved and can revoke, and needs no code execution or
network access in claude.ai. `scripts/build-skills.mjs` zips each skill under `skills/dist/` and
refuses one that still carries a token placeholder.

So the flow for "I had a chicken thigh" is: Claude reads the conversation → the `manage-macros`
skill fires → it optionally looks the food up in USDA FoodData Central, scales the macros,
picks a `confidence`, writes a `note` → it calls the connector's `macros_log` tool → the same Zod
schema and repo that the web UI would use persist the row. The estimate lands in the exact same
place, validated by the exact same rules, as anything Curtis could enter himself.

**Why this three-part shape (API + skill + web) is the right call:** the token API is a stable,
validated, machine contract; the skill is a *replaceable, values-carrying* adapter that turns
fuzzy human language into calls against that contract; and the web UI is a review/correction
surface for the human. The skill can be rewritten, retuned, or swapped without touching the
data model, because it only ever speaks the same HTTP the web UI's rules are built on. The API
never has to know it's talking to an LLM. The database never has to know a request came from a
conversation.

### Module dependencies: logging and interpretive

Modules come in two kinds. **Logging modules** own facts — every module built so far (macros,
weight, shopping, lifting, rides, vitals). **Interpretive modules** own reads *about* those facts:
an interpretation of a ride written with last night's sleep in view, a daily health summary.

The dependency rule runs one way. A logging module never relies on another module to do its job —
it can be built, tested, and deleted alone; it may *copy* a fact in through its own write path
(garage snapshotting a ride's moving time), but never *queries* another module live to answer its
own reads. An interpretive module may read across logging modules, because that is its whole job —
but only through their repo read functions and response views (the Zod views the OpenAPI spec and
the contract test are built from), writing only its own tables, degrading when an input is
missing, and adding no cross-module scores. There is no cross-module write path anywhere.

None exists server-side yet. The interpretive module that does exist lives in the skill layer:
**`manage-health`**, a read-only aggregator that assembles a unified daily/weekly view over the
health modules through the claude.ai connector's read tools (`docs/mcp.md`) — module field names verbatim, no new
metrics, no writes, plus a `gaps` list of factual absences. Surfaces (web, API, iOS app, panel)
aren't modules at all: they read and write any module through its own schema and repo. The full
rules, with the five limits, are `docs/CONVENTIONS.md` §9.

---

## 5. Conventions that repeat across every module

These live in [`CONVENTIONS.md`](CONVENTIONS.md) as the enforced kernel. In brief, so you
recognize them when you see them:

- **Error envelope.** Every error is `{ "error": { "code", "message", "details" } }` with a
  small fixed vocabulary (`validation_error`, `invalid_json`, `unauthorized`, `not_found`).
- **Pagination shape.** List endpoints return `{ items, limit, offset, count }` — always
  `items`, so pagination handling is module-agnostic. `count` is the total ignoring
  limit/offset.
- **PATCH is the default modify verb; soft-delete is the default removal.** Full-replace `PUT`
  is only for genuinely document-shaped modules (there are none yet). Entry-style data is
  append-heavy and correction-light, so partial `PATCH` + a nullable `deletedAt` is the right
  model.
- **Nutrition is numbers, not strings.** Macros are grams and calories are kcal, always as
  numbers, with field names matching schema.org `NutritionInformation`
  (`proteinContent`, `carbohydrateContent`, …). This is deliberate: it lets the data interop
  with the sibling project **justmy.recipes**, so a logged food could someday resolve its
  macros from a recipe. Unit-strings like `"22 g"` are rejected on write — units are a display
  concern the UI adds, never something stored.
- **`get`-after-`create`.** A true create returns `201` + `Location` + the full created
  resource. Idempotent upserts (one weigh-in per day; a day's macro target) return `200` +
  `Location`, because re-sending replaces rather than duplicates. Either way the body is the
  persisted resource, so a read-back is never required for confirmation.
- **One-directional layering.** UI imports from `lib`; `lib` never imports from UI. Anything
  `lib` needs (domain types, date math) lives in `lib`. The shared "kernel" is intentionally
  tiny — auth, the error/pagination helpers under `src/lib/http/`, the app-shell chrome in
  `src/components/shell/`, and the pure `src/lib/date.ts`. Nothing else is "platform"; the rest
  is per-module.

A worked detail that shows the philosophy: **calendar dates are stored as Postgres `date` in
string mode**, never as timestamps. A weigh-in or a food-log entry happens on a *local day*, not
at an instant, and pulling it into JavaScript `Date` math would drag in a timezone the data
doesn't have. Storing and returning a plain `'YYYY-MM-DD'` string keeps the whole class of
timezone bugs off the table. (One such bug — "today" resolving in UTC in production — did occur
and was fixed; the fix computes the local date via `Intl` with `America/Chicago`.)

---

## 6. The overall picture — what's been built

Read top-to-bottom, here is the system as it stands:

- **Infrastructure** is provisioned and live: Neon Postgres, Clerk auth, the bearer tokens
  (§3), Upstash Redis (the panel's KV version stamps), private Vercel Blob (raw FIT files),
  and a USDA FoodData Central API key, all deployed to Vercel production at
  [justmy.website](https://justmy.website).
- **A small shared kernel** carries auth (`src/lib/auth/`), the HTTP helpers
  (`src/lib/http/` — error envelope, pagination, param parsing, success responses), the pure
  date utility (`src/lib/date.ts`), and the app-shell chrome (`src/components/shell/`). By
  design it stays small — six modules later, it has grown only by documented exceptions.
- **Five complete modules** (the §1 table), each a full vertical slice (schema → repo →
  token API → Clerk-gated UI → generated OpenAPI fragment → Python skill): **macros** (with
  the ingredient registry and first-class cooked **batches**), **weight**, **shopping**,
  **lifting** (Hevy ingestion + webhook), and **rides** (FIT-file ingestion + Blob). Two are
  *ingestion* modules — their facts arrive from devices, not conversation, and stay immutable
  from both surfaces.
- **The panel** — a third surface, not a module: a wall-mounted kitchen kiosk (Pi + 7"
  touchscreen, deployed) reading a device-token-scoped `/api/panel/**` with KV-cached version
  polling. The one logging → consumer call: module repos fire the panel's fire-and-forget
  `bump()` after writes so the kiosk knows to re-pull — a notification, not a dependency
  (`CONVENTIONS.md` §9).
- **Six skills**: `manage-{macros,weight,shopping,lifting,rides}` plus the read-only
  interpretive `manage-health` daily/weekly view (§4). The web UI is installable as a
  standalone **PWA** with in-app refresh affordances (header control + pull-to-refresh).
- **Build tooling** that keeps the conventions true rather than aspirational:
  `scripts/build-openapi.ts` (spec generated from Zod, runs on every build) and
  `scripts/build-skills.mjs` (token-injected, zero-dependency skill bundles).
- **A test suite** (Vitest, ~175 tests) covering the load-bearing logic: token auth, each
  module's schema normalization, the macro day-rollup and batch lifecycle, the weight
  repo/rollup math, lifting's derived e1RM/tonnage, FIT decode against a real fixture, ride
  playback interpolation, the panel's auth/normalizer/version seams, and the USDA client.

Every module encodes the same underlying stance from a different angle — an *estimate* is
never dressed as fact (macros), a single measurement is never dressed as a trend (weight),
ingested numbers are never edited, only annotated (lifting) or reprocessed (rides), and a
plain utility is allowed to stay plain (shopping). That shared insistence on being honest
about what the data actually is remains the through-line, and it is why the data model, not
just the UI, is shaped the way it is.

### Known status & what's next
Outstanding work and deferred decisions are tracked as
[GitHub Issues](https://github.com/curtisrutland/just-my-website/issues) (the pre-issues
tracker is archived at [`archive/BACKLOG.md`](archive/BACKLOG.md)). The headline open item:
auth currently runs on the Clerk **dev** instance (the production-instance switch is
configured but deferred to a real domain activation step).

---

## 7. Where to look next

| You want… | Read |
|---|---|
| The enforced rules (auth, errors, pagination, write-path, nutrition contract) | [`CONVENTIONS.md`](CONVENTIONS.md) |
| The rules for *agents* working in this repo | [`AGENTS.md`](../AGENTS.md) |
| The macro module's closed data-model spec | [`macro-model.md`](macro-model.md) |
| The weight module's data model + trend math | [`weight-model.md`](weight-model.md) |
| The shopping module's data model | [`shopping-model.md`](shopping-model.md) |
| The lifting module's Hevy ingestion + annotation model | [`lifting-model.md`](lifting-model.md) |
| The rides module's FIT ingestion + stream model | [`rides-model.md`](rides-model.md) |
| The panel surface's binding contract | [`panel-contract.md`](panel-contract.md) |
| The native iOS app: auth, nav, scope, API gaps | [`ios-app.md`](ios-app.md) |
| One-off infographics: the process, toolkit and data path | [`infographics.md`](infographics.md) |
| Design tokens, component inventory, layout | [`UI-CONTRACT.md`](UI-CONTRACT.md) |
| Outstanding work & deferred decisions | [GitHub Issues](https://github.com/curtisrutland/just-my-website/issues) |
| Setup & scripts | [`../README.md`](../README.md) |
| A concrete, minimal module to trace end-to-end | `src/lib/weight/` + `src/app/api/weight/` + `src/app/(app)/weight/` |
