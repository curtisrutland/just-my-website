# Native iOS app — spec

> Status: **Approved (Curtis, 2026-10-21)** — merged in #75; the conventions amendment (CONVENTIONS
> §1/§2, AGENTS.md, ARCHITECTURE.md) landed right after it. Tracking epic: #66.
>
> **Sequencing (Curtis, 2026-10-21): parity first.** v1 (§6) and then phase 2 (§6.1) together cover
> everything the web UI does. Native-only features (§9) aren't scoped until the app has reached
> that parity.

A SwiftUI app for Curtis's iPhone that shows the same six modules as the web UI (macros, weight,
lifting, rides, vitals, shopping) with native iOS navigation, plus the few writes a phone is
genuinely better at. Native-only features (widgets, Live Activities, HealthKit, App Intents) come
after v1 and are named under "Later" so the seams stay open.

**The one idea:** *the same data, in a native shell.* The app adds no metrics, renames no fields and
computes nothing the platform doesn't already compute. It is a client of the token API, like the
skills, the kitchen panel and the ESP32 display.

---

## 1. Decisions (Curtis, 2026-10-21)

| | Decision |
|---|---|
| Stack | **SwiftUI**, iOS 27 deployment target (Xcode 27.1). No cross-platform layer. |
| Where | **`ios/` in this repo.** Same reasoning as `daemon/` and `skills/`: the client and the API contract it depends on change together, so they get reviewed together. |
| Data path | **Token API only.** The web UI reads the DB through server components; the app can't, so it is a **third surface** (like the panel) over `/api/**`. |
| Auth | **A paired device token**: the panel's DB-backed, hashed, scoped, revocable tokens, generalized to module routes (§3). Kept in the Keychain behind Face ID (§4). |
| v1 scope | All six modules **readable**, plus **light writes**: log a weight, add a shopping item, check one off (§6). |
| Maps | **MapKit** (native Apple Maps) for the ride route. Free in a native app — no API key, no usage billing — unlike the web's Carto basemap. |

---

## 2. Where this sits in the conventions

CONVENTIONS §1 says "two surfaces, one data". The app does not add a third *kind* of surface — it
is another API client — but it is the first client that a human uses to browse every module, so the
table gains a row:

| | Reads | Writes |
|---|---|---|
| **Web UI** (`/`, Clerk-gated) | server component → `repo` | server action → `schema.parse` → `repo` |
| **Token API** (`/api/**`) | route → `repo` | route → `schema.parse` → `repo` |
| **iOS app** (`ios/`) | token API `GET` | token API `POST`/`PATCH` (so: `schema.parse` → `repo`) |

What does **not** change:

- **Surfaces differ on read, never on write.** App writes go through the existing API routes, so they
  hit the same `schema.parse()` and the same `repo` function as every other write. No new write path.
- **The web UI still never calls the API.** Nothing in this spec touches `src/app/(app)/`.
- **Module dependencies run one way** (CONVENTIONS §9). If the app later shows a cross-module
  "Today" screen, it reads it from an interpretive module (or assembles it client-side from
  per-module reads, as `manage-health` does): read-only, no new metrics, no renamed fields.
- **Domain logic stays in `src/lib`.** The app renders what the API returns. If a view needs a
  number the API doesn't expose, the fix is to expose it from `src/lib/{module}` (§7), never to
  reimplement the math in Swift.

CONVENTIONS §1 (the table) and §2 (the device-token rule), AGENTS.md ("Two tokens") and
ARCHITECTURE.md (surfaces) are amended to match, in the PR that follows this doc's approval.

---

## 3. Kernel change — device tokens on module routes

### 3.1 Today

Two token systems, deliberately separate (`src/lib/db/schema.ts` → `device_tokens`):

- **Static env tokens** guard `/api/**`: `JMW_API_KEY` (primary), `JMW_AGENT_TOKEN` (agent), plus
  the two single-purpose scoped tokens `JMW_PUBLISHER_TOKEN` (daemon, push-only, three routes) and
  `JMW_DISPLAY_TOKEN` (ESP32, read-only, one route).
- **DB-backed device tokens** guard `/api/panel/**` only: random `jmw_…` tokens, stored as
  `sha256(raw)`, each with a `scopes text[]` and a `revoked_at`. Minted by `npm run panel:token`.

### 3.2 Why not the alternatives

- **`JMW_API_KEY` on the phone** — full access, including hard DELETE, and not revocable without
  rotating the key everywhere (skills, scripts). A phone is a losable device.
- **A new static env token (`JMW_PHONE_TOKEN`)** — same shape as the publisher/display tokens, but
  revoking it means a Vercel env change and redeploy, and there's no "last seen". The display token
  could get away with that because it reads one day's totals; the phone reads everything.
- **Clerk session JWT as a bearer** — adds a session path to the token API (which CONVENTIONS §2
  forbids outright), and couples the app to the dev-vs-prod Clerk instance question (#23, on hold).

The device-token table already has everything needed — hashing, scopes, revocation, `last_seen_at`
— so the change is to let it reach module routes, under the same discipline as the other scoped
tokens: **an explicit allowlist of routes, a model-doc entry (this doc), and a test.**

### 3.3 The change

1. **Scopes generalize from panel-only to platform-wide.** `src/lib/panel/scopes.ts` becomes a
   kernel module (`src/lib/auth/scopes.ts`) holding every device scope. The panel's three scopes
   are unchanged. New ones, named `{module}:{access}`:

   | Scope | Grants |
   |---|---|
   | `macros:read` · `weight:read` · `lifting:read` · `rides:read` · `vitals:read` · `shopping:read` | The module's `GET` routes listed in §3.4 |
   | `weight:write` | `POST /api/weight/entries` |
   | `shopping:write` | `POST /api/shopping/items`, `PATCH /api/shopping/items/{id}`, `DELETE /api/shopping/items/{id}` (soft only; `?hard=true` stays primary-key-only) |

   Phase 2 (§6.1) widens `weight:write` and adds `macros:write`,
   `lifting:write` and `rides:write`.

   A `PHONE_SCOPES` preset (all six `:read` + the two `:write`) sits beside `KITCHEN_PANEL_SCOPES`.
   Module-qualified scopes cost nothing now and mean a second device (an iPad on the kitchen wall,
   a watch) can get a narrower grant later without a schema change.

2. **The token code moves to the kernel.** `src/lib/panel/tokens.ts` (hash, mint, look up, the KV
   cache) moves to `src/lib/auth/device-tokens.ts`; the panel imports it from there. The
   `device_tokens` table and its comment are updated: it now guards `/api/panel/**` **and** the
   allowlisted module routes. No migration — the columns don't change.

3. **One new auth helper.** `requireScope(request, scope)` in `src/lib/auth/tokens.ts`, async:
   - Env tokens first, exactly as today: `JMW_API_KEY` / `JMW_AGENT_TOKEN` pass for any scope
     (they already pass `requireBearer` on these routes, so nothing changes for skills).
   - Otherwise, a device token that is live (not revoked, not deleted) **and** holds `scope` passes.
   - Anything else is `401` with the usual envelope. A present-but-bad token never falls back.
   - Best-effort `last_seen_at` stamp on success (not awaited on the response path).

   Device tokens are **not** added to `identify()`, so they can never pass `requireBearer` or
   `requirePrimary`. That is the structural guarantee: a route only accepts a phone if its handler
   calls `requireScope`, and no device scope ever grants hard DELETE.

4. **Only the routes in §3.4 switch** from `requireBearer` to `requireScope`. Every other route
   keeps rejecting device tokens. Widening the list later is a kernel change: an entry here and a test.

5. **OpenAPI** gains a `deviceToken` security scheme on exactly those operations (as
   `displayToken` / `publisherToken` do today), so the generated Swift client knows which calls take it.

6. **Revocation becomes real.** Today there is no revoke path (`tokens.ts` notes one "should also
   DEL the cache key"). `revokeDeviceToken(id)` sets `revoked_at` and deletes the KV cache key.
   The cached lookup stays on the panel version poll only; module routes use the direct lookup, so
   revoking the phone takes effect on its next request.

7. **Child tokens: a device may mint one narrower credential for itself (#101).** Siri runs
   without the app on screen and can't raise Face ID, so it can't reach the phone's token (§4.2).
   Instead the unlocked app asks for a **weigh-in token**:

   - `POST /api/weight/weigh-in-token`, guarded by `requireDevice` — **device tokens only**. The
     env tokens are rejected: they aren't devices, so there is nothing for a child to hang from.
   - The child holds `WEIGH_IN_SCOPES` (`weight:read`, `weight:write`) and nothing else, and is
     stored with `parent_id` pointing at the token that minted it.
   - **A child never has more than its parent:** the parent must hold both scopes itself.
   - **No chains:** a child can't mint.
   - **One at a time:** minting again revokes the device's previous weigh-in token.
   - **It dies with its parent:** `revokeDeviceToken` revokes a token's children with it, and
     `findLiveTokenByRaw` also refuses a child whose parent isn't live, so neither path depends on
     the other.
   - On `/settings/devices` the child is listed under its parent and can be revoked alone; the app
     mints a new one at its next unlock.

   The worst case for a leaked weigh-in token is a bogus weigh-in, which the owner corrects or
   soft-deletes, plus a read of the weight history. Like every other scoped token it never
   passes `requireBearer` or `requirePrimary`.

### 3.4 The allowlist

Read (`{module}:read`):

Only the routes the v1 views actually call (§5, checked against the audit in §7). Least privilege:
a route the app doesn't need stays off the list even if it's harmless.

| Module | Routes |
|---|---|
| macros | `GET /api/macros/days/{date}` |
| weight | `GET /api/weight/rollup`, `GET /api/weight/entries`, `GET /api/weight/days/{date}` |
| lifting | `GET /api/lifting/sessions`, `GET /api/lifting/sessions/{id}`, `GET /api/lifting/lifts/{templateId}` |
| rides | `GET /api/rides`, `GET /api/rides/{id}` (incl. `?streams=1`), `GET /api/rides/weekly`, `GET /api/rides/stats` (§11) |
| garage | none of its own routes yet; `garage:read` unlocks the bike fields of `GET /api/rides/stats` (§11) |
| trails | `GET /api/trails`, `GET /api/trails/{id}`, `GET /api/trails/passes` (`trails:read`, added with the trails module, docs/trails-model.md; a phone paired before it re-pairs once to get it; until then the app reads a trails `401` as "re-pair for trails", not as a revoked token, so it never signs the app out) |
| vitals | `GET /api/vitals/summary`, `GET /api/vitals`, `GET /api/vitals/{date}` |
| shopping | `GET /api/shopping/list` |

The macros entry sheet renders the `EntryView` already in the day rollup, so
`GET /api/macros/entries/{id}` (which returns a different shape, §7.3) isn't needed. The lifting
goal comes back on `GET /api/lifting/sessions`, so `/goal` and `/goals` aren't either.

Write:

| Scope | Routes |
|---|---|
| `weight:write` | `POST /api/weight/entries` |
| `shopping:write` | `POST /api/shopping/items`, `PATCH /api/shopping/items/{id}`, `DELETE /api/shopping/items/{id}` (soft only; `?hard=true` stays primary-key-only) |

Deliberately **not** on the list in v1: every other `DELETE` (including soft-delete; the shopping
item soft-delete above is the one exception, because the PWA has swipe-to-delete), every other
`PATCH`. Phase 2 (§6.1) adds the web's remaining writes, including soft-deletes, but never hard
deletes. Also off the list in v1: ingestion (`/api/rides/upload`, `POST /api/vitals`, `/api/lifting/pull`, webhooks),
`/api/macros/usda/*`, foods and batches. Food logging stays Claude's job (the `manage-macros`
skill), where estimation and pinned ingredients live.

Device tokens only (no scope: the rules in §3.3.7 are the check; env tokens are rejected):

| Route | Who |
|---|---|
| `POST /api/weight/weigh-in-token` | A top-level device token holding `weight:read` and `weight:write` |

If closing a gap in §7 ever adds a read endpoint, that endpoint joins this table in the same PR.

### 3.5 Tests

Following `src/lib/auth/tokens.test.ts` and `src/lib/panel/auth.test.ts`:

- a phone token passes each allowlisted route's scope and fails a route outside the list (one per
  module, e.g. `DELETE /api/weight/entries/{id}`, `POST /api/macros/entries`);
- a token without the scope gets `401`, a revoked token gets `401`, a deleted token gets `401`;
- env tokens still pass every switched route (no skill regression);
- a phone token never passes `requireBearer` / `requirePrimary`;
- the weigh-in token (§3.3.7): a phone mints one; it passes the weight routes and fails every
  other module; it can't mint; it dies when its parent is revoked or deleted; minting again
  replaces it; revoking it alone leaves the phone working; the env tokens, a panel token, a token
  without both weight scopes and a revoked phone are all refused.

---

## 4. Pairing and Face ID

### 4.1 Minting and pairing

A new Clerk-gated web page, **`/settings/devices`** (kernel UI, not a module), lists every device
token — name, scopes, created, last seen, revoked — and does two things:

- **Pair a phone:** mints a token with `PHONE_SCOPES` and shows it **once** as a QR code, with the
  raw string below it for paste. Closing the page discards it; it can never be shown again.
- **Revoke:** per token, with a confirm. Uses `revokeDeviceToken` (§3.3.6).

This also gives the existing panel tokens a revoke button, which they don't have today.

The QR payload is JSON, not a URL: `{"v":1,"base":"https://justmy.website","token":"jmw_…"}`.
Not a URL so the system Camera app can't hand the token to Safari; only the app's own scanner
reads it. `base` lets a dev build pair against `http://<mac>.local:3000` from the same flow.

In the app, first launch shows **Pair this iPhone**: scan (VisionKit `DataScannerViewController`)
or paste. The app calls one allowlisted read to confirm the token works before saving it.

`npm run panel:token -- phone` gets a `phone` kind too, for pairing before the web page exists.

### 4.2 Storing the token

- One Keychain item, `kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly`, with a `SecAccessControl`
  of `.userPresence` (Face ID, falling back to the device passcode). Never synced to iCloud
  Keychain, never in `UserDefaults`, never logged.
- Reading the item is what prompts Face ID, so the lock is enforced by the Secure Enclave, not by
  an `if` in app code.
- **A second, weaker item holds the weigh-in token (§3.3.7, #101):**
  `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`, no access control, so the Siri intent can read it
  while the phone is unlocked. It holds the server address and the weigh-in token, never the
  phone's token. The app fetches it once after an unlock or a pairing, when the phone's token is
  in hand, and deletes it on unpair, on a revoked phone token, and when Siri's own call gets `401`.

### 4.3 Locking

- **On launch** and **on return to the foreground after 5 minutes away**, the app shows a lock
  screen and unlocks with Face ID (reading the Keychain item). Under 5 minutes, no prompt.
- **App-switcher privacy:** when the app leaves the foreground it covers its content with the lock
  view, so the switcher snapshot shows no health data.
- Fetched data is held in memory only in v1; nothing is written to disk, so a locked app has
  nothing cached to read. (An on-disk cache is a "Later" item and would need file protection.)
- **Sign out / unpair** (in a Settings sheet) deletes the Keychain item. Revocation from the web is
  the remote kill switch: the next request gets `401`, and the app drops back to the pair screen.

---

## 5. Navigation map

The web UI is a flat list of six modules. On iPhone a tab bar shows five tabs before collapsing
into "More", and "More" is a poor home for a module used daily. The app groups the six into
**four module tabs**, using the pairs the data already suggests, behind a **Today** tab that the
app opens on (#116):

| Tab | SF Symbol | Contents | Web equivalent |
|---|---|---|---|
| **Today** | `sun.max` | The daily check: macros at a glance, today's weigh-in, the latest ride | none |
| **Macros** | `fork.knife` | Day view | `/macros/[date]` |
| **Body** | `figure` | Segmented: **Weight · Vitals** | `/weight`, `/vitals` |
| **Training** | `figure.outdoor.cycle` | Segmented: **Lifting · Rides** | `/lifting`, `/rides` |
| **Shopping** | `cart` | The list | `/shopping` |

Settings (unpair, server, version) is a toolbar button, not a tab.

Within each tab, a `NavigationStack`:

- **Today** — the first tab, and where every unlock lands. Three things, each from its module's own
  read, each loading and failing on its own:
  - **Macros:** the top of the day rollup (calories against the ceiling, protein to the floor),
    from `GET /api/macros/days/{today}`. Tap → the Macros tab.
  - **Weight:** today's weigh-in, from `GET /api/weight/entries`. Tap → Body › Weight. With no
    weigh-in yet today it is a weight field instead, focused with the keyboard up once per unlock,
    so the daily weigh-in is "open, Face ID, type, Save". It saves through the same
    `POST /api/weight/entries` call as the Log weight sheet (§6), for today only.
  - **Latest ride:** one line (`Tue · 10.5 mi · 1:38`), from `GET /api/rides?limit=1`. Tap → that
    ride's detail, pushed on Today's own stack.

  Today is a surface, not a module: it arranges three modules' facts side by side and adds no
  score, no combined number, and no renamed field (CONVENTIONS §9). Every route was already on the
  §3.4 allowlist, so it needed no new route, no new scope and no re-pair.
- **Macros** — the day view for today (America/Chicago, the platform's day boundary). Swipe
  horizontally to page between days; a toolbar date picker jumps; a "Today" button returns. Tap an
  entry → entry detail (sheet, from the rollup's `EntryView`).
- **Body › Weight** — rollup (raw values + 7-day average, Swift Charts) with the web's window
  choices (30 / 90 / 365 / all), over the recent entries. `+` in the toolbar → **Log weight** sheet (§6).
- **Body › Vitals** — summary (the three trends, window 14 / 30 / 90 / all) up top, then a list of
  days; tap a day → day detail with sleep stages.
- **Training › Lifting** — session list (focus filter, needs-read count, the goal) → session detail
  (push), with each lift's e1RM sparkline from `/api/lifting/lifts/{templateId}` → a lift's full
  progression (push).
- **Training › Rides** — weekly strip (`/api/rides/weekly`) + ride list, paged as you scroll →
  ride detail (push): route on **MapKit** (an `MKPolyline` from the stream's `lat`/`lon` channels,
  `?streams=1`), stream charts and HR zones with Swift Charts, the summary facts → **Replay**
  (full-screen cover): the map marker, a sweeper across the three charts and a readout, scrubbed
  by dragging the charts or played back at a selectable time compression (`docs/ios-design-handoff.md` §6).
- **Shopping** — the list; swipe or tap to check off; an add field pinned at the bottom (§6).

Everywhere: pull-to-refresh; refetch when the app returns to the foreground; skeletons while loading.

### 5.1 Design — a native pass, not a port

The web design language doesn't map one-to-one onto iOS, so the app gets its own design pass before
the read views are built: `docs/archive/ios-design-brief.md`, for Claude Design, following the same Phase 2
pattern as the module design briefs. The split:

- **Carries over (the meaning).** These are product rules, not styling:
  - the semantic color roles from `docs/UI-CONTRACT.md` §1: one restrained accent, and
    success / warning / over;
  - tabular monospaced numbers, since this is a numbers instrument;
  - estimates always marked as estimates;
  - "glanceable first, detail on tap".
  The token *names* survive as named colors in the asset catalog (light and dark), so web and app
  talk about the same roles.
- **Goes native (the structure):**
  - the tab bar and navigation stacks instead of the nav rail;
  - grouped lists and system materials (Liquid Glass) instead of custom card surfaces;
  - SF Pro and SF Mono instead of the web fonts (system text styles; Dynamic Type is **not** a
    requirement — one user, default text size);
  - SF Symbols;
  - swipe actions, sheets, and pull-to-refresh.
  The display font and the web's custom chrome don't come along.
- **New to design:** the hero treatment of each tab's top screen (the macros day, the weight trend);
  chart styling in Swift Charts; the MapKit ride route over the stream charts; the lock and pair
  screens; the app icon.

The brief has to be settled before the read views (§10).

**Settled 2026-10-22:** the design is on the Claude Design canvas linked from
`docs/ios-design-handoff.md`, which is the build reference for #73/#74 and lists the amendments
this design made to the spec (§9 there).

**Decided (Curtis, 2026-10-21):** four grouped tabs, as above. **Amended 2026-11-03 (#116):** a
Today tab goes in front of them, pulled ahead of phase 2 because the weigh-in is the app's main
daily use. Five tabs is the most a tab bar shows before collapsing into "More".

---

## 6. v1 scope

### In

- Pairing, Keychain + Face ID lock, unpair (§4).
- All six modules readable, as mapped in §5.
- **Log a weight** — number + date (defaults to today) + optional note → `POST /api/weight/entries`.
  The route is an **upsert per day** (returns `200`, not `201`): if the day already has an entry the
  sheet shows it and says the new number replaces it, the same as the web.
- **Add a shopping item** (`category` + `text`) → `POST /api/shopping/items`, then refetch `/list`.
- **Check / uncheck a shopping item** → `PATCH /api/shopping/items/{id}` with
  `status: "bought" | "needed"`, then refetch `/list`. Optimistic in the UI, reverted on error.
- **Delete a shopping item** (swipe to delete, as on the PWA) → `DELETE /api/shopping/items/{id}`,
  soft only; `?hard=true` stays primary-key-only, so the phone can never reach it.
- Error envelope surfaced honestly: a validation `400` shows the server's message; a `401` means
  unpaired/revoked and returns to the pair screen; network failure keeps the last data on screen
  with a banner.

### 6.1 Phase 2 — write parity (#76, before anything in §9)

The web UI has 16 server actions (`src/app/(app)/*/actions.ts`). v1 covers 4 of them: setting a
weight, adding a shopping item, patching a shopping item, and soft-deleting one (swipe to delete,
added by the design). Phase 2 covers the other 12, so the app does everything the PWA does.

Every one of these already has a token-API route that runs the same schema and repo function as
the web action. Phase 2 widens the allowlist (§3.4); it adds no routes.

| Module | Web action(s) | Route | Scope |
|---|---|---|---|
| macros | `patchEntryAction` (grams, kcal, P/F/C) | `PATCH /api/macros/entries/{id}` | `macros:write` |
| macros | `deleteEntryAction` | `DELETE /api/macros/entries/{id}` (soft) | `macros:write` |
| weight | `patchWeightAction` | `PATCH /api/weight/entries/{id}` | `weight:write` |
| weight | `deleteWeightAction` | `DELETE /api/weight/entries/{id}` (soft) | `weight:write` |
| shopping | `patchItemAction` (edit text/category — same route as check-off, already on the list) | `PATCH /api/shopping/items/{id}` | `shopping:write` |
| lifting | `saveNotesAction`, `setQualityAction` | `PATCH /api/lifting/sessions/{id}` | `lifting:write` |
| lifting | `saveGoalAction` | `POST /api/lifting/goal` | `lifting:write` |
| lifting | `catchUpAction` (pull from Hevy) | `POST /api/lifting/pull` | `lifting:write` |
| rides | `saveNameAction`, `saveNoteAction` | `PATCH /api/rides/{id}` | `rides:write` |
| rides | `deleteRideAction` | `DELETE /api/rides/{id}` (soft) | `rides:write` |
| rides | `uploadFitAction` | `POST /api/rides/upload` (FIT file from the Files picker) | `rides:write` |

Three rules on top of §3:

- **Soft-delete only, structurally.** Every web delete is a soft-delete, and so is every app delete.
  The handlers keep `?hard=true` on `requirePrimary`; only the soft branch accepts `requireScope`. A
  device token can't hard-delete for the same reason the agent token can't: the auth layer rejects it.
- **`rides/upload` keeps its publisher token.** The route takes `requirePublisherToken` *or*
  `requireScope("rides:write")`. Its publisher-token comment and the CONVENTIONS §2 entry are
  updated in the same PR.
- **The phone re-pairs for phase 2.** `PHONE_SCOPES` gains the five `{module}:write` scopes. The
  existing phone token keeps its v1 scopes, so Curtis mints a new token on `/settings/devices` and
  revokes the old one. There's no scope-editing UI; re-pairing takes ten seconds.

Vitals has no writes on any surface, so it gets no `:write` scope. No web action creates a macro
entry, so food logging isn't a parity item. It stays with `manage-macros`.

### Out of v1 and phase 2 (named so the seams stay open)

- **Food logging** — the web can't do it either; it stays with the `manage-macros` skill.
- **Offline mode / on-disk cache / queued writes.**
- **iPad, Mac, Watch layouts.** iPhone only; iPad runs it as a phone app.
- **App Store distribution.** It's a one-person app (§8).

---

## 7. API coverage gaps

Audited 2026-10-21: every web page's data vs. what the token API returns, per module. Done against
the code on `main` at `e324f24`.

**Headline: every v1 view's data is reachable through existing read endpoints. No new route is
needed.** The gaps are smaller, and fall into three kinds:

1. **Domain logic that lives in web components.** A native client would have to reimplement it,
   which the layering rule forbids. It should move into `src/lib/{module}` first.
2. **Paging and time-zone work.** The client has to do these because the web page does them
   server-side.
3. **Shape divergences** between list and detail routes (#40). These are mostly avoided by the
   v1 allowlist.

The line between "presentation" (fine to do in Swift) and "domain" (must come from the server):

- **Presentation:** unit conversion (kg→lb, °C→°F, m→mi), deltas between adjacent rows, counts
  over a returned series, chart scaling, time-zone formatting of a timestamp, choosing which stat
  tiles to show.
- **Domain:** thresholds and states judged against a target, aggregates with business rules
  (which sport, which weekday starts a week), defaults the schema doesn't apply.

### 7.1 Domain logic to move into `src/lib` (before or with the app view that needs it)

| Module | What | Where today | Fix |
|---|---|---|---|
| macros | `barState`, `trackSummary`, `targetCaption` — the under/in/over state and wording of each macro against its target | `src/components/macros/macro-state.ts` | Move to `src/lib/macros/` and expose the per-macro state on `GET /api/macros/days/{date}` (exposure of existing logic, the same move as panel-contract 1.1). **Coordinate with #49**, which is redesigning exactly this goal/floor/lever presentation. **Decided (Curtis, 2026-10-21):** if #49 is still open when the app reaches macros, v1 shows numbers vs. target without a state color rather than copy logic that's about to change. **Superseded (Curtis, 2026-10-22):** the app's presentation is the budget bar in `docs/ios-design-handoff.md` §5.1 — calories a ceiling, protein a floor, fat/carbs levers judged for balance. Its state rules are presentation (client-side arithmetic over `totals` and `target`); nothing moves server-side for it. The web's #49 can adopt the same model. |
| shopping | Blank category becomes `"Uncategorized"` | `ShoppingBoard.tsx:89` (the API rejects a blank category) | Move the default into `shoppingCreateSchema`, so web, API and app share it. |
| rides | The weekly strip's aggregate (cycling only, Monday-start weeks) | `src/app/(app)/rides/page.tsx`, computed over the 200 rides it loads | Have the page use the repo function behind `GET /api/rides/weekly`, and confirm the numbers match. Then app and web can't drift. |
| vitals | Sleep total = max(`sleepTotalSeconds`, sum of stages) | `SleepStages.tsx:24` | Small. Move to `src/lib/vitals/` and expose it on the day view, or decide the raw total is right. |

### 7.2 Client-side work the app must do (no server change)

- **"Today" is America/Chicago** (`APP_TZ`, `src/lib/date.ts`, overridable by `JMW_TZ`). The web
  decides it on the server; the app has to decide it itself, with a fixed
  `TimeZone(identifier: "America/Chicago")`, not the phone's zone. That way a trip to another time
  zone doesn't move the day boundary. Ride start times ("7:46 PM") are formatted the same way.
- **Paging past 100.** The API caps `limit` at 100 (`src/lib/http/pagination.ts`). The rides page
  loads 200 in one go, and the vitals "all" window needs up to 365 days. The app pages: the ride
  list loads more as you scroll; vitals "all" fetches in pages by `from`/`to`.
- **Lifting needs-read count.** The web counts over its 100 loaded sessions. The app reads `count`
  from `GET /api/lifting/sessions?interpreted=false&limit=1`, which is exact rather than
  capped at 100.
- **Lift sparklines are N+1:** one `GET /api/lifting/lifts/{templateId}` per exercise, the same as
  the web page does. That's fine for a session's handful of exercises. A batch endpoint can wait
  until it's measurably slow.
- **Enums** (lifting focus, ride sport, shopping status) come from the generated client, i.e. from
  Zod. They're never hand-copied, unlike `FOCUSES` in `src/components/lifting/format.ts`.

### 7.3 Shape divergences (#40 and adjacent)

- **macros:** `GET /entries` and the day rollup return `EntryView` (with the resolved `name`), but
  `GET /entries/{id}` returns the raw `MacroEntry` row (`getEntryById`, `src/lib/macros/repo.ts`).
  The app avoids this by using the rollup's `EntryView`. It should still be fixed under #40.
- **shopping:** `GET /list` returns the view shape; `GET /items` and `/items/{id}` (and the POST/PATCH
  responses) return raw rows. The app reads only `/list` and refetches after each write.
- **rides:** sentinel zeros (`restingHeartRate: 0` in the zone block; `distanceMeters` /
  `avgSpeedMps` of 0 on elliptical activities) are already tracked in #40. The app shows them as
  "—", not 0, until #40 fixes them at the source.

Not gaps: macros day view (`/days/{date}` *is* `getDayRollup`), weight (`/rollup` is the same
`getRollup`), lifting detail and progression, ride streams/map (`?streams=1`), vitals summary
(`/summary` is the same `getRollup`), shopping list (`/list` is the same `getList`).

---

## 8. Project shape

```
ios/
  JustMy.xcodeproj
  JustMy/                 — the app target (SwiftUI)
    App/                  — entry point, lock, pairing, settings
    Modules/{Macros,Weight,Lifting,Rides,Vitals,Shopping}/
    Shared/               — formatting, chart styles, error banner
  JMWClient/              — local Swift package: the generated API client
    Package.swift
    Sources/{Macros,Weight,…}API/   — one target per module
  README.md               — build, run, pair, sign
```

- **Generated client.** `swift-openapi-generator` (Apple's, pinned in `ios/Tools`) produces one client
  per module from the generated `openapi/{module}.json` (OpenAPI 3.0.3). `ios/scripts/generate-client.sh`
  runs `npm run openapi:build` and then the generator. The output (`JMWClient/Sources/*API/Generated/`)
  is **committed**, so a Swift build never needs Node or a build-plugin trust prompt, and an API change
  shows up as a reviewable diff beside the route change. A clean `git diff` after running the script
  means the client is in sync. The spec stays downstream of Zod, and the Swift client stays downstream
  of the spec. Field names arrive verbatim — the same schema.org names the skills use
  (`proteinContent`, `calories`, …), no aliases.
- **Dependencies:** `swift-openapi-generator`, `swift-openapi-runtime`,
  `swift-openapi-urlsession`. Nothing else third-party; Charts, MapKit, VisionKit,
  LocalAuthentication and Security are system frameworks.
- **Base URL:** from the pairing payload, so a dev build points at the local dev server and the
  phone points at production, with no code change.
- **Signing:** Curtis's personal team. A **free** Apple ID can build to his own iPhone from Xcode,
  but the provisioning profile expires every 7 days (rebuild to renew). The paid Developer Program
  ($99/yr) removes the expiry and adds TestFlight. Some of the "Later" capabilities may require the
  paid program; check each one when it comes up rather than assuming. v1 needs nothing beyond the
  free tier.
- **Tests:** unit tests for the pairing payload parser, the lock timer and day-boundary math;
  everything else is verified by running it in the Simulator and on the phone. No Swift in CI in v1.

---

## 9. Later — native-only (after parity)

The reason to go native at all. **Not scoped until v1 and phase 2 (§6.1) ship** (Curtis,
2026-10-21). They're listed here so v1 doesn't paint them into a corner.

- **Widgets** (Home Screen / Lock Screen): today's macros remaining, the weight trend. Needs the
  token readable by an extension, so the Keychain item moves to a shared access group then.
- **Live Activity** during a ride or lift.
- **App Intents / Siri / Shortcuts.** The first one shipped ahead of parity (#101, Curtis
  2026-11-03): **"Log my weight in JustMy"**. Siri asks for the number, reads it back ("Log 246.2
  pounds?"), and saves today's weigh-in without opening the app; if today already has one it says
  so and asks before replacing it. It never falls back to a text field, every failure is spoken,
  and `authenticationPolicy = .requiresAuthentication` means a locked phone is asked to unlock
  first. It uses the weigh-in token (§3.3.7), and the same write as the sheet and the Today field.
  Further intents wait for parity.
- **HealthKit:** read-only context alongside vitals, or writing weight to Health. Either direction is
  a scoping conversation of its own — it touches the "the watch is the source of truth" rule.
- **A wider Today**, read from an interpretive module (CONVENTIONS §9): vitals, lifting, shopping,
  quick actions (#111). The narrow Today tab — macros, the weigh-in, the latest ride — shipped
  ahead of parity as a plain surface over existing reads (§5, #116).
- **Notifications:** none in v1; there is no server push infrastructure.

---

## 10. Open / deferred

- **Native design brief** (§5.1) — done (#71): the design and its handoff are in
  `docs/ios-design-handoff.md`; the brief is archived. The read views (#73) build to the handoff.
- **Paid Developer Program** — not needed for v1; revisit if a "Later" item needs it.
- **#23 (Clerk production instance)** — independent of this app, which never talks to Clerk.

---

## 11. Riding stats (#152)

> **Status: approved and built** (2026-12-03, branch `feat/ios-ride-stats`). The web `/rides/stats`
> (#151) on the phone.

The web page answers "how much did I ride": a period (month, year, all), sliced by ride type and by
bike, with totals against the period before, totals over time, breakdowns, when you ride, and time
in heart-rate zones. With cuts (#150, merged) its numbers are the riding only. The app gets the same
view, built from the same numbers.

### 11.1 Decisions

1. **One implementation of the numbers: a stats endpoint, `GET /api/rides/stats`.** The app reads
   only the token API, and computing on the phone would mean a second copy of the math in Swift (and
   of every later fix to it). The web page is refactored onto the **same builder**, so web and app
   can't drift: a test builds the view once and checks the page renders from it.
2. **Where the code lives.** The math is already pure functions in `src/lib/rides/stats.ts`. It gains
   `buildRideStats(rides, query, bikes)` that assembles the whole view. The bike slice is a
   *garage* fact, so the rides library never imports the garage: `bikes` is plain data
   (`{ bikes: [{id, name}], tagOf: rideId → bikeId }`) that the **surfaces** fetch from the garage
   repo and pass in, as the web page already does. The route and the page are surfaces, so this join
   is allowed (CONVENTIONS §9); nothing here is an interpretive module.
3. **Scope: a new `garage:read`, and the bike slice only for callers that hold it.** Bike names and
   tags are garage data, and handing them out under `rides:read` would blur the module line the
   scope model draws. So:
   - the route requires `rides:read`;
   - the bike fields (the bike filter, the split-by-bike buckets, the by-bike breakdown) are
     included only when the caller also holds `garage:read`, and are `null` otherwise. A ride-type
     view still works without it.
   - `PHONE_SCOPES` gains `garage:read`. **The phone re-pairs once** from `/settings/devices`,
     because a device token's scopes are fixed when it's minted; until then the app shows the stats
     without bikes and a one-line "re-pair to see bikes".
   - The env tokens (full key, agent) pass every scope check, as today.
4. **One request per period and slice; metric and split are the phone's.** The response carries
   every metric (rides, distance, time, climbing) for every bucket, split both by type and by bike,
   so switching the chart's metric or split never refetches. Period, type and bike are query
   parameters, because they change which rides count.
5. **Where it lives in the app: Training › Rides › Stats.** Tapping the week card at the top of the
   Rides list pushes it, and so does a `chart.bar` toolbar button. No new tab.

### 11.2 The endpoint

`GET /api/rides/stats?period=&type=&bike=` (`rides:read`; bike fields need `garage:read`).

- `period`: `YYYY-MM`, `YYYY` or `all`; default the current month (America/Chicago).
- `type`: `mtb | gravel_road | bmx | other`. **A ride's type is its bike's kind** (the garage's
  `kind`, decided 2026-12-03); a ride with no bike, or a caller without `garage:read`, falls back to
  the watch profile, and `typesFrom` says which. `bike`: a bike id or `untagged` (ignored, and
  reported as ignored, without `garage:read`).

The response (`rideStatsSchema` in `src/lib/rides/schema.ts`; OpenAPI and the Swift client are
generated from it):

| Field | What |
|---|---|
| `period` | `{kind, param, from, to, inProgress, previousParam, nextParam}` (`nextParam` null when the next period is in the future) |
| `comparison` | `{from, to, partial}` or null: the same days of the period before while one is in progress; null before the log began; `partial` when it starts before the first ride |
| `typesFrom` | `bike` (tagged rides typed by their bike's kind) or `profile` (no garage access: every ride by its watch profile) |
| `slice` | `{type, bike, bikeIgnored}` as applied |
| `totals`, `previousTotals` | `{rides, distanceMeters, movingSeconds, totalAscentMeters, days}`; `previousTotals` null with no comparison |
| `types` | the ride types (MTB, Gravel/Road, BMX, Other), fixed order, each `{key, label, slot}` (`slot` = its color, 1–3, or null for Other) |
| `bikes` | `{id, name, slot}` by garage order (5th on fold into `other`), or null without `garage:read` |
| `buckets` | the chart's columns, empty ones included: `{key, from, to, byType: {key: Totals}, byBike: {id \| "other": Totals} \| null}` |
| `byType`, `byBike` | the breakdowns, biggest first by distance (the phone re-sorts by its metric) |
| `weekday` | 7 × `{rides, movingSeconds}`, Monday first |
| `startHour` | 24 × `{rides, movingSeconds}`, local start hour |
| `hrZones` | `{seconds[7], limits[6] as {min, max}, latestLimits[6] \| null, rides}` |
| `leftOut` | rides in the period marked `excludeFromStats`: `{id, localDate, title}` |
| `suspect` | counted rides topping 30 mph: `{id, localDate, title, maxSpeedMps}` |

Units are SI, like every rides read; miles, hours and feet are the phone's job.

### 11.3 The screen

Built to the existing design language (`docs/ios-design-handoff.md`): grouped background, cards,
SF Mono digits, Swift Charts.

- **Period bar, pinned** (`.safeAreaInset(edge: .top)`): `‹ November 2026 ›`, and a menu for
  month / year / all. "so far" while the period is in progress.
- **Slice:** two menus, ride type and bike (the bike menu hidden without `garage:read`).
- **Totals:** a two-column grid, each number with its change against the comparison
  ("▼ 16% vs Oct", "vs Nov 1–3").
- **Over time:** a stacked `BarMark` chart, a segmented picker for distance / time / climbing /
  rides and another for split by type / bike. Tap a bar for its numbers. In a year or all-time
  view, tap a month to open that month.
- **Breakdowns:** by type and by bike, each row a colored bar and its four numbers; tapping one
  applies that slice.
- **When:** time by weekday and by start hour, two small bar charts.
- **Heart rate:** time in each zone, with the latest ride's limits.
- **Footnotes:** rides left out of totals and counted rides topping 30 mph, each opening the ride.
- **Colors:** the web's validated `--series-*` palette becomes named colors (`Series1`–`Series4`,
  `SeriesOther`) in the asset catalog, light and dark, so a bike is the same color on both.

### 11.4 Build order (one PR)

1. `buildRideStats` + `rideStatsSchema` in `src/lib/rides`, with tests; the web page refactored
   onto it, its numbers unchanged (checked against today's page).
2. The route, `garage:read` in `MODULE_SCOPES` and `PHONE_SCOPES`, the §3.4 allowlist rows, and the
   auth tests (a device token without `garage:read` gets no bike fields). OpenAPI + Swift client.
3. The screen, built and checked in the simulator against a local server. (The installed app talks
   to production, which won't have the route until this merges.)
4. Re-pair the phone; check it on the device.

**Done when** the app and `/rides/stats` show the same numbers for the same period and slice.
Spot-check, November 2026 with the two drives cut: **16 rides, 116.7 mi, 22h 47m, 7,444 ft,
13 days**.

### 11.5 Out of scope

- Writing anything from the stats screen (cuts, the exclude flag): that's the ride page's job, on
  the phone in phase 2 (§6.1).
- A garage tab. `garage:read` arrives here only for the bike slice; its routes join §3.4 when a
  garage screen does.
- Widgets for these numbers (§9).
