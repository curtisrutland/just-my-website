# MCP writes: spec

Epic #148, built as one stacked effort covering #144, #145 and #146 (re-plan on #148, 2026-12-04).
Goal: every write a `manage-*` skill makes today has a connector tool, so every skill can drop its
Python client and token. The pilot (#143, #159) showed claude.ai reaching for the connector from a
skill. Once this ships, #147 retires the clients.

## 1. What gets a tool

Parity means **what a skill does today**, not every API route (decided on #148). The inventory, from
each skill's `client.py`:

| Module | Skill write | Route it uses |
|---|---|---|
| weight | log a weigh-in (upsert by date) · correct one · remove one | `POST /weight/entries` · `PATCH` · soft `DELETE /entries/{id}` |
| shopping | add one or several items · edit text/category · check off / uncheck · remove | `POST /shopping/items` · `PATCH` · soft `DELETE /items/{id}` |
| rides | name, note, `excludeFromStats`, `cuts` · remove a ride | `PATCH /rides/{id}` · soft `DELETE` |
| garage | add a bike · change one · tag, retag or untag a ride · apply the profile rules | `POST`/`PATCH /garage/bikes` · `POST`/`PATCH`/soft `DELETE /garage/rides` · `POST /garage/rides/attribute` |
| lifting | interpret a session (focus, interpretation) · set the goal · pull from Hevy · remove a session | `PATCH /lifting/sessions/{id}` · `POST /goal` · `POST /pull` · soft `DELETE` |
| vitals | reprocess a day · remove a day | `POST /vitals/{date}/reprocess` · soft `DELETE /vitals/{date}` |
| macros | log entries (one or many) · correct one · remove one · resolve a USDA food · add a food · change a food · start a batch · change or finish one · add a target profile | `POST /entries`, `/entries/batch` · `PATCH` · soft `DELETE` · `POST /usda/resolve` · `POST`/`PATCH /foods` · `POST`/`PATCH /batches` · `POST /target-profiles` |

**Stays off the connector**, as decided: machine routes (ride and vitals uploads, the Hevy webhook,
the Siri weigh-in token, the panel), every hard delete, and routes no skill uses today (deleting
foods, batches, goals or target profiles, and patching a target profile or a goal). Each can be added
later with a row here and a test, if a skill ever needs it.

## 2. Tool shape

> **As built (2026-12-04): 17 write tools, not 12.** A `kind` argument would have merged several
> record types into one flat input of every field they have between them, which claude.ai can't read
> as one shape. So each record type got its own `_save` tool (garage bikes vs tags; macros entries,
> foods, batches, targets), each with its schema's exact fields; adding and changing still share a
> tool. The whole list measures 42,743 characters against the 40,000 estimated below. The table of
> tools is `docs/mcp.md` §4b.

**Recommended: one tool per module for adding and changing, one for removing anywhere.**

- **`{module}_save`**, one per module. With an `id`, it changes that thing (the PATCH body). Without
  one, it creates (the POST body). This mirrors how the read tools already merge list and get-by-id.
  Where a module saves more than one kind of thing, a `kind` argument picks it: garage `bike` or
  `tag`, macros `entries`, `food`, `batch` or `target`.
- **`remove`**, one tool for every soft delete: `{kind, id}`, where `kind` is `weight_entry`,
  `shopping_item`, `ride`, `ride_tag`, `lifting_session`, `vitals_day` (the id is the date),
  `macros_entry`. It is the only tool marked `destructiveHint`, so claude.ai asks before running it
  unless Curtis sets it to always allow, and that is one setting rather than seven. Its scope check
  is per `kind`.
- **Actions that are neither save nor remove** get their own small tools: `garage_apply_rules`,
  `lifting_pull` (reaches Hevy, so `openWorldHint`), `vitals_reprocess`, `macros_usda_resolve`
  (reaches USDA, `openWorldHint`).

That makes **12 write tools**: seven `_save`, `remove`, and four actions. One tool per skill
operation would be about 28. The alternative is worth stating: separate `_add` and `_change` tools
give claude.ai a required-field schema for each. But they double the count, and every description
travels with every conversation. With `_save`, the required fields are checked where they always
are, by `schema.parse`, and the error names the missing field.

**Size.** The 21 read tools are 22,614 characters. I estimate the 12 write tools at 12,000 to
16,000 more, so the budget in `tools.test.ts` goes to 40,000, measured once built and recorded in
`docs/mcp.md`.

## 3. Rules every write tool follows

1. **The API's write path, verbatim.** Each tool runs the module's own create or patch schema
   (`schema.parse`) and then the same `repo` function the route calls (CONVENTIONS §5). A tool's
   published input is a light shape for claude.ai to read (the `date` and `id` refinements the read
   tools use, so no 200-character regex per field); the module schema is what validates. A test
   holds each tool's input fields to its schema's fields, so the two can't drift.
2. **Soft delete only.** No tool takes `hard`. The structural rule matches the agent token's.
3. **Write scopes.** One per module: `weight:write`, `shopping:write`, `rides:write`,
   `garage:write`, `lifting:write`, `vitals:write`, `macros:write`. Each is its own line on the
   consent page, worded as what it lets Claude change. A grant only gets scopes the consent page
   showed. `MCP_SCOPES` stops being read-only, and the test that says "no tool can write" becomes
   "no tool writes without its module's write scope, and a read-only grant can't write".
4. **Annotations.** Write tools set `readOnlyHint: false`. `remove` sets `destructiveHint: true`.
   `weight_save` without an id (an upsert) and `vitals_reprocess` set `idempotentHint: true`.
5. **Cross-module writes go through surface glue, as on the web.** Three writes touch two modules,
   and the web already handles each one. The glue moves to `src/lib/surfaces/` (as `ride-stats.ts`
   did) so the web, the API and the tool share it:
   - **Tagging a ride** reads the ride (rides repo) and copies its facts into the garage
     (`createRideTag`). The tool takes just `{activityId, bikeId}`, not the facts. This is simpler
     than the skill, which copies the facts itself.
   - **Apply rules** is the `/garage` page's sweep: read every ride, hand them to `attribute`. That
     answers #145's open question: the connector uses the web's sweep, not the daemon's route.
   - **A ride's `excludeFromStats` or `cuts` changing** refreshes its garage tag, as
     `PATCH /api/rides/{id}` does.
6. **Results.** A save returns what the route returns: the saved thing, in its read view.
   `remove` returns `{removed: true}`. A refusal from the repo (a cut covering the whole ride, a
   duplicate profile, a batch that doesn't exist) becomes an error result carrying the repo's
   message, as the route's 400 does.
7. **Logging** stays as in §5 of `docs/mcp.md`: the tool name and the client, never arguments.

## 4. The skills

Each of the seven `manage-*` skills is rewritten as `manage-health` was: it names the tools, says
how to act (the judgement it holds today), ships no `client.py`, and its zip holds no token. When
the connector is off, it says so. They are rewritten in the same PR, so one upload round follows
one reconnect. **`manage-macros`** keeps its 436 lines of estimating judgement and loses only its
client. #146 asked for it to run beside the old skill for two weeks; under the re-plan, the old zip
stays in `skills/dist` history to roll back to, instead.

The server's instructions, which say "Nothing here can add, change or delete data", are rewritten
to say what can be written and that removing is soft.

## 5. Reconnecting

**One reconnect**, after merge: the seven write scopes arrive together. Until Curtis reconnects,
the old grant still reads, and every write tool answers with the "not granted the … scope" message
that says to reconnect.

## 6. Testing

- **Per tool**, against the real database, as `tools.test.ts` does for reads: each create, change
  and remove round-trips on rows named `test-mcp-…` in 1971, then the rows are cleaned up.
- **A read-only grant can't write**, for every write tool.
- **The schema link**: each tool's input fields equal its module schema's fields.
- **Annotations**: only `remove` is destructive, and only the Hevy and USDA tools are open-world.
- **Glue**: tagging copies the ride's facts; a ride's cut refreshes its tag; the web actions and the
  API route still pass after the glue moves.
- **`npm run mcp:try`** runs a write through a real grant on the dev server.
- **In claude.ai, after merge:** log a weigh-in, add and check off a shopping item, log a meal, and
  tag a ride. Each skill should reach for the connector, not a client.

## 7. Done when

Every write in §1 has a tool with a scope, a test and a `docs/mcp.md` row. All seven skills ship
without a client or token. One reconnect brings the write scopes. #144, #145 and #146 close. #147
remains: retire `JMW_AGENT_TOKEN` if nothing else uses it, decide which skills merge, and write the
end state into the docs.
