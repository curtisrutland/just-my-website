# MCP surface

How Claude reaches justmy.website as a connector: one MCP endpoint, a small OAuth server in front of
it, and read and write tools for every module. Issue #133 (reads); epic #148 and
`docs/mcp-writes-spec.md` (writes). The spike that led here is `docs/archive/mcp-spike.md`.

This is a **surface**, not a module (CONVENTIONS §1). It owns no domain data and no domain logic. It
is also a **kernel departure** in auth (CONVENTIONS §2): a new kind of credential, and four
endpoints that answer without a bearer token. Widening anything in §2 to §4 below needs an entry
here and a test.

## 1. What is exposed

| URL | What | Who may call it |
|---|---|---|
| `POST /mcp` | The MCP endpoint (stateless Streamable HTTP) | Only the access token of a live grant |
| `GET /.well-known/oauth-protected-resource/mcp` (also the bare path) | RFC 9728 metadata: what `/mcp` is, who issues its tokens | Anyone |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata: the endpoints below | Anyone |
| `POST /oauth/register` | Dynamic client registration, stateless | Anyone |
| `POST /oauth/token` | Code → tokens, refresh → tokens | Whoever holds the code and its PKCE verifier, or the refresh token |
| `GET /oauth/authorize` | The consent page | A signed-in Clerk session |

The four "anyone" and credential-only endpoints sit outside `/api` on purpose. `/api` is token-only
with no exceptions; these cannot be. None of them returns data. The proxy (`src/proxy.ts`) skips
`/mcp`, `/oauth/token`, `/oauth/register` and `/.well-known/`, and does **not** skip
`/oauth/authorize`: the Clerk gate on the consent page is what makes an approval mean something.

`/mcp` answers 401 to everything without a live grant's access token: no token, a device token, the
env tokens, an expired or revoked access token, a refresh token. The 401 carries
`WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp"`, which is
how Claude finds the sign-in.

## 2. Signing in

The authorization server is this app. It serves one resource (`/mcp`), one human, and public clients
only. Rules, all in `src/lib/mcp/oauth.ts` and tested in `oauth.test.ts`:

- **Where a code may go.** `https://claude.ai/api/mcp/auth_callback` (and the same path on
  `claude.com`), exactly. Outside production a loopback `http://localhost…` redirect is also
  accepted, to walk the flow locally. **This allowlist is the client check.** Registration is open
  and a client id is only a label; nothing else decides who can receive a code.
- **Client identity.** Both forms Claude uses are accepted: an id from `/oauth/register` (every
  client gets the same one; nothing is stored) and a Client ID Metadata Document URL. The document is
  not fetched: it could only list redirect URIs, and the allowlist already refuses every one but
  Claude's.
- **PKCE** with `S256` is required. There is no client secret.
- **Scopes.** A read and a write scope per module: `macros:read`, `weight:read`, `rides:read`,
  `lifting:read`, `vitals:read`, `shopping:read`, `garage:read`, `trails:read`, and the same eight
  with `:write`. Anything else asked for is dropped. Asking for nothing we offer means all sixteen.
  (A connection made before trails landed holds the older set: reconnect to add the trails scopes.) A client may
  ask for reads only and gets no write it didn't ask for.
- **Resource** (RFC 8707). If sent, it must be this host's `/mcp`.
- **Consent.** `/oauth/authorize` lists every scope, writes included, and where the code goes. With
  a write scope it asks to "read and change" and says removing hides a record rather than erasing it. Rendering it
  changes nothing. Approve and Deny post to one server action, which checks the Clerk session and
  validates the request again before minting a code. A bad `client_id` or `redirect_uri` is shown on
  the page and never redirected; every other problem goes back to the redirect as an OAuth error.

Sequence, as Claude runs it:

1. `POST /mcp` with no token → 401 with the metadata pointer.
2. `GET` the two `/.well-known/` documents.
3. Optionally `POST /oauth/register`.
4. The browser opens `/oauth/authorize?…`; Curtis signs in if needed and approves.
5. The browser is sent to Claude's callback with `code`, `state` and `iss`.
6. `POST /oauth/token` with the code and the PKCE verifier → an access token and a refresh token.
7. `POST /mcp` with `Authorization: Bearer <access token>`.

## 3. Grants

One approval is one row in `oauth_grants` (`src/lib/mcp/grants.ts` is the only code that touches the
table). Grants are deliberately **not** rows in `device_tokens`. A device token is one long-lived
secret; a grant's credentials rotate and expire. Keeping them in separate tables also makes the
separation structural: `/mcp` only looks in `oauth_grants`, the token API only looks in
`device_tokens`, so neither credential can open the other door.

| Credential | Lifetime | Notes |
|---|---|---|
| Authorization code | 120 seconds, one use | A second use revokes the grant it produced |
| Access token | 1 hour | Looked up on every request, so revoking is immediate |
| Refresh token | Until revoked | Rotated on every use; the old pair dies in the same statement |

- Only sha256 hashes are stored. The raw values exist in one response each.
- **Refresh reuse.** A refresh token that was already replaced is refused. Within 30 seconds of the
  rotation that is treated as two requests racing. After that it means two parties hold the grant's
  credentials, and the grant is revoked.
- **Revoking.** `/settings/devices` lists every grant under "Connected apps" with a revoke button.
  A revoked grant is dead for good: 401 at `/mcp`, `invalid_grant` at the token endpoint. To
  reconnect, connect again from Claude and approve.
- An approval whose code is never redeemed is not a connection. It is not listed, and the next
  approval soft-deletes it.

## 4. Tools

Each read tool calls a module's own repo read function and returns the same JSON, with the same
field names, as the token API route for that read. The write tools are §4b. The scope check is in the
two functions that register every tool (`reader` and `writer` in `src/lib/mcp/tool-kit.ts`), so a
tool can't be added without one.

Where the API has a list route and a get-by-id route, one tool serves both: an `id` (or a single
`date`) returns that one thing in the get route's shape; without it, the list route's shape.

| Tool | Scope | Repo read | Same as |
|---|---|---|---|
| `macros_day` | `macros:read` | `getDayRollup(date)`; today in `America/Chicago` by default | `GET /api/macros/days/{date}` |
| `macros_range` | `macros:read` | `getRange(start, end)`; at most 366 days | `GET /api/macros/range` |
| `macros_entries` | `macros:read` | `listEntries({ on })` | `GET /api/macros/entries` |
| `macros_foods` | `macros:read` | `listFoods(…)`, or `getFoodById(id)` | `GET /api/macros/foods`, `/foods/{id}` |
| `macros_batches` | `macros:read` | `listBatches(…)`, or `getBatchById(id)` | `GET /api/macros/batches`, `/batches/{id}` |
| `macros_usda_search` | `macros:read` | `searchFoods(q)` (USDA, an outside service) | `GET /api/macros/usda/search` |
| `weight_rollup` | `weight:read` | `getRollup({ window, end })`; window 7 to 3650, default 90 | `GET /api/weight/rollup` |
| `weight_entries` | `weight:read` | `listEntries(…)`, or `getEntryByDay(date)` | `GET /api/weight/entries`, `/days/{date}` |
| `rides_list` | `rides:read` | `listRides(…)`; filters `from`, `to`, `sport`, `q` | `GET /api/rides` |
| `rides_detail` | `rides:read` | `getRide(id, { includeStream })` | `GET /api/rides/{id}` |
| `rides_weekly` | `rides:read` | `weeklyStats({ weeks, sport })` | `GET /api/rides/weekly` |
| `rides_stats` | `rides:read` (bike fields need `garage:read` too) | `loadRideStats(query, today, { withGarage })` | `GET /api/rides/stats` |
| `lifting_sessions` | `lifting:read` | `listSessions(…)`, or `getSession(id)` | `GET /api/lifting/sessions`, `/sessions/{id}` |
| `lifting_goal` | `lifting:read` | `getGoalOn(on)`, or `listGoals(…)` with `history` | `GET /api/lifting/goal`, `/goals` |
| `lifting_lift` | `lifting:read` | `getLiftProgression(templateId)` | `GET /api/lifting/lifts/{templateId}` |
| `vitals_days` | `vitals:read` | `listDays(…)`, or `getDay(date)` | `GET /api/vitals`, `/vitals/{date}` |
| `vitals_summary` | `vitals:read` | `getRollup({ window, end })` | `GET /api/vitals/summary` |
| `shopping_list` | `shopping:read` | `getList({ boughtWithinDays })` | `GET /api/shopping/list` |
| `shopping_items` | `shopping:read` | `listItems(…)`, or `getItemById(id)` | `GET /api/shopping/items`, `/items/{id}` |
| `garage_bikes` | `garage:read` | `listBikes(…)`, or `getBike(id, window)` | `GET /api/garage/bikes`, `/bikes/{id}` |
| `garage_rides` | `garage:read` | `listRideTags(…)` | `GET /api/garage/rides` |
| `trails_list` | `trails:read` | `listTrails({ system })` | `GET /api/trails` |
| `trails_detail` | `trails:read` | `getTrail(id)`, without `line` | `GET /api/trails/{id}` |
| `trails_on_ride` | `trails:read` | `passesForRide(rideId)` | `GET /api/trails/passes?rideId=` |

`rides_stats` reads two modules, as its route does: the surface glue both share is
`src/lib/surfaces/ride-stats.ts`. A grant without `garage:read` gets the view with every bike field
null and types from the device profile, the same answer the route gives a token without that scope.

**How the tools differ from the routes**, all deliberate:
- A page is 20 items by default (the API's is 50), to keep answers small. The maximum is still 100.
- A thing that doesn't exist is an error result saying "Not found", where the route answers 404.
- A result over 140,000 characters is refused with a message saying to ask for less. claude.ai cuts a
  result off at about 150,000. Measured on 2026-11-18: the longest ride (3.9 hours) with its stream is
  about 129,000 characters, and a page of 100 rides is about 88,000.

**Descriptions** say what a reader can't guess from the field names: units (food in kcal and grams,
body weight in pounds, lifting in kilograms, rides in SI), what is and isn't summed, how to read a raw
shape, and when a number needs a question first (a ride over about 30 mph is probably a recorded
drive). How to *act* on the data belongs in the skills.

**The cost of the list.** Every tool's definition is sent with every conversation that has the
connector on. Measured on 2026-12-04, the 21 read tools are 22,615 characters and the whole list,
writes included, is 42,743 (`tools.test.ts` holds a budget of 44,000). Three things keep it down:
dates and ids are validated by refinement instead of zod's built-in formats, which publish a
200-character regular expression per field; list and get-by-id share a read tool, and add and change
share a write tool; and the two audit records (a food's `labelBasis`, a batch's `basis`) are
published as plain objects and validated by the module schema.

Adding a read tool: register it with `reader`, add a row here, and add it to the table in
`tools.test.ts`. Adding a write tool: register it with `writer` (§4b's rules), add a row to §4b and to
the table in `writes.test.ts`. A grant holds the scopes it was approved with, so a new scope reaches
an existing connection only when it is reconnected and approved again.

## 4b. Write tools

`src/lib/mcp/writes.ts`. Each one does what its API route does, in the same order: the module's own
`schema.parse`, then the same `repo` function. Its published input is the module schema's own shape,
spread from it (so a field can't be added to one and not the other), with dates and ids swapped for
the light refinements, and it is **strict**: a misspelled or read-only field (`avgPowerWatts`,
`tonnageKg`) is refused, never dropped. A `_save` tool adds without an `id` and changes with one;
where a module only changes (rides, lifting sessions, macros entries) the `id` is required. A
change with no fields is refused. A refusal from the schema or the repo (a whole-ride cut, a
profile another bike holds, a finished batch, food and batch both linked) is an error result
carrying the reason, where the route answers 400, 404 or 409.

| Tool | Scope | Write path | Same as |
|---|---|---|---|
| `weight_save` | `weight:write` | `setWeight` (upsert by date), or `patchEntry` | `POST /api/weight/entries`, `PATCH /entries/{id}` |
| `shopping_save` | `shopping:write` | `addItem`, or `patchItem` (`status` checks off) | `POST /api/shopping/items`, `PATCH /items/{id}` |
| `rides_save` | `rides:write` | `updateRide`, then the garage tag refresh when the flag or cuts change | `PATCH /api/rides/{id}` |
| `garage_bike_save` | `garage:write` | `createBike`, or `patchBike` | `POST /api/garage/bikes`, `PATCH /bikes/{id}` |
| `garage_tag` | `garage:write` | `tagRide` (surface glue: reads the ride, copies its facts) | the garage page's tag control |
| `garage_apply_rules` | `garage:write` | `applyBikeRules` (every ride through `attribute`) | the garage page's "Apply rules" |
| `trails_save` | `trails:write` | `updateTrail` with the descriptive fields only (no `source`: marking and replacing a line stay on the web) | `PATCH /api/trails/{id}` |
| `lifting_session_save` | `lifting:write` | `patchAnnotation` | `PATCH /api/lifting/sessions/{id}` |
| `lifting_goal_set` | `lifting:write` | `setGoal` | `POST /api/lifting/goal` |
| `lifting_pull` | `lifting:write` | `catchUp({ pages })`, 1 to 50 (Hevy, an outside service) | `POST /api/lifting/pull` |
| `vitals_reprocess` | `vitals:write` | `normalizeGarminDay` of the stored payload, `upsertDay` | `POST /api/vitals/{date}/reprocess` |
| `macros_log` | `macros:write` | `createEntries`, 1 to 100, all or nothing | `POST /api/macros/entries/batch` |
| `macros_entry_save` | `macros:write` | `patchEntry` | `PATCH /api/macros/entries/{id}` |
| `macros_food_save` | `macros:write` | `createFood`, or `patchFood` | `POST /api/macros/foods`, `PATCH /foods/{id}` |
| `macros_batch_save` | `macros:write` | `createBatch`, or `patchBatch` (finish with `finishedOn`) | `POST /api/macros/batches`, `PATCH /batches/{id}` |
| `macros_target_add` | `macros:write` | `createTargetProfile` | `POST /api/macros/target-profiles` |
| `macros_usda_resolve` | `macros:write` | `resolveUsdaFood` (USDA, an outside service) | `POST /api/macros/usda/resolve` |
| `remove` | the write scope of its `kind` | the module's soft delete: `weight_entry`, `shopping_item`, `ride`, `lifting_session`, `vitals_day` (by date), `macros_entry`, `trail` | soft `DELETE` on each |

**Annotations.** Every write tool is `readOnlyHint: false`. Only `remove` is `destructiveHint`, so
claude.ai asks before it runs unless Curtis sets it to always allow: one switch, not seven. Only
`lifting_pull` and `macros_usda_resolve` are `openWorldHint`.

**Kept off the connector:** every hard delete, the machine routes (ride and vitals uploads, the Hevy
webhook, the Siri weigh-in token, the panel), and writes no skill makes (deleting foods, batches,
goals, target profiles or bikes; patching a goal or a target profile). Each needs a row here and a
test to add.

**The cross-module writes** (`garage_tag`, `garage_apply_rules`, and a ride's flag or cuts reaching
its garage tag) use `src/lib/surfaces/garage-tagging.ts`, the same glue the web actions and
`PATCH /api/rides/{id}` use. A ride's flag or cuts changing, and `remove` of a ride, also rematch or
drop its trail passes through `src/lib/surfaces/trail-matching.ts` (docs/trails-model.md).

## 5. Hosting notes

- **Stateless.** No sessions; any function instance can answer any request. The attempt in mid-2026
  probably failed on exactly this (`docs/archive/mcp-spike.md`).
- **No streams.** `maxSubscriptions: 0`. Claude asks to be notified when the tool list changes by
  holding a server-sent-events stream open. On the spike each one pinned a Vercel function for its
  full 300 seconds and ended as a timeout error. The tools never change at runtime, so the request
  is refused.
- **Logging.** Lines prefixed `[mcp]` name the method, the client and the tool. Never arguments,
  results or tokens.
- **Preview deployments can't be used.** They are behind Vercel sign-in, and Claude calls from
  Anthropic's servers. The connector URL is `https://justmy.website/mcp`.

## 6. Trying it locally

Claude can't reach a dev server, so `npm run mcp:try` stands in for it. With `npm run dev` running
and a browser signed in to it, the script discovers the server, prints the consent URL, waits for the
approval on a loopback port, redeems the code, lists the tools, calls `weight_rollup`, refreshes
once, and then waits for the grant to be revoked on `/settings/devices`. It never prints a token.
It works only against a dev server: production refuses loopback redirects.

The automated tests are `src/lib/mcp/oauth.test.ts` (the rules), `src/app/oauth/endpoints.test.ts`
(discovery, registration, malformed token requests), `src/app/mcp/route.test.ts` (no credential),
`src/app/mcp/flow.test.ts` (everything a grant does and every way it ends),
`src/app/mcp/tools.test.ts` (every read tool: its shape, its scope check, not-found, bad arguments)
and `src/app/mcp/writes.test.ts` (every write tool: its scope, its round trip, its refusals; its rows
are dated 1972 or named `test-mcp-writes …` and hard-deleted afterwards). The last three run against
the database and share `src/app/mcp/test-kit.ts`.

## 7. Skills on the connector

A skill that runs on the connector names the tools in its `SKILL.md` and ships no `client.py`, so the
build (`scripts/build-skills.mjs`) gives it no transport and no token, and refuses a file in it that
asks for one. Its zip is the playbook alone and needs no code execution in claude.ai. When the
connector is off, the skill says so and asks for it to be turned on, rather than answering from memory.

| Skill | On the connector |
|---|---|
| `manage-health` | Yes (#143) |
| `manage-macros`, `manage-weight`, `manage-shopping`, `manage-rides`, `manage-garage`, `manage-lifting`, `manage-vitals` | Yes (#144 to #146) |

What remains of the old path is #147: whether `JMW_AGENT_TOKEN` still has a user, and whether any
skills should merge.

## 8. Not done

- Claude Code as a client (it needs a loopback redirect in production).
- Hard deletes, by design (§4b).
- Fetching Client ID Metadata Documents, should a second client ever be allowed.
