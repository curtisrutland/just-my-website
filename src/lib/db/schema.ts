import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Macro module — Drizzle schema. Implements docs/macro-model.md (a CLOSED spec).
 *
 * Conventions applied to every table (macro-model.md preamble):
 *  - id (uuid, random default), createdAt, updatedAt, nullable deletedAt (soft-delete).
 *  - All instant timestamps are `timestamptz`.
 *  - Calendar dates (`consumedOn`, `day`, `effectiveFrom`) are Postgres `date` in STRING
 *    mode — they are LOCAL calendar dates, never timestamps. Storing/returning a plain
 *    'YYYY-MM-DD' string keeps them out of any JS Date/timezone math, which is the whole
 *    point of the date-not-timestamp decision in the spec.
 *  - Nutrition fields follow CONVENTIONS §6: numbers (`real`), grams/kcal, schema.org names.
 *
 * Column builders are wrapped in factory functions so each table gets fresh builder
 * instances (Drizzle builders are stateful; sharing one instance across tables is a footgun).
 */

/** id + audit/soft-delete columns shared by every table. */
const auditColumns = () => ({
  id: uuid("id").defaultRandom().primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

/**
 * The eight schema.org NutritionInformation fields, each `real` and individually nullable
 * (a food may know calories + protein but not fiber). Reused by `macro_food` (per-100g) and
 * `macro_entry` (absolute, quantity applied).
 */
const nutritionColumns = () => ({
  calories: real("calories"),
  proteinContent: real("protein_content"),
  fatContent: real("fat_content"),
  carbohydrateContent: real("carbohydrate_content"),
  fiberContent: real("fiber_content"),
  sugarContent: real("sugar_content"),
  sodiumContent: real("sodium_content"),
  saturatedFatContent: real("saturated_fat_content"),
});

/**
 * `macro_food` — the food catalog / ingredient registry. Seeded from USDA (cached on first
 * resolve) plus branded/label-scanned and estimated foods. NOT the source of truth for what
 * was eaten (that's `macro_entry`, which snapshots from here). Storage basis is always
 * per-100g; `servingLabel`/`servingGrams` are input sugar only. See docs/ingredient-registry-brief.md.
 */
export const macroFood = pgTable(
  "macro_food",
  {
    ...auditColumns(),
    name: text("name").notNull(),
    // PROVENANCE / trust, one axis: 'usda' (resolved from FoodData Central) | 'scanned' (from a
    // real label) | 'proxy' (a deliberate stand-in, e.g. Greek yogurt for skyr — visibly a guess)
    // | 'estimated' (Claude's memory, no label). Stored as text; allowed values enforced by Zod.
    source: text("source").notNull(),
    // USDA FoodData Central id when source='usda', for dedupe and re-resolution.
    fdcId: integer("fdc_id"),
    // Brand — groups product variants ("Ripple" over sweetened/unsweetened) and drives dedupe.
    brand: text("brand"),
    // Category — narrows matching so "yogurt" doesn't collide across brands. A small closed
    // vocabulary enforced by Zod; REQUIRED on new writes but nullable in the DB for legacy rows.
    category: text("category"),
    // Freeform tags for Curtis's own later querying — deliberately NOT a controlled vocabulary.
    tags: text("tags").array(),
    // The printed label, stored verbatim for audit: { servingLabel, servingGrams, calories,
    // proteinContent, ... } AS PRINTED. Lets every per-100g value trace back to its source scan.
    labelBasis: jsonb("label_basis"),
    // Optional household serving so Curtis can log in human units; the repo converts to grams.
    // INPUT SUGAR ONLY — never changes the per-100g storage basis.
    servingLabel: text("serving_label"),
    servingGrams: real("serving_grams"),
    // Per-100g macros.
    ...nutritionColumns(),
  },
  (t) => [
    index("macro_food_name_idx").on(t.name),
    // Narrows dedupe/search scans to a brand+category cohort.
    index("macro_food_category_brand_idx").on(t.category, t.brand),
    // Unique among live rows only, so a soft-deleted USDA food can be re-cached.
    uniqueIndex("macro_food_fdc_id_key")
      .on(t.fdcId)
      .where(sql`${t.deletedAt} is null`),
  ]
);

/**
 * `macro_batch` — a cooked/prepared batch of food: an INSTANCE with a lifecycle, not a timeless
 * catalog fact (which is why it is not a `macro_food` row). Made on a date, drawn against via
 * entries, finished, then never usable again — but still pointed to by every entry that drew
 * from it. Storage basis is per-100g, same as the catalog. See docs/batches-brief.md.
 */
export const macroBatch = pgTable(
  "macro_batch",
  {
    ...auditColumns(),
    // As Curtis says it ("taco chicken"). NOT unique: generations of the same name are separate
    // rows, related by name + dates only.
    name: text("name").notNull(),
    // LOCAL calendar date cooked. Orders generations of the same name.
    madeOn: date("made_on", { mode: "string" }).notNull(),
    // null = ACTIVE; set = finished on that date. Status is DERIVED from this, never stored.
    // Finished ≠ deleted: a finished batch stays referenced by history; soft-delete remains
    // for "this row shouldn't exist".
    finishedOn: date("finished_on", { mode: "string" }),
    // Total cooked weight, for advisory remaining-tracking (remaining = this − Σ drawn entries).
    initialGrams: real("initial_grams"),
    // The derivation, VERBATIM: { totalCookedGrams, components: [...] } as-computed at cook time.
    // Pure audit, the batch-level analog of labelBasis — never recomputed, components not
    // FK-validated. NOT a recipe system.
    basis: jsonb("basis"),
    note: text("note"),
    // Per-100g macros.
    ...nutritionColumns(),
  },
  (t) => [
    index("macro_batch_name_idx").on(t.name),
    // Serves the active-first listing (finished_on nulls + made_on ordering).
    index("macro_batch_finished_made_idx").on(t.finishedOn, t.madeOn),
  ]
);

/**
 * `macro_entry` — an immutable historical fact: the source of truth for what was consumed.
 * Macros are SNAPSHOTTED at log time as absolute values (quantity already applied) so later
 * edits to the food catalog never silently rewrite past days.
 */
export const macroEntry = pgTable(
  "macro_entry",
  {
    ...auditColumns(),
    // A short display label for the entry ("grilled chicken breast", "3 large eggs"). Makes an
    // entry self-describing even with no linked food; falls back to the food's name in the rollup.
    name: text("name"),
    // A LOCAL calendar date, not a timestamp. No entry time is stored (no meal slots).
    consumedOn: date("consumed_on", { mode: "string" }).notNull(),
    // Reference for "log that again". Nullable: an ad-hoc estimate may match no cataloged food.
    foodId: uuid("food_id").references(() => macroFood.id),
    // A draw against a cooked batch — parallel to foodId, mutually exclusive with it (an entry
    // drew from the catalog, or from a batch, or from neither; never both — see check below).
    batchId: uuid("batch_id").references(() => macroBatch.id),
    quantityGrams: real("quantity_grams").notNull(),
    // The schema's honesty about fuzziness — three coarse buckets:
    // 'measured' | 'estimated' | 'logged_serving'. Enforced by the Zod schema.
    confidence: text("confidence").notNull(),
    // Snapshotted ABSOLUTE macros for this entry (quantity applied).
    ...nutritionColumns(),
    // Load-bearing for estimated entries: captures what Curtis actually said, so the estimate
    // is auditable and re-estimable. On an estimate this is the source of truth for the numbers.
    note: text("note"),
  },
  (t) => [
    index("macro_entry_consumed_on_idx").on(t.consumedOn),
    check("macro_entry_food_xor_batch", sql`${t.foodId} is null or ${t.batchId} is null`),
  ]
);

/**
 * `macro_day_tag` — RETIRED (day-type deprecation). It selected which calorie target applied to a
 * day ('training'/'rest', absence meaning unspecified).
 * Nothing reads or writes it any more: training days are inferred from the lifting and rides
 * modules, and calorie cycling — the reason day-type existed — was dropped before it. Kept, with
 * its rows, purely as history. Do not wire it back up.
 */
export const macroDayTag = pgTable(
  "macro_day_tag",
  {
    ...auditColumns(),
    day: date("day", { mode: "string" }).notNull(),
    // 'training' | 'rest'. Extensible (e.g. 'big_training'); never a continuous adjustment.
    kind: text("kind").notNull(),
  },
  (t) => [
    // One live tag per day; partial so a day can be re-tagged after a soft-delete.
    uniqueIndex("macro_day_tag_day_key")
      .on(t.day)
      .where(sql`${t.deletedAt} is null`),
  ]
);

/**
 * `macro_target_profile` — dated target records. ONE target applies to every day: the profile in
 * effect on that date (latest effectiveFrom <= day) wins outright, since the day-type split that
 * once selected between a training and a rest profile is retired. Change the profile once and
 * every day from then on follows, without editing any day.
 */
export const macroTargetProfile = pgTable(
  "macro_target_profile",
  {
    ...auditColumns(),
    // RETIRED with day-type: legacy rows carry 'training'/'rest', new ones a constant. Resolution
    // ignores it — the latest profile by effectiveFrom applies to every day. Kept for history.
    kind: text("kind").notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    calories: real("calories"),
    proteinContent: real("protein_content"),
    fatContent: real("fat_content"),
    carbohydrateContent: real("carbohydrate_content"),
    // For anything target-ish not yet modeled.
    meta: jsonb("meta"),
  },
  (t) => [
    index("macro_target_profile_kind_effective_from_idx").on(t.kind, t.effectiveFrom),
  ]
);

/**
 * `weight_entry` — one body-weight measurement per day (weight module). A day's weight is noise;
 * the trend (a rolling average) is the truth — the average is derived in the repo, never stored.
 */
export const weightEntry = pgTable(
  "weight_entry",
  {
    ...auditColumns(),
    // Local calendar date of the weigh-in. One live weight per day (partial-unique below).
    measuredOn: date("measured_on", { mode: "string" }).notNull(),
    // Body weight in POUNDS, stored as a plain number ("lb" is display-only).
    weight: real("weight").notNull(),
    note: text("note"),
  },
  (t) => [
    index("weight_entry_measured_on_idx").on(t.measuredOn),
    uniqueIndex("weight_entry_measured_on_key")
      .on(t.measuredOn)
      .where(sql`${t.deletedAt} is null`),
  ]
);

/**
 * `shopping_item` — the single flat shopping list (shopping module). One grouping level:
 * `category` is a FREEFORM STRING, never an entity — grouping happens at read time. No quantity
 * column (the `text` line carries "2 dozen eggs"); no normalization, so deliberately NO uniqueness
 * constraint — an item is not an identity ("milk" may legitimately appear twice). Removal is the
 * standard `deletedAt` soft-delete, NOT a status value: `status` answers "where on the list?",
 * `deletedAt` answers "does this record exist?".
 */
export const shoppingItem = pgTable(
  "shopping_item",
  {
    ...auditColumns(),
    // Freeform group label ("Produce", "Frozen"). Grouped + sorted case-insensitively at read time.
    category: text("category").notNull(),
    // The freeform item line, carrying its own quantity detail ("2 dozen eggs"). No quantity column.
    text: text("text").notNull(),
    // 'needed' | 'bought'. Stored as text; the allowed values are enforced by the Zod schema.
    status: text("status").notNull().default("needed"),
    // Set to now() when checked off (needed -> bought); cleared on un-check. Drives the 7-day window.
    checkedAt: timestamp("checked_at", { withTimezone: true }),
  },
  (t) => [
    // Active-list read: live + needed, grouped/ordered by category then text.
    index("shopping_item_active_idx")
      .on(t.category, t.text)
      .where(sql`${t.deletedAt} is null and ${t.status} = 'needed'`),
    // Recently-bought read: live + bought, windowed + ordered by checkedAt.
    index("shopping_item_bought_idx")
      .on(t.checkedAt)
      .where(sql`${t.deletedAt} is null and ${t.status} = 'bought'`),
  ]
);

/**
 * `device_tokens` — device & service credentials (CONVENTIONS §2). DISTINCT, by design, from the
 * skill API's static env tokens (`JMW_API_KEY`/`JMW_AGENT_TOKEN`), which are never stored. These —
 * hashed, scoped, individually revocable — guard `/api/panel/**` (panel-contract §3) and, via
 * `requireScope`, exactly the module routes allowlisted for the iOS app (`docs/ios-app.md` §3.4). The raw token is shown once at creation and NEVER stored; only its sha256 hash is.
 * `revoked_at IS NOT NULL` ⇒ inactive (401), independent of the soft-delete `deleted_at`.
 */
export const deviceToken = pgTable(
  "device_tokens",
  {
    ...auditColumns(),
    // 'kitchen-panel' (panel:read + panel:write:shopping) | 'justmy-recipes' (panel:write:recipe)
    // | 'iphone' (the module :read scopes + weight:write + shopping:write).
    name: text("name").notNull(),
    // sha256(raw token) as hex. Looked up directly; the raw token never touches the database.
    tokenHash: text("token_hash").notNull(),
    // Granted scopes, e.g. {panel:read,panel:write:shopping}. Allowed values enforced by DEVICE_SCOPES.
    scopes: text("scopes").array().notNull(),
    // Best-effort "last used" stamp. NEVER written on the version-poll path (would defeat autosuspend).
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    // null = active. Set to revoke a device without deleting its audit row.
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    // A child token (`docs/ios-app.md` §3.3.7): a narrower credential a device minted for itself,
    // e.g. the phone's weigh-in token for Siri. It is live only while its parent is, and can't mint
    // children of its own. null = an ordinary, top-level token.
    parentId: uuid("parent_id"),
  },
  (t) => [uniqueIndex("device_tokens_token_hash_idx").on(t.tokenHash), index("device_tokens_parent_id_idx").on(t.parentId)]
);

/**
 * `oauth_grants` — one row per approval of an MCP client (`docs/mcp.md` §3). DISTINCT, by design,
 * from `device_tokens`: a grant's credentials rotate and expire, and they are accepted by `/mcp`
 * and nowhere else — a grant can never pass `requireScope` on the token API, and a device token can
 * never open `/mcp`, because neither lookup reads the other's table.
 *
 * A row's life: created at consent holding a one-time authorization code; the token endpoint
 * redeems the code for an access token (short-lived) and a refresh token (rotated on every use).
 * Only sha256 hashes are stored; no raw credential ever lands here. `revoked_at IS NOT NULL` ⇒ dead
 * for good (401 at `/mcp`, `invalid_grant` at the token endpoint), independent of `deleted_at`.
 */
export const oauthGrant = pgTable(
  "oauth_grants",
  {
    ...auditColumns(),
    // Shown on the devices page: the host that received the code, e.g. 'claude.ai'.
    name: text("name").notNull(),
    // The client's identifier as presented at authorization: an id from `/oauth/register` or a
    // Client ID Metadata Document URL. A label, not a secret; the redirect allowlist is the check.
    clientId: text("client_id").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    // RFC 8707: the MCP endpoint this grant was issued for, e.g. 'https://justmy.website/mcp'.
    resource: text("resource").notNull(),
    // Granted scopes, a subset of MCP_SCOPES (read-only module scopes).
    scopes: text("scopes").array().notNull(),
    // The authorization code (hash), its PKCE S256 challenge, and its short expiry. `code_used_at`
    // makes it single-use; a second redemption revokes the grant.
    codeHash: text("code_hash").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }).notNull(),
    codeUsedAt: timestamp("code_used_at", { withTimezone: true }),
    // The current access token (hash) and when it stops working. null until the code is redeemed.
    accessHash: text("access_hash"),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    // The current refresh token (hash), the one it replaced, and when that rotation happened: a
    // replaced token presented again after a short grace is treated as theft and revokes the grant.
    refreshHash: text("refresh_hash"),
    prevRefreshHash: text("prev_refresh_hash"),
    refreshRotatedAt: timestamp("refresh_rotated_at", { withTimezone: true }),
    // Best-effort "last used" stamp, written after the response.
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    // null = active. Set to revoke a grant without deleting its audit row.
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("oauth_grants_code_hash_idx").on(t.codeHash),
    uniqueIndex("oauth_grants_access_hash_idx").on(t.accessHash),
    uniqueIndex("oauth_grants_refresh_hash_idx").on(t.refreshHash),
    index("oauth_grants_prev_refresh_hash_idx").on(t.prevRefreshHash),
  ]
);

/**
 * `panel_state` — the panel's single active recipe (panel-contract §6.2). Deliberately NOT the usual
 * `auditColumns` shape: it's a SINGLETON config row (`id` int, default 1), not an entry table. No
 * uuid, no soft-delete — the empty state is `active_recipe IS NULL`, not a deleted row. A second
 * panel would add a `panel_id` column (contract §10), not a second table.
 *
 * `active_recipe` is the RAW payload exactly as received (unknown JSON-LD + `notes`) — fields the
 * viewer doesn't render yet (e.g. `image`) ride along untouched. `active_recipe_norm` is the flat,
 * viewer-ready shape (contract §6.4), computed once on receive so the panel never branches on
 * schema.org raggedness. Snapshot semantics: what was sent is what's cooked until re-sent.
 */
export const panelState = pgTable("panel_state", {
  id: integer("id").primaryKey().default(1),
  activeRecipe: jsonb("active_recipe"), // raw payload as received, unmodified; null = nothing sent
  activeRecipeNorm: jsonb("active_recipe_norm"), // normalized view the panel renders (§6.4); null if none
  sourceUrl: text("source_url"),
  setAt: timestamp("set_at", { withTimezone: true }), // when the active recipe was last set; null if none
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

/**
 * `lifting_session` — one row per Hevy workout (lifting module, the first INGESTION module). The
 * facts originate in Hevy and arrive over the webhook + API pull; `hevyId` is the natural key.
 * `rawPayload` keeps the verbatim workout JSON so skipped fields can be re-derived later. This row
 * is STABLE across re-pulls (upserted by `hevyId`, never deleted by a re-pull) — which is why the
 * annotation note (below) can hold a plain FK to it. See docs/lifting-model.md.
 */
export const liftingSession = pgTable(
  "lifting_session",
  {
    ...auditColumns(),
    // The Hevy workout id + natural key. Partial-unique among live rows (upsert, never duplicate).
    hevyId: text("hevy_id").notNull(),
    title: text("title"),
    // Session start — the journal sort key. Duration is derived (endedAt − startedAt), never stored.
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // Hevy's own workout-level note — DISTINCT from our `session_notes` annotation (that's ours).
    description: text("description"),
    // Hevy's `updated_at`; lets a re-pull skip the child rebuild when it hasn't advanced.
    hevyUpdatedAt: timestamp("hevy_updated_at", { withTimezone: true }),
    // The verbatim Hevy workout JSON, stored losslessly.
    rawPayload: jsonb("raw_payload").notNull(),
  },
  (t) => [
    index("lifting_session_started_at_idx").on(t.startedAt),
    uniqueIndex("lifting_session_hevy_id_key")
      .on(t.hevyId)
      .where(sql`${t.deletedAt} is null`),
  ]
);

/**
 * `lifting_exercise` — one row per exercise instance within a session. A NORMALIZED PROJECTION of
 * `rawPayload`, rebuilt wholesale on re-pull (delete+reinsert inside the upsert batch) — so it
 * carries NO soft-delete of its own: `id` + `createdAt` only. Cascades from the session.
 */
export const liftingExercise = pgTable(
  "lifting_exercise",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => liftingSession.id, { onDelete: "cascade" }),
    // Order within the session.
    index: integer("index").notNull(),
    // Hevy's STABLE exercise id — what threads a lift across sessions (progression & PRs). Nullable
    // only defensively; the API supplies it on every exercise.
    exerciseTemplateId: text("exercise_template_id"),
    title: text("title").notNull(),
    notes: text("notes"),
    // Hevy's superset grouping id (co-performed exercises).
    supersetGroup: integer("superset_group"),
  },
  (t) => [
    index("lifting_exercise_session_id_index_idx").on(t.sessionId, t.index),
    index("lifting_exercise_template_id_idx").on(t.exerciseTemplateId),
  ]
);

/**
 * `lifting_set` — one row per set. Same rebuilt-projection rules as `lifting_exercise` (no
 * soft-delete). `sessionId` is denormalized so per-session volume is a single-table scan. Only
 * `set_type = 'normal'` counts as a working set for volume/e1RM/PRs. Any of weight/reps/rpe/
 * distance/duration may be null (a timed cardio set carries only `duration_seconds`).
 */
export const liftingSet = pgTable(
  "lifting_set",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => liftingExercise.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => liftingSession.id, { onDelete: "cascade" }),
    index: integer("index").notNull(),
    // 'normal' | 'warmup' | 'failure' | 'dropset' (Hevy `type`). Enforced by Zod, not a DB enum.
    setType: text("set_type").notNull(),
    weightKg: real("weight_kg"),
    reps: integer("reps"),
    rpe: real("rpe"),
    distanceMeters: real("distance_meters"),
    durationSeconds: integer("duration_seconds"),
  },
  (t) => [index("lifting_set_exercise_id_idx").on(t.exerciseId)]
);

/**
 * `lifting_session_note` — the annotation layer: the ONLY table this module writes to from a
 * surface, and untouched by a re-pull. Full audit columns (this is OUR data — soft-delete +
 * updatedAt). 1:1 with a session (partial-unique on `session_id`). `session_notes`/`quality` are
 * Curtis's; `interpretation`/`focus` are Claude's; `interpretedAt` drives the un-interpreted queue.
 * Ownership is a CONVENTION (CONVENTIONS §1), not a DB constraint.
 */
export const liftingSessionNote = pgTable(
  "lifting_session_note",
  {
    ...auditColumns(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => liftingSession.id, { onDelete: "cascade" }),
    sessionNotes: text("session_notes"),
    interpretation: text("interpretation"),
    // Set whenever `interpretation` is written; its presence is the `interpreted` flag.
    interpretedAt: timestamp("interpreted_at", { withTimezone: true }),
    // A `liftingFocus` value; allowed values enforced by Zod.
    focus: text("focus"),
    // Curtis's subjective 1..5 score; enforced by Zod.
    quality: integer("quality"),
  },
  (t) => [
    uniqueIndex("lifting_session_note_session_id_key")
      .on(t.sessionId)
      .where(sql`${t.deletedAt} is null`),
  ]
);

/**
 * `lifting_goal` — the module-level goal statement: prose describing what the training is FOR right
 * now. Not part of the annotation layer (that's per-session); this sits beside the sessions and is
 * the frame they're read against. Dated records, same pattern as `macro_target_profile`: the goal in
 * force on any date is the latest `effectiveFrom` on/before it, so superseding a goal never erases
 * what the previous block was aiming at — an old interpretation stays legible against the goal that
 * actually applied when it was written. One live goal per date (partial-unique), so re-stating the
 * goal the same day replaces rather than stacks. Written by BOTH surfaces (web + agent).
 */
export const liftingGoal = pgTable(
  "lifting_goal",
  {
    ...auditColumns(),
    // Local calendar date the goal takes effect. A future date post-dates a planned block change.
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    // The goal itself — freeform prose, deliberately unstructured (see docs/lifting-model.md).
    statement: text("statement").notNull(),
  },
  (t) => [
    index("lifting_goal_effective_from_idx").on(t.effectiveFrom),
    uniqueIndex("lifting_goal_effective_from_key")
      .on(t.effectiveFrom)
      .where(sql`${t.deletedAt} is null`),
  ]
);

/**
 * `ride` — one row per ingested Garmin FIT activity (rides module, the second ingestion module
 * and the first with a BINARY input). Every parsed column is an ingested fact — immutable from
 * the surfaces, rewritten only by reprocessing the raw file (kept forever in Vercel Blob at
 * `blobKey`). Exactly two columns are surface-writable: `name` and `note` (the human layer).
 * Named `ride` deliberately — any Garmin activity lands here (`sport` keeps it honest), but
 * riding is the module's reason for existing. See docs/rides-model.md.
 */
export const ride = pgTable(
  "ride",
  {
    ...auditColumns(),
    // sha256 of the FIT bytes — the primary dedupe key. Re-uploading the same file (the v2
    // daemon will, forever) is idempotent: return the existing row, never duplicate.
    fileHash: text("file_hash").notNull(),
    // Session start (UTC instant) — the sort key. With deviceSerial, the secondary dedupe:
    // the same activity re-exported with different bytes.
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    // The ride's LOCAL calendar date, from the file's own activity.localTimestamp (the device
    // knew where it was) — stored because it cannot be recomputed from startedAt without a
    // timezone guess. This is the log's grouping date ("Tuesday's ride").
    localDate: date("local_date", { mode: "string" }).notNull(),
    // Where the raw FIT lives in Vercel Blob: `rides/<fileHash>.fit` (deterministic → a
    // crashed ingest retries idempotently).
    blobKey: text("blob_key").notNull(),
    // Device identity, from fileIdMesgs. `deviceProduct` prefers the readable garminProduct
    // string ("instinct3Amoled50mm") over the numeric product code.
    deviceManufacturer: text("device_manufacturer"),
    deviceProduct: text("device_product"),
    deviceSerial: text("device_serial"),
    // Garmin's classification, verbatim ("cycling"/"mountain"), plus the device profile name
    // ("MTB") — the display fallback of choice for unnamed rides.
    sport: text("sport").notNull(),
    subSport: text("sub_sport"),
    sportProfileName: text("sport_profile_name"),
    // Durations are the only universally-present summary facts. Seconds, SI throughout —
    // display units (mi/ft/mph) are a UI concern, like lb in lifting.
    elapsedSeconds: real("elapsed_seconds").notNull(),
    movingSeconds: real("moving_seconds").notNull(),
    // Everything below is nullable — honesty about what a given device captured (a watch ride
    // has no power; a trainer ride has no GPS; a hike has neither).
    distanceMeters: real("distance_meters"),
    totalAscentMeters: real("total_ascent_meters"),
    totalDescentMeters: real("total_descent_meters"),
    avgPowerWatts: real("avg_power_watts"),
    maxPowerWatts: real("max_power_watts"),
    // Stored because the DEVICE computed it (an ingested fact); this module computes no power
    // model of its own.
    normalizedPowerWatts: real("normalized_power_watts"),
    avgHeartRate: integer("avg_heart_rate"),
    maxHeartRate: integer("max_heart_rate"),
    avgCadence: real("avg_cadence"),
    maxCadence: real("max_cadence"),
    avgSpeedMps: real("avg_speed_mps"),
    maxSpeedMps: real("max_speed_mps"),
    // kcal — the same energy unit as macros.
    calories: integer("calories"),
    avgTemperatureC: real("avg_temperature_c"),
    // The session-referenced timeInZone message VERBATIM: seconds-per-zone plus the boundaries
    // it was computed with. Kept because it's a histogram of measurements (avgHeartRate with
    // shape), not a model score — and self-describing, so a later zone-config change never
    // falsifies old rides.
    timeInHrZone: jsonb("time_in_hr_zone"),
    // The decoded session message verbatim — where Garmin's training-load numbers, MTB
    // grit/flow totals, and the GPS bounding box deliberately stay: present in data, absent
    // from schema and UI. The Blob is the authoritative raw; this is convenience.
    rawSession: jsonb("raw_session"),
    // The human layer — the ONLY surface-writable columns.
    name: text("name"),
    note: text("note"),
    // Leave this ride out of every total (weekly rollup, stats, bike mileage) while the log still
    // lists it: the way to say "part of this isn't a ride" (a recorded drive home) without
    // touching a measured number (#139).
    excludeFromStats: boolean("exclude_from_stats").notNull().default(false),
    // Cut time ranges: parts of the recording that weren't riding (a drive), #150 /
    // docs/archive/ride-cuts-spec.md. Human layer. Null = never reviewed; [] = reviewed, nothing cut.
    cuts: jsonb("cuts"),
    // DERIVED from the raw file whenever `cuts` changes (and on reprocess): the ride's facts
    // without the cut ranges, plus what was removed. Null when nothing is cut. Never written by a
    // surface. Reads that sum (the weekly rollup) coalesce it over the device columns.
    cutFacts: jsonb("cut_facts"),
  },
  (t) => [
    index("ride_started_at_idx").on(t.startedAt),
    index("ride_sport_idx").on(t.sport),
    // Unique among live rows so a soft-deleted bad upload can be re-ingested.
    uniqueIndex("ride_file_hash_key")
      .on(t.fileHash)
      .where(sql`${t.deletedAt} is null`),
    // Same activity, different bytes (a re-export). NULL serials never collide (Postgres
    // treats index NULLs as distinct) — fileHash still catches exact dupes for them.
    uniqueIndex("ride_started_at_device_serial_key")
      .on(t.startedAt, t.deviceSerial)
      .where(sql`${t.deletedAt} is null`),
  ]
);

/**
 * `ride_stream` — the downsampled time series, 1:1 with a ride. A PROJECTION of the raw file,
 * rebuilt wholesale on reprocess (like lifting's exercise/set children) — so `id` + `createdAt`
 * only, no soft-delete; cascades from the ride. `data` holds aligned arrays keyed by channel
 * (`t` = seconds from start; null = gap — Garmin smart recording is irregular, 1–12 s observed).
 */
export const rideStream = pgTable(
  "ride_stream",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    rideId: uuid("ride_id")
      .notNull()
      .references(() => ride.id, { onDelete: "cascade" }),
    // The downsample bucket width — 10 s in v1.
    resolutionSeconds: integer("resolution_seconds").notNull(),
    // { t: [...], heartRate: [...], lat: [...], ... } — absent key = channel never recorded.
    data: jsonb("data").notNull(),
  },
  (t) => [uniqueIndex("ride_stream_ride_id_key").on(t.rideId)]
);

/**
 * `ride_jump` — one row per jump the device detected (Garmin Edge MTB rides, #162). A PROJECTION of
 * the raw file like `ride_stream`: rebuilt wholesale on reprocess, `id` + `createdAt` only, no
 * soft-delete, cascades from the ride. Measurements only: "doubtful" (a likely roller) is computed
 * on read (src/lib/rides/jumps.ts), never stored.
 */
export const rideJump = pgTable(
  "ride_jump",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    rideId: uuid("ride_id")
      .notNull()
      .references(() => ride.id, { onDelete: "cascade" }),
    // Seconds from the ride's startedAt (the stream's clock).
    offsetSeconds: real("offset_seconds").notNull(),
    lat: doublePrecision("lat"),
    lon: doublePrecision("lon"),
    // The device's speed × hang time, not a separate measurement.
    distanceMeters: real("distance_meters"),
    hangTimeSeconds: real("hang_time_seconds"),
    // Garmin's per-jump score.
    score: real("score"),
    speedMps: real("speed_mps"),
  },
  (t) => [index("ride_jump_ride_id_idx").on(t.rideId, t.offsetSeconds)]
);

export type MacroFood = typeof macroFood.$inferSelect;
export type NewMacroFood = typeof macroFood.$inferInsert;
export type MacroEntry = typeof macroEntry.$inferSelect;
export type NewMacroEntry = typeof macroEntry.$inferInsert;
/**
 * `vitals_day` — one row per calendar day of Garmin measurements (vitals module,
 * docs/vitals-model.md). The module's principle is **measurements, not verdicts**: no score
 * column exists here by design (no training readiness, Body Battery, stress, VO2max, FTP, sleep
 * grade). Those arrive in the payload and stay buried in `rawPayload`, which nothing reads.
 *
 * ONE WRITER: the Garmin daemon, via `POST /api/vitals` with the scoped publisher token. There is
 * no human write path — an HRV cannot be hand-typed — so there is no PATCH; corrections happen by
 * REPROCESSING `rawPayload`, exactly as a ride is reprocessed from its stored FIT file.
 *
 * Every measurement column is NULLABLE and that is load-bearing: null means "not measured" (watch
 * off, no sleep recorded, never synced) and must never render as 0.
 */
export const vitalsDay = pgTable(
  "vitals_day",
  {
    ...auditColumns(),
    // The local calendar date. ONE live row per day (partial-unique below) with upsert semantics:
    // Garmin REVISES a day after the fact — sleep is finalized in the morning, resting HR updates
    // late — so the daemon re-polls a trailing window and the newest poll wins.
    measuredOn: date("measured_on", { mode: "string" }).notNull(),

    // Sleep. Stage seconds are Garmin's classification, not a measurement (see the model doc);
    // stored as given and never rebalanced to sum to the total.
    sleepTotalSeconds: integer("sleep_total_seconds"),
    sleepDeepSeconds: integer("sleep_deep_seconds"),
    sleepLightSeconds: integer("sleep_light_seconds"),
    sleepRemSeconds: integer("sleep_rem_seconds"),
    sleepAwakeSeconds: integer("sleep_awake_seconds"),
    napSeconds: integer("nap_seconds"),
    sleepStartAt: timestamp("sleep_start_at", { withTimezone: true }),
    sleepEndAt: timestamp("sleep_end_at", { withTimezone: true }),
    sleepSpo2Avg: real("sleep_spo2_avg"),
    sleepSpo2Low: real("sleep_spo2_low"),
    sleepRespirationAvg: real("sleep_respiration_avg"),

    // HRV in MILLISECONDS — a measurement, unlike Garmin's "HRV status" verdict which is dropped.
    hrvLastNightMs: integer("hrv_last_night_ms"),
    hrvLastNight5MinHighMs: integer("hrv_last_night_5min_high_ms"),

    restingHeartRate: integer("resting_heart_rate"),
    minHeartRate: integer("min_heart_rate"),
    maxHeartRate: integer("max_heart_rate"),

    spo2Avg: real("spo2_avg"),
    spo2Low: real("spo2_low"),
    respirationWakingAvg: real("respiration_waking_avg"),
    respirationLow: real("respiration_low"),
    respirationHigh: real("respiration_high"),

    // Steps and floors are measured. Distance is NOT stored (steps x estimated stride). Intensity
    // minutes are HR-zone-counted, kept on the same reasoning as the rides HR-zone histogram.
    steps: integer("steps"),
    floorsAscended: real("floors_ascended"),
    intensityMinutesModerate: integer("intensity_minutes_moderate"),
    intensityMinutesVigorous: integer("intensity_minutes_vigorous"),

    // The lossless source (as the FIT file is for rides, rawPayload for lifting): verbatim Garmin
    // responses, so dropped fields can be back-filled later without re-polling a rate-limited API.
    rawPayload: jsonb("raw_payload").notNull(),
  },
  (t) => [
    index("vitals_day_measured_on_idx").on(t.measuredOn),
    uniqueIndex("vitals_day_measured_on_key")
      .on(t.measuredOn)
      .where(sql`${t.deletedAt} is null`),
  ]
);

export type MacroBatch = typeof macroBatch.$inferSelect;
export type NewMacroBatch = typeof macroBatch.$inferInsert;
export type MacroDayTag = typeof macroDayTag.$inferSelect;
export type NewMacroDayTag = typeof macroDayTag.$inferInsert;
export type MacroTargetProfile = typeof macroTargetProfile.$inferSelect;
export type NewMacroTargetProfile = typeof macroTargetProfile.$inferInsert;
export type WeightEntry = typeof weightEntry.$inferSelect;
export type NewWeightEntry = typeof weightEntry.$inferInsert;
export type ShoppingItem = typeof shoppingItem.$inferSelect;
export type NewShoppingItem = typeof shoppingItem.$inferInsert;
export type DeviceToken = typeof deviceToken.$inferSelect;
export type NewDeviceToken = typeof deviceToken.$inferInsert;
export type PanelState = typeof panelState.$inferSelect;
export type NewPanelState = typeof panelState.$inferInsert;
export type LiftingSession = typeof liftingSession.$inferSelect;
export type NewLiftingSession = typeof liftingSession.$inferInsert;
export type LiftingExercise = typeof liftingExercise.$inferSelect;
export type NewLiftingExercise = typeof liftingExercise.$inferInsert;
export type LiftingSet = typeof liftingSet.$inferSelect;
export type NewLiftingSet = typeof liftingSet.$inferInsert;
export type LiftingSessionNote = typeof liftingSessionNote.$inferSelect;
export type NewLiftingSessionNote = typeof liftingSessionNote.$inferInsert;
export type LiftingGoal = typeof liftingGoal.$inferSelect;
export type NewLiftingGoal = typeof liftingGoal.$inferInsert;
export type Ride = typeof ride.$inferSelect;
export type NewRide = typeof ride.$inferInsert;
export type RideStream = typeof rideStream.$inferSelect;
export type RideJump = typeof rideJump.$inferSelect;
export type NewRideStream = typeof rideStream.$inferInsert;
export type VitalsDay = typeof vitalsDay.$inferSelect;
export type NewVitalsDay = typeof vitalsDay.$inferInsert;

/**
 * `garage_bike` — a bike Curtis owns (garage module, docs/garage-model.md). `name` is the nickname
 * (the model name until Curtis renames it). A retired bike keeps its ride tags but loses its
 * profile rules and is offered for no new tags.
 */
export const garageBike = pgTable(
  "garage_bike",
  {
    ...auditColumns(),
    name: text("name").notNull(),
    brand: text("brand").notNull(),
    model: text("model").notNull(),
    modelYear: integer("model_year").notNull(),
    note: text("note"),
    retiredOn: date("retired_on", { mode: "string" }),
    // What kind of bike: mtb | gravel_road | bmx. A ride's type in the stats comes from its bike's
    // kind (not the watch profile, which says nothing reliable about the bike). Null = not set.
    kind: text("kind"),
  },
  (t) => [uniqueIndex("garage_bike_name_key").on(sql`lower(${t.name})`).where(sql`${t.deletedAt} is null`)]
);

/**
 * `garage_profile` — the auto-tag rules: a device activity profile ("GRAVEL") that means one bike,
 * matched against a ride's `sportProfileName` case-insensitively. A bike may claim several (the Edge
 * says MOUNTAIN where the Instinct says MTB); a profile names at most one bike.
 */
export const garageProfile = pgTable(
  "garage_profile",
  {
    ...auditColumns(),
    profile: text("profile").notNull(),
    bikeId: uuid("bike_id")
      .notNull()
      .references(() => garageBike.id),
  },
  (t) => [uniqueIndex("garage_profile_profile_key").on(sql`lower(${t.profile})`).where(sql`${t.deletedAt} is null`)]
);

/**
 * `garage_ride` — which bike a ride was on. `activityId` is the ride's id in the rides module,
 * opaque (no foreign key — the row lives in another module, CONVENTIONS §9). The ride facts the
 * garage needs are COPIED in at write time (snapshotted), never read live, so the garage answers
 * its own reads (per-bike totals) with no dependency on rides. `assignedBy`: 'rule' | 'manual' |
 * 'backfill' (enforced by Zod); a person beats a rule — rules only ever touch 'rule' rows.
 */
export const garageRide = pgTable(
  "garage_ride",
  {
    ...auditColumns(),
    activityId: uuid("activity_id").notNull(),
    bikeId: uuid("bike_id")
      .notNull()
      .references(() => garageBike.id),
    assignedBy: text("assigned_by").notNull(),
    // The matched profile for a rule tag, why for a backfill tag, null for a manual one.
    reason: text("reason"),
    localDate: date("local_date", { mode: "string" }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    sportProfileName: text("sport_profile_name"),
    movingSeconds: real("moving_seconds").notNull(),
    distanceMeters: real("distance_meters"),
    // The ride's exclude-from-stats flag, copied like the facts above; refreshed whenever a
    // surface hands the ride over again. An excluded ride stays tagged but leaves bike totals.
    excludeFromStats: boolean("exclude_from_stats").notNull().default(false),
  },
  (t) => [
    // A ride is on at most one bike.
    uniqueIndex("garage_ride_activity_key").on(t.activityId).where(sql`${t.deletedAt} is null`),
    index("garage_ride_bike_idx").on(t.bikeId, t.localDate).where(sql`${t.deletedAt} is null`),
  ]
);

export type GarageBike = typeof garageBike.$inferSelect;
export type NewGarageBike = typeof garageBike.$inferInsert;
export type GarageProfile = typeof garageProfile.$inferSelect;
export type GarageRide = typeof garageRide.$inferSelect;
export type NewGarageRide = typeof garageRide.$inferInsert;

// --- Trails (docs/trails-model.md) -------------------------------------------------------------

/**
 * `trail` — a trail Curtis named by marking a stretch of one ride. A logging module's own facts:
 * the name and labels (the human layer) and the line, copied at full detail from the marked ride's
 * raw file and fixed until he replaces it from another ride. `line` runs in the direction it was
 * marked ("forward"). `bounds` is derived from `line` at write time so candidate filtering is one
 * box test. `source` says where the line came from; `lineVersion` bumps when it's replaced.
 */
export const trail = pgTable(
  "trail",
  {
    ...auditColumns(),
    name: text("name").notNull(),
    // Free-text grouping ("Walnut Creek"); null = ungrouped.
    system: text("system"),
    // green | blue | black | double_black (enforced by Zod); the trail's posted rating. Null = not set.
    difficulty: text("difficulty"),
    note: text("note"),
    line: jsonb("line").notNull(),
    lengthMeters: real("length_meters").notNull(),
    bounds: jsonb("bounds").notNull(),
    source: jsonb("source").notNull(),
    lineVersion: integer("line_version").notNull().default(1),
  },
  (t) => [
    // A name is unique within its system (two "Main Loop"s can live in different parks).
    uniqueIndex("trail_name_key")
      .on(sql`lower(${t.name})`, sql`lower(coalesce(${t.system}, ''))`)
      .where(sql`${t.deletedAt} is null`),
  ]
);

/**
 * `trail_pass` — one time a ride covered a whole trail. A projection: written only by the matching
 * surface (`src/lib/surfaces/trail-matching.ts`), rebuilt wholesale per trail or per ride, never by
 * a person. `rideId` is the ride's id in the rides module, opaque (no foreign key, CONVENTIONS §9);
 * the ride facts a pass needs are copied in when it's matched, never read live.
 */
export const trailPass = pgTable(
  "trail_pass",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    trailId: uuid("trail_id")
      .notNull()
      .references(() => trail.id, { onDelete: "cascade" }),
    rideId: uuid("ride_id").notNull(),
    lineVersion: integer("line_version").notNull(),
    // forward | reverse (enforced by Zod): against the direction the trail was marked.
    direction: text("direction").notNull(),
    startSeconds: real("start_seconds").notNull(),
    endSeconds: real("end_seconds").notNull(),
    movingSeconds: real("moving_seconds").notNull(),
    elapsedSeconds: real("elapsed_seconds").notNull(),
    distanceMeters: real("distance_meters").notNull(),
    jumps: integer("jumps").notNull(),
    doubtfulJumps: integer("doubtful_jumps").notNull(),
    rideLocalDate: date("ride_local_date", { mode: "string" }).notNull(),
    rideStartedAt: timestamp("ride_started_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("trail_pass_trail_idx").on(t.trailId, t.rideStartedAt),
    index("trail_pass_ride_idx").on(t.rideId),
    uniqueIndex("trail_pass_key").on(t.trailId, t.rideId, t.startSeconds),
  ]
);

export type Trail = typeof trail.$inferSelect;
export type NewTrail = typeof trail.$inferInsert;
export type TrailPass = typeof trailPass.$inferSelect;
export type NewTrailPass = typeof trailPass.$inferInsert;
