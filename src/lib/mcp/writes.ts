import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { GarageError, createBike, patchBike } from "@/lib/garage/repo";
import { bikeCreateSchema, bikePatchSchema } from "@/lib/garage/schema";
import { isValidDate } from "@/lib/http/params";
import { catchUp, patchAnnotation, setGoal, softDeleteSession } from "@/lib/lifting/repo";
import { liftingAnnotationPatchSchema, liftingGoalCreateSchema } from "@/lib/lifting/schema";
import {
  MacroDomainError,
  createBatch,
  createEntries,
  createFood,
  createTargetProfile,
  patchBatch,
  patchEntry as patchMacroEntry,
  patchFood,
  softDeleteEntry as softDeleteMacroEntry,
} from "@/lib/macros/repo";
import {
  batchCreateSchema,
  batchPatchSchema,
  entryCreateBatchSchema,
  entryPatchSchema,
  foodCreateSchema,
  foodPatchSchema,
  targetProfileCreateSchema,
} from "@/lib/macros/schema";
import { CutError, updateRide } from "@/lib/rides/ingest";
import { softDeleteRide } from "@/lib/rides/repo";
import { ridePatchSchema } from "@/lib/rides/schema";
import { addItem, patchItem, softDeleteItem } from "@/lib/shopping/repo";
import { shoppingCreateSchema, shoppingPatchSchema } from "@/lib/shopping/schema";
import { applyBikeRules, refreshRideTag, tagRide } from "@/lib/surfaces/garage-tagging";
import { forgetRideQuietly, matchRideQuietly, updateTrail } from "@/lib/surfaces/trail-matching";
import { softDeleteTrail, TrailError } from "@/lib/trails/repo";
import { trailFieldsPatchSchema, trailFieldsSchema } from "@/lib/trails/schema";
import { resolveUsdaFood } from "@/lib/usda/resolve";
import { normalizeGarminDay } from "@/lib/vitals/normalize";
import { getRawPayload, softDeleteDay, toView as vitalsView, upsertDay } from "@/lib/vitals/repo";
import { getEntryByDay, patchEntry as patchWeightEntry, setWeight, softDeleteEntry as softDeleteWeightEntry } from "@/lib/weight/repo";
import { weightCreateSchema, weightPatchSchema } from "@/lib/weight/schema";
import { date, id, NOT_FOUND, Refused, type WriteRefusal, writer } from "./tool-kit";

/**
 * The MCP surface's write tools (`docs/mcp-writes-spec.md`, `docs/mcp.md` §4b). Each one does what
 * its API route does, in the same order: the module's own `schema.parse`, then the same `repo`
 * function. A tool's published input is the module schema's own shape (spread from it, so a field
 * can't be added to one and not the other), with dates and ids swapped for the light refinements
 * the read tools use, to keep the tool list small. The module schema is what validates.
 *
 * `_save` tools add without an `id` and change with one; a module that only changes (rides, lifting
 * sessions, macros entries) requires the `id`. `remove` is the one tool that takes anything away,
 * always a soft delete. Measured facts (a ride's numbers, a watch day, a lift's sets) have no tool.
 */

const garageRefusal: WriteRefusal = (e) => (e instanceof GarageError ? `Not saved: ${e.message}` : null);
const macrosRefusal: WriteRefusal = (e) => (e instanceof MacroDomainError ? `Not saved: ${e.message}` : null);
const cutRefusal: WriteRefusal = (e) => (e instanceof CutError ? `Not saved: ${e.message}` : null);
const trailRefusal: WriteRefusal = (e) => (e instanceof TrailError ? `Not saved: ${e.message}` : null);

/** A change with nothing in it is a mistake worth saying, not a silent no-op. */
function changes<T extends Record<string, unknown>>(fields: T): T {
  if (Object.values(fields).every((v) => v === undefined)) throw new Refused("Nothing to change: give at least one field besides `id`.");
  return fields;
}

const optionalDate = date.optional();
/**
 * An audit record kept verbatim (a food's printed label, a batch's working). Published as a plain
 * object, not its eight-nutrient shape, to keep the tool list small; the module schema still
 * validates every field of it, strictly.
 */
const auditRecord = (what: string) => z.record(z.string(), z.unknown()).nullish().describe(what);
const nullableDate = date.nullish();
const SAVE = "Without `id` it adds; with `id` it changes only the fields given (null clears a nullable field).";

/** The fields of a macros entry, as logged: the module's entry shape with light dates and ids. */
const entryFields = {
  ...entryPatchSchema.shape,
  consumedOn: optionalDate,
  foodId: id.nullish(),
  batchId: id.nullish(),
};

/** What `remove` can take away, each with its module's write scope and its soft delete. */
const REMOVABLE = {
  weight_entry: { scope: "weight:write", byDate: false, remove: softDeleteWeightEntry },
  shopping_item: { scope: "shopping:write", byDate: false, remove: softDeleteItem },
  ride: {
    scope: "rides:write",
    byDate: false,
    remove: async (id: string) => {
      const gone = await softDeleteRide(id);
      if (gone) await forgetRideQuietly(id);
      return gone;
    },
  },
  lifting_session: { scope: "lifting:write", byDate: false, remove: softDeleteSession },
  vitals_day: { scope: "vitals:write", byDate: true, remove: softDeleteDay },
  macros_entry: { scope: "macros:write", byDate: false, remove: softDeleteMacroEntry },
  trail: { scope: "trails:write", byDate: false, remove: softDeleteTrail },
} as const;
type Removable = keyof typeof REMOVABLE;

export function registerWriteTools(server: McpServer): void {
  // --- Weight ---

  writer(server, {
    name: "weight_save",
    scope: "weight:write",
    title: "Log or correct a weigh-in",
    description:
      `A weigh-in: \`measuredOn\` (the local date), \`weight\` in pounds, optional \`note\`. ${SAVE} Adding is an ` +
      "upsert by date: a second weigh-in on the same day replaces the first. Returns the entry.",
    input: { id: id.optional().describe("A weigh-in's id, to change it."), ...weightPatchSchema.shape, measuredOn: optionalDate },
    idempotent: true,
    write: async ({ id: target, ...fields }) => {
      if (!target) return setWeight(weightCreateSchema.parse(fields));
      const patch = weightPatchSchema.parse(changes(fields));
      // One weigh-in per day (a unique index): moving one onto a taken day is refused in words, not
      // left to fail in the database.
      const taken = patch.measuredOn ? await getEntryByDay(patch.measuredOn) : null;
      if (taken && taken.id !== target) throw new Refused(`Not saved: ${patch.measuredOn} already has a weigh-in (id ${taken.id}). Change that one, or remove one of them first.`);
      return (await patchWeightEntry(target, patch)) ?? NOT_FOUND;
    },
  });

  // --- Shopping ---

  writer(server, {
    name: "shopping_save",
    scope: "shopping:write",
    title: "Add or change a shopping item",
    description:
      `A shopping item: \`category\` (the one grouping level) and \`text\` (the detail lives in the words). ${SAVE} ` +
      'Check one off with `status: "bought"`, put it back with `"needed"`; a new item is always needed. Returns the item.',
    input: { id: id.optional().describe("An item's id, to change it."), ...shoppingPatchSchema.shape },
    write: async ({ id: target, ...fields }) =>
      target ? ((await patchItem(target, shoppingPatchSchema.parse(changes(fields)))) ?? NOT_FOUND) : addItem(shoppingCreateSchema.parse(fields)),
  });

  // --- Rides ---

  writer(server, {
    name: "rides_save",
    scope: "rides:write",
    title: "Name, annotate or cut a ride",
    description:
      "Change a ride's human layer only: `name`, `note` (null clears either), `excludeFromStats` (leave the whole " +
      "ride out of every total), and `cuts`, time ranges that weren't riding, as `{startSeconds, endSeconds, " +
      "reason}` in seconds from the start, `reason` `drive`, `walk` or `other`. `cuts` replaces the whole set: " +
      "`[]` means reviewed with nothing to cut, null means never reviewed. Cuts that cover the whole ride are " +
      "refused (use `excludeFromStats`). Measured numbers can't be changed. Returns the ride, numbers recomputed.",
    input: { id: id.describe("The ride's id, from `rides_list`."), ...ridePatchSchema.shape },
    refusals: [cutRefusal],
    write: async ({ id: target, ...fields }) => {
      const patch = ridePatchSchema.parse(changes(fields));
      const ride = await updateRide(target, patch);
      if (!ride) return NOT_FOUND;
      if (patch.excludeFromStats !== undefined || patch.cuts !== undefined) {
        await refreshRideTag(ride);
        await matchRideQuietly(ride.id);
      }
      return ride;
    },
  });

  // --- Garage ---

  writer(server, {
    name: "garage_bike_save",
    scope: "garage:write",
    title: "Add or change a bike",
    description:
      `A bike: \`brand\`, \`model\`, \`modelYear\` (required to add), \`name\` (defaults to the model), \`note\`, ` +
      "`kind` (`mtb`, `gravel_road` or `bmx`: its rides count as that type), `profiles` (device profile names that " +
      `mean this bike; a profile belongs to one bike), and \`retiredOn\` (a date; null un-retires). ${SAVE} ` +
      "Profile changes don't retag old rides until `garage_apply_rules` runs. Returns the bike.",
    input: { id: id.optional().describe("A bike's id, to change it."), ...bikePatchSchema.shape, retiredOn: nullableDate },
    refusals: [garageRefusal],
    write: async ({ id: target, ...fields }) =>
      target ? ((await patchBike(target, bikePatchSchema.parse(changes(fields)))) ?? NOT_FOUND) : createBike(bikeCreateSchema.parse(fields)),
  });

  writer(server, {
    name: "garage_tag",
    scope: "garage:write",
    title: "Put a ride on a bike",
    description:
      "Say which bike a ride was on: tags it, moves it from another bike, or with `bikeId: null` untags it. A tag " +
      "made here is `manual` and the profile rules never move it. The ride's facts are copied from the ride log. " +
      "Returns the ride's tag, or null once untagged.",
    input: {
      activityId: id.describe("The ride's id, from `rides_list`."),
      bikeId: id.nullable().describe("The bike's id, from `garage_bikes`; null untags."),
    },
    refusals: [garageRefusal],
    write: async ({ activityId, bikeId }) => {
      const tag = await tagRide(activityId, bikeId);
      if (tag === "no-ride") throw new Refused("Not saved: no ride has that id.");
      return tag;
    },
  });

  // --- Trails ---

  writer(server, {
    name: "trails_save",
    scope: "trails:write",
    title: "Rename or label a trail",
    description:
      "Change a trail's `name`, `system` (\"\" clears), `difficulty` or `note`. Marking a trail or moving its line is " +
      "web-only. Returns the trail.",
    input: { id, ...trailFieldsSchema.partial().shape },
    refusals: [trailRefusal],
    write: async ({ id: target, ...fields }) => {
      const t = await updateTrail(target, trailFieldsPatchSchema.parse(changes(fields)));
      if (!t) return NOT_FOUND;
      const { line: _line, ...rest } = t;
      return rest;
    },
  });

  writer(server, {
    name: "garage_apply_rules",
    scope: "garage:write",
    title: "Apply the bike rules to every ride",
    description:
      "Run every ride through the bikes' profile rules, as the garage page's button does: a ride whose device " +
      "profile names a bike is tagged to it. Tags made by hand or by the backfill are never touched. Safe to run " +
      "again. Returns `tagged` (the tags made or moved), `unchangedCount`, and `unmatched` (ride ids no rule names).",
    input: {},
    idempotent: true,
    write: async () => {
      const result = await applyBikeRules();
      return { tagged: result.tagged, unchangedCount: result.unchanged.length, unmatched: result.unmatched };
    },
  });

  // --- Lifting ---

  writer(server, {
    name: "lifting_session_save",
    scope: "lifting:write",
    title: "Interpret a lifting session",
    description:
      "Change a session's annotation: `interpretation` (the written read of the session), `focus` (`push`, `pull`, " +
      "`upper`, `lower`, `full`, `accessory`, `other`), and the owner's own `sessionNotes` and `quality` (1 to 5). " +
      "null clears a field. Writing `interpretation` stamps when it was interpreted. The sets and weights are " +
      "Hevy's and can't be changed. Returns the session in full.",
    input: { id: id.describe("The session's id, from `lifting_sessions`."), ...liftingAnnotationPatchSchema.shape },
    write: async ({ id: target, ...fields }) => (await patchAnnotation(target, liftingAnnotationPatchSchema.parse(changes(fields)))) ?? NOT_FOUND,
  });

  writer(server, {
    name: "lifting_goal_set",
    scope: "lifting:write",
    title: "Set the training goal",
    description:
      "State the training goal in the owner's words: `statement`, and `effectiveFrom` (a date; default today). The " +
      "new goal is in force from that date; earlier sessions keep the goal that was in force then. Returns the goal.",
    input: { ...liftingGoalCreateSchema.shape, effectiveFrom: optionalDate },
    write: async (fields) => setGoal(liftingGoalCreateSchema.parse(fields)),
  });

  writer(server, {
    name: "lifting_pull",
    scope: "lifting:write",
    title: "Pull new sessions from Hevy",
    description:
      "Fetch recent workouts from Hevy and store any that are new (Hevy normally pushes them; this catches up). " +
      "`pages` of Hevy's history to scan, newest first, default 1. Returns `scanned`, `ingested` and `pages`.",
    input: { pages: z.number().int().min(1).max(50).optional().describe("Default 1; it stops at the last page of history.") },
    idempotent: true,
    openWorld: true,
    write: async ({ pages }) => catchUp({ pages: pages ?? 1 }),
  });

  // --- Vitals ---

  writer(server, {
    name: "vitals_reprocess",
    scope: "vitals:write",
    title: "Re-read a watch day",
    description:
      "Rebuild one day's watch measurements from the raw payload the watch sent, after a parsing fix. Nothing " +
      "is typed in: the numbers come from the stored payload only. Returns the day.",
    input: { date: date.describe("The day, YYYY-MM-DD.") },
    idempotent: true,
    write: async ({ date: day }) => {
      const raw = await getRawPayload(day);
      if (!raw) return NOT_FOUND;
      return vitalsView((await upsertDay(normalizeGarminDay(day, raw))).row);
    },
  });

  // --- Macros ---

  writer(server, {
    name: "macros_log",
    scope: "macros:write",
    title: "Log food",
    description:
      "Log one or more things eaten, all or nothing: `entries`, each with `consumedOn` (the local date), " +
      "`quantityGrams`, `confidence` (`measured`, `logged_serving` or `estimated`), a short `name`, and a `note` " +
      "(say how an estimate was made). Link a catalog food (`foodId`) or a batch (`batchId`), never both, and the " +
      "macros are computed from its per-100 g values; otherwise give them: `calories` in kcal, and " +
      "`proteinContent`, `fatContent`, `carbohydrateContent`, `fiberContent`, `sugarContent`, `sodiumContent`, " +
      "`saturatedFatContent` in grams for the whole quantity (sodium in grams: 430 mg is 0.43). A finished batch " +
      "is refused. Returns the entries.",
    input: { entries: z.array(z.object(entryFields).strict()).min(1).max(100) },
    refusals: [macrosRefusal],
    write: async ({ entries }) => createEntries(entryCreateBatchSchema.parse(entries)),
  });

  writer(server, {
    name: "macros_entry_save",
    scope: "macros:write",
    title: "Correct a logged food",
    description:
      "Change a logged entry: any field `macros_log` takes, with the same units. Changing `quantityGrams` doesn't " +
      "recompute the macros; give the new ones too. Returns the entry.",
    input: { id: id.describe("The entry's id, from `macros_day` or `macros_entries`."), ...entryFields },
    refusals: [macrosRefusal],
    write: async ({ id: target, ...fields }) => (await patchMacroEntry(target, entryPatchSchema.parse(changes(fields)))) ?? NOT_FOUND,
  });

  writer(server, {
    name: "macros_food_save",
    scope: "macros:write",
    title: "Add or change a catalog food",
    description:
      `A catalog food, every nutrient per 100 g (sodium in grams per 100 g; a label's mg divided by 1000): \`name\`, ` +
      "`source` (`scanned` from a label, `proxy`, `estimated`; `usda` foods come from `macros_usda_resolve`), " +
      "`category` (required unless usda), `brand`, `tags`, `servingLabel` and `servingGrams`, and `labelBasis`, " +
      `the label as printed per serving, kept for audit. ${SAVE} Returns the food.`,
    input: {
      id: id.optional().describe("A food's id, to change it."),
      ...foodPatchSchema.shape,
      labelBasis: auditRecord("The label as printed, per serving: `servingLabel`, `servingGrams` and the nutrient fields (sodium in mg as printed)."),
    },
    write: async ({ id: target, ...fields }) =>
      target ? ((await patchFood(target, foodPatchSchema.parse(changes(fields)))) ?? NOT_FOUND) : createFood(foodCreateSchema.parse(fields)),
  });

  writer(server, {
    name: "macros_batch_save",
    scope: "macros:write",
    title: "Start, change or finish a batch",
    description:
      "A cooked batch, nutrients per 100 g of the cooked food: `name`, `madeOn` (date), the four headline macros " +
      "(required to start), optional `initialGrams` (total cooked weight), `note`, and `basis` (how the numbers " +
      `were worked out, for audit). Finish it with \`finishedOn\` (a date), reopen with null. ${SAVE} Starting ` +
      "returns the batch with `activeNameMatches`, other unfinished batches of the same name.",
    input: {
      id: id.optional().describe("A batch's id, to change or finish it."),
      ...batchPatchSchema.shape,
      madeOn: optionalDate,
      finishedOn: nullableDate,
      basis: auditRecord("How the numbers were worked out: `totalCookedGrams`, and `components`, each `{name, foodId, grams}` plus its absolute nutrients."),
    },
    refusals: [macrosRefusal],
    write: async ({ id: target, ...fields }) => {
      if (target) return (await patchBatch(target, batchPatchSchema.parse(changes(fields)))) ?? NOT_FOUND;
      const { batch, activeNameMatches } = await createBatch(batchCreateSchema.parse(fields));
      return { ...batch, activeNameMatches };
    },
  });

  writer(server, {
    name: "macros_target_add",
    scope: "macros:write",
    title: "Set new macro targets",
    description:
      "Add a dated target profile: from `effectiveFrom` (a date) on, the day targets are `calories` (kcal) and " +
      "`proteinContent`, `fatContent`, `carbohydrateContent` (grams). Earlier days keep the targets in force then. " +
      "Returns the profile.",
    input: { ...targetProfileCreateSchema.shape, effectiveFrom: date },
    write: async (fields) => createTargetProfile(targetProfileCreateSchema.parse(fields)),
  });

  writer(server, {
    name: "macros_usda_resolve",
    scope: "macros:write",
    title: "Add a USDA food to the catalog",
    description:
      "Fetch one USDA food by its `fdcId` (from `macros_usda_search`) and keep it in the catalog, per 100 g. Already " +
      "in the catalog: returns that food. Returns the food, whose id can be logged with `macros_log`.",
    input: { fdcId: z.number().int().positive() },
    idempotent: true,
    openWorld: true,
    write: async ({ fdcId }) => resolveUsdaFood(fdcId),
  });

  // --- Removing, in every module ---

  writer(server, {
    name: "remove",
    scope: "weight:write",
    scopeFor: ({ kind }) => REMOVABLE[kind as Removable].scope,
    title: "Remove a record",
    description:
      "Take one record away: `kind` is `weight_entry`, `shopping_item`, `ride`, `lifting_session`, `vitals_day`, " +
      "`macros_entry` or `trail`, and `id` its id (for `vitals_day`, the date). It is hidden, not erased: nothing here deletes " +
      "permanently. Needs that module's write scope. To untag a ride use `garage_tag`; to retire a bike, " +
      "`garage_bike_save` with `retiredOn`. Returns `{removed: true}`.",
    input: {
      kind: z.enum(Object.keys(REMOVABLE) as [Removable, ...Removable[]]),
      id: z.string().min(1).describe("The record's id, or the date for a vitals_day."),
    },
    destructive: true,
    idempotent: true,
    write: async ({ kind, id: target }) => {
      const what = REMOVABLE[kind];
      const valid = what.byDate ? isValidDate(target) : id.safeParse(target).success;
      if (!valid) throw new Refused(what.byDate ? "Not removed: a vitals_day is removed by its date, YYYY-MM-DD." : "Not removed: that is not an id.");
      return (await what.remove(target)) ? { removed: true } : NOT_FOUND;
    },
  });
}
