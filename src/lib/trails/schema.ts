import * as z from "zod";
import { calendarDate, isoInstant } from "@/lib/http/view-schemas";

/**
 * Trails module — the single source of truth (docs/trails-model.md). Inputs are strict: an unknown
 * field is a 400, never silently dropped. SI units throughout (meters, seconds); surfaces convert
 * for display.
 */

// -- Inputs -------------------------------------------------------------------------------------

/** The trail's posted rating, on the ski-slope scale Curtis's trails use. */
export const difficultySchema = z.enum(["green", "blue", "black", "double_black"]);
export type Difficulty = z.infer<typeof difficultySchema>;
export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  green: "Green",
  blue: "Blue",
  black: "Black",
  double_black: "Double black",
};

/** The shortest stretch that can be a trail (s): anything shorter is a feature, not a trail. */
export const MIN_TRAIL_SECONDS = 30;

/** Where a trail's line comes from: a stretch of one ride, on the ride's clock (s from its start). */
export const trailSourceInputSchema = z
  .object({
    rideId: z.uuid(),
    startSeconds: z.number().min(0),
    endSeconds: z.number().min(0),
  })
  .strict()
  .refine((s) => s.endSeconds - s.startSeconds >= MIN_TRAIL_SECONDS, {
    message: `A trail must be at least ${MIN_TRAIL_SECONDS} s of the ride`,
    path: ["endSeconds"],
  });
export type TrailSourceInput = z.infer<typeof trailSourceInputSchema>;

const nameSchema = z.string().trim().min(1).max(120);
/** Empty clears it. */
const systemSchema = z
  .string()
  .trim()
  .max(60)
  .transform((s) => (s === "" ? null : s))
  .nullable();
const noteSchema = z
  .string()
  .max(2000)
  .transform((s) => (s.trim() === "" ? null : s))
  .nullable();

/** The descriptive fields: what the connector may change (it can't mark or move a line). */
export const trailFieldsSchema = z
  .object({
    name: nameSchema,
    system: systemSchema.optional(),
    difficulty: difficultySchema.nullable().optional(),
    note: noteSchema.optional(),
  })
  .strict();

/** `POST /api/trails`: mark a trail as a stretch of one ride. */
export const trailCreateSchema = trailFieldsSchema.extend({ source: trailSourceInputSchema }).strict();
export type TrailCreate = z.infer<typeof trailCreateSchema>;

/** `PATCH /api/trails/{id}`: any descriptive field, and `source` to replace the line. */
export const trailPatchSchema = trailFieldsSchema
  .partial()
  .extend({ source: trailSourceInputSchema.optional() })
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: "Nothing to change" });
export type TrailPatch = z.infer<typeof trailPatchSchema>;

/** The descriptive-only patch (the connector's `trails_save`). */
export const trailFieldsPatchSchema = trailFieldsSchema
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: "Nothing to change" });
export type TrailFieldsPatch = z.infer<typeof trailFieldsPatchSchema>;

export const trailListQuerySchema = z.object({ system: z.string().trim().min(1).optional() }).strict();
export const trailPassesQuerySchema = z.object({ rideId: z.uuid() }).strict();

// -- Stored shapes (jsonb) ----------------------------------------------------------------------

export const trailLineSchema = z.object({ lat: z.array(z.number()), lon: z.array(z.number()) });
export const boundsSchema = z.object({ minLat: z.number(), minLon: z.number(), maxLat: z.number(), maxLon: z.number() });
/** `kind` leaves room for a GPX source (#165). */
export const trailSourceSchema = z.object({
  kind: z.literal("ride"),
  rideId: z.uuid(),
  startSeconds: z.number(),
  endSeconds: z.number(),
});
export const directionSchema = z.enum(["forward", "reverse"]);
export type Direction = z.infer<typeof directionSchema>;

/** One pass as the matching surface hands it to the repo (facts copied from the ride). */
export const passInputSchema = z
  .object({
    rideId: z.uuid(),
    lineVersion: z.number().int().min(1),
    direction: directionSchema,
    startSeconds: z.number().min(0),
    endSeconds: z.number().min(0),
    movingSeconds: z.number().min(0),
    elapsedSeconds: z.number().min(0),
    distanceMeters: z.number().min(0),
    jumps: z.number().int().min(0),
    doubtfulJumps: z.number().int().min(0),
    rideLocalDate: calendarDate,
    rideStartedAt: isoInstant,
  })
  .strict();
export type PassInput = z.infer<typeof passInputSchema>;

// -- Views (the response contract) --------------------------------------------------------------

const latLonSchema = z.object({ lat: z.number(), lon: z.number() });

/** One time on a trail, as a history line refers to it. */
export const passRefSchema = z.object({
  passId: z.uuid(),
  rideId: z.uuid(),
  rideLocalDate: calendarDate,
  movingSeconds: z.number(),
  elapsedSeconds: z.number(),
});

/** One direction's times: best (least moving time) and latest. Directions are never mixed. */
export const directionHistorySchema = z.object({
  passes: z.number().int(),
  best: passRefSchema,
  latest: passRefSchema,
});

/** A trail's history, derived from its passes (never stored). */
export const trailHistorySchema = z.object({
  passes: z.number().int(),
  rides: z.number().int(),
  firstRiddenOn: calendarDate.nullable(),
  lastRiddenOn: calendarDate.nullable(),
  /** Real jumps across every pass (doubtful ones not counted; see rides' `doubtful`). */
  jumps: z.number().int(),
  forward: directionHistorySchema.nullable(),
  reverse: directionHistorySchema.nullable(),
});

/** `GET /api/trails` items and the head of `GET /api/trails/{id}`. */
export const trailViewSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  system: z.string().nullable(),
  difficulty: difficultySchema.nullable(),
  note: z.string().nullable(),
  lengthMeters: z.number(),
  start: latLonSchema,
  end: latLonSchema,
  bounds: boundsSchema,
  source: trailSourceSchema,
  lineVersion: z.number().int(),
  history: trailHistorySchema,
  createdAt: isoInstant,
  updatedAt: isoInstant,
});

export const trailListSchema = z.object({ items: z.array(trailViewSchema) });

/** One pass, as the trail page and the ride page list it. */
export const trailPassViewSchema = z.object({
  id: z.uuid(),
  trailId: z.uuid(),
  rideId: z.uuid(),
  lineVersion: z.number().int(),
  direction: directionSchema,
  startSeconds: z.number(),
  endSeconds: z.number(),
  movingSeconds: z.number(),
  elapsedSeconds: z.number(),
  distanceMeters: z.number(),
  jumps: z.number().int(),
  doubtfulJumps: z.number().int(),
  rideLocalDate: calendarDate,
  rideStartedAt: isoInstant,
});

/** `GET /api/trails/{id}`: the trail, its line, and every pass newest first. */
export const trailDetailSchema = trailViewSchema.extend({
  line: trailLineSchema,
  passes: z.array(trailPassViewSchema),
});

/** `GET /api/trails/passes?rideId=`: the trails one ride covered, in ride order. */
export const ridePassSchema = trailPassViewSchema.extend({
  trail: z.object({
    id: z.uuid(),
    name: z.string(),
    system: z.string().nullable(),
    difficulty: difficultySchema.nullable(),
  }),
});
export const ridePassListSchema = z.object({ items: z.array(ridePassSchema) });

/** `POST /api/trails/rematch`: what the sweep did. */
export const rematchResultSchema = z.object({
  trails: z.number().int(),
  ridesRead: z.number().int(),
  passes: z.number().int(),
});
