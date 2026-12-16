import * as z from "zod";
import { calendarDate, isoInstant, paginatedSchema } from "@/lib/http/view-schemas";
import { CUT_REASONS, MIN_CUT_S } from "./cuts";

/**
 * Rides module — Zod schemas. The SINGLE SOURCE OF TRUTH for validation (CONVENTIONS §1, §5).
 * Two families, mirroring lifting (the other ingestion module):
 *
 *  1. INGESTION — `fitRideSchema` validates the NORMALIZED output of the FIT decode
 *     (`fit.ts`). The kernel rule "no write path skips validation" survives the binary input:
 *     the pipeline is decode(bytes) → normalize → fitRideSchema.parse → repo. There is
 *     deliberately NO `rideCreateSchema` — rides are never authored, only ingested.
 *  2. THE HUMAN LAYER — `ridePatchSchema`, the ONLY surface write. `name`, `note` and
 *     `excludeFromStats`, nothing else: every measured column is immutable from the surfaces
 *     (corrections happen by reprocessing the file, not by editing watts). `.strict()` is what
 *     enforces that — a well-meaning `{ avgPowerWatts: 250 }` is a 400, not a correction.
 *
 * Units are SI throughout (m, s, m/s, W, bpm, kcal, °C) — FIT's native units, matching
 * CONVENTIONS §6. Display units (mi/ft/mph) are a UI concern. See docs/rides-model.md.
 */

// --- Ingestion ---

/**
 * The downsampled stream: aligned arrays keyed by channel. `t` (seconds from start) is required
 * and every other channel must align to it — null = a gap (Garmin smart recording is irregular,
 * so gaps are normal data, not errors). Absent key = channel never recorded.
 */
export const streamDataSchema = z
  .record(z.string(), z.array(z.number().nullable()))
  .refine((d) => Array.isArray(d.t) && d.t.every((v) => typeof v === "number"), {
    message: "stream data requires a numeric `t` channel",
  })
  // Guarded: when `t` is absent the first refine already fails; don't crash on d.t here.
  .refine((d) => !Array.isArray(d.t) || Object.values(d).every((arr) => arr.length === d.t.length), {
    message: "every stream channel must align to `t` (same length)",
  });

export const rideStreamSchema = z.object({
  resolutionSeconds: z.number().int().positive(),
  data: streamDataSchema,
});

/** One jump from the Edge's `jump` message, normalized (jumps.ts): seconds from start, degrees, SI. */
export const fitJumpSchema = z.object({
  offsetSeconds: z.number().nonnegative(),
  lat: z.number().min(-90).max(90).nullable(),
  lon: z.number().min(-180).max(180).nullable(),
  distanceMeters: z.number().nonnegative().nullable(),
  hangTimeSeconds: z.number().nonnegative().nullable(),
  score: z.number().nullable(),
  speedMps: z.number().nonnegative().nullable(),
});

/**
 * The normalized decode of one single-session FIT activity. Nearly everything is nullable —
 * honesty about what a given device captured (a watch ride has no power; a trainer ride no GPS).
 * Extra decoded keys land in `rawSession`, not here; the raw file itself lives in Blob.
 */
export const fitRideSchema = z.object({
  // sha256 hex of the FIT bytes — the primary dedupe key.
  fileHash: z.string().regex(/^[0-9a-f]{64}$/),
  sport: z.string().min(1),
  subSport: z.string().nullable(),
  // The device profile name ("MTB") — the display fallback of choice.
  sportProfileName: z.string().nullable(),
  startedAt: z.date(),
  // The ride's LOCAL calendar date, from the file's own activity.localTimestamp.
  localDate: z.iso.date(),
  elapsedSeconds: z.number().nonnegative(),
  movingSeconds: z.number().nonnegative(),
  distanceMeters: z.number().nonnegative().nullable(),
  totalAscentMeters: z.number().nullable(),
  totalDescentMeters: z.number().nullable(),
  avgPowerWatts: z.number().nullable(),
  maxPowerWatts: z.number().nullable(),
  normalizedPowerWatts: z.number().nullable(),
  avgHeartRate: z.number().int().nullable(),
  maxHeartRate: z.number().int().nullable(),
  avgCadence: z.number().nullable(),
  maxCadence: z.number().nullable(),
  avgSpeedMps: z.number().nullable(),
  maxSpeedMps: z.number().nullable(),
  calories: z.number().int().nullable(),
  avgTemperatureC: z.number().nullable(),
  // The session-referenced timeInZone message verbatim (seconds-per-zone + the boundaries it
  // was computed with). A histogram of measurements, not a model score.
  timeInHrZone: z.record(z.string(), z.unknown()).nullable(),
  deviceManufacturer: z.string().nullable(),
  deviceProduct: z.string().nullable(),
  deviceSerial: z.string().nullable(),
  // The decoded session message verbatim — where unmodeled numbers survive.
  rawSession: z.record(z.string(), z.unknown()).nullable(),
  stream: rideStreamSchema,
  // Every jump the device detected (Garmin Edge MTB rides); [] when the file has none.
  jumps: z.array(fitJumpSchema),
});

export type FitRide = z.infer<typeof fitRideSchema>;

// --- The human layer: the ONLY surface write ---

/**
 * One cut: a time range of the recording that wasn't riding (docs/archive/ride-cuts-spec.md, #150).
 * Seconds from `startedAt`, the stream's clock. An end past the recording means "to the end".
 */
export const cutSchema = z
  .object({
    startSeconds: z.number().min(0),
    endSeconds: z.number().positive(),
    reason: z.enum(CUT_REASONS),
  })
  .strict()
  .refine((c) => c.endSeconds - c.startSeconds >= MIN_CUT_S, { message: `a cut is at least ${MIN_CUT_S} s` });

/**
 * PATCH body: `name` + `note` (both clearable via null) and `excludeFromStats`, which leaves the
 * ride out of every total while the log still lists it (a recorded drive home, #139). It is a
 * statement about the ride, not a correction of any number. `.strict()` keeps the facts immutable.
 */
export const ridePatchSchema = z
  .object({
    name: z.string().trim().min(1).max(200).nullable(),
    note: z.string().trim().max(4000).nullable(),
    excludeFromStats: z.boolean(),
    // Replaces the whole set. [] = reviewed, nothing to cut (hides suggestions); null = back to
    // never reviewed. The repo sorts, merges and clamps; cuts covering the whole ride are refused.
    cuts: z.array(cutSchema).max(10).nullable(),
  })
  .partial()
  .strict();

export type RidePatch = z.infer<typeof ridePatchSchema>;

// --- Query vocab (route-side filters) ---

/** `status`-style closed vocab for the list read: a sport string is free-form, verbatim Garmin. */
export const rideListQuerySchema = z.object({
  sport: z.string().min(1).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  q: z.string().min(1).optional(),
});

// --- Response views (the JSON the routes send; OpenAPI + the contract test read these) ---
// Instants are ISO strings; `localDate` is a 'YYYY-MM-DD' calendar date; every quantity is SI
// (m, s, m/s, W, bpm, kcal, °C) — display units (mi/ft/mph) are a UI concern.

/**
 * The session-referenced HR-zone histogram, verbatim from the file: seconds-per-zone plus the
 * boundaries it was computed with — self-describing, so a later zone-config change never
 * falsifies old rides. A histogram of measurements, not a model score. Loose: it carries whatever
 * else the file put in the zone message.
 */
export const timeInHrZoneSchema = z.looseObject({
  timeInHrZone: z.array(z.number()).optional(),
  hrZoneHighBoundary: z.array(z.number()).optional(),
  maxHeartRate: z.number().optional(),
});

/** A cut as read (normalized: sorted, merged, clamped to the recording). */
export const cutViewSchema = z.object({
  startSeconds: z.number(),
  endSeconds: z.number(),
  reason: z.enum(CUT_REASONS),
});

/** The device's own values for the fields a cut changes (SI, like the view). */
export const recordedSchema = z.object({
  elapsedSeconds: z.number(),
  movingSeconds: z.number(),
  distanceMeters: z.number().nullable(),
  totalAscentMeters: z.number().nullable(),
  totalDescentMeters: z.number().nullable(),
  avgSpeedMps: z.number().nullable(),
  maxSpeedMps: z.number().nullable(),
  avgHeartRate: z.number().nullable(),
  maxHeartRate: z.number().nullable(),
  avgCadence: z.number().nullable(),
  maxCadence: z.number().nullable(),
  avgPowerWatts: z.number().nullable(),
  maxPowerWatts: z.number().nullable(),
  normalizedPowerWatts: z.number().nullable(),
  avgTemperatureC: z.number().nullable(),
  timeInHrZone: timeInHrZoneSchema.nullable(),
});

/** What the cuts removed: distance (exact, the device's odometer), timer time, wall-clock time, climbing (estimated). */
export const cutSummarySchema = z.object({
  distanceMeters: z.number(),
  movingSeconds: z.number(),
  elapsedSeconds: z.number(),
  totalAscentMeters: z.number(),
});

/** One ride as read — the one view schema every read surface shares (field-parity rule). */
export const rideViewSchema = z.object({
  id: z.uuid(),
  /** The human layer (the only surface-writable fields). */
  name: z.string().nullable(),
  note: z.string().nullable(),
  /** True when the rider left this ride out of totals (weekly rollup, stats, bike mileage). Listed, never summed. */
  excludeFromStats: z.boolean(),
  /**
   * Cut time ranges (parts that weren't riding, e.g. the drive home). Null = never reviewed;
   * [] = reviewed, nothing cut. When cuts exist, every fact field below is the ride WITHOUT them
   * (what was ridden) and `recorded` holds what the device said.
   */
  cuts: z.array(cutViewSchema).nullable(),
  /** What the device recorded, for the fields the cuts changed. Present only when the ride has cuts. */
  recorded: recordedSchema.nullable(),
  /** What the cuts removed. Present only when the ride has cuts. */
  cutSummary: cutSummarySchema.nullable(),
  sport: z.string(),
  subSport: z.string().nullable(),
  /** Device profile name ("MTB") — the display fallback for unnamed rides. */
  sportProfileName: z.string().nullable(),
  /** ISO 8601 instant (UTC). */
  startedAt: isoInstant,
  /** The ride's LOCAL calendar date, from the file's own clock. */
  localDate: calendarDate,
  elapsedSeconds: z.number(),
  movingSeconds: z.number(),
  distanceMeters: z.number().nullable(),
  totalAscentMeters: z.number().nullable(),
  totalDescentMeters: z.number().nullable(),
  avgPowerWatts: z.number().nullable(),
  maxPowerWatts: z.number().nullable(),
  normalizedPowerWatts: z.number().nullable(),
  avgHeartRate: z.number().nullable(),
  maxHeartRate: z.number().nullable(),
  avgCadence: z.number().nullable(),
  maxCadence: z.number().nullable(),
  avgSpeedMps: z.number().nullable(),
  maxSpeedMps: z.number().nullable(),
  calories: z.number().nullable(),
  avgTemperatureC: z.number().nullable(),
  timeInHrZone: timeInHrZoneSchema.nullable(),
  deviceManufacturer: z.string().nullable(),
  deviceProduct: z.string().nullable(),
  createdAt: isoInstant,
  updatedAt: isoInstant,
});

/** The downsampled time series as read: `t` (seconds from start) plus aligned channels; absent key = never recorded. */
export const rideStreamViewSchema = z.object({
  resolutionSeconds: z.number().int(),
  data: z.object({ t: z.array(z.number()) }).catchall(z.array(z.number().nullable())),
});

/**
 * One jump the device detected (Garmin Edge, MTB profile). `distanceMeters` is the device's own
 * speed × hang time, not a separate measurement. `doubtful`: computed on read, true when the hang
 * time is under 0.34 s or the speed under 5 mph. The Edge counts rollers as jumps, so totals and
 * "best jump" should leave doubtful ones out.
 */
export const rideJumpSchema = z.object({
  /** Seconds from `startedAt`, the stream's clock. */
  offsetSeconds: z.number(),
  /** ISO 8601 instant (UTC). */
  at: isoInstant,
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  distanceMeters: z.number().nullable(),
  hangTimeSeconds: z.number().nullable(),
  /** Garmin's per-jump score (about 50–95 on these rides): its own measure of the jump, not a fitness score. */
  score: z.number().nullable(),
  speedMps: z.number().nullable(),
  doubtful: z.boolean(),
});

/**
 * Full ride — the detail read. `stream` is included only when the read asks for it (`?streams=1`).
 * `jumps` is always included (it's small). `suggestedCuts`: drives the detector found that aren't cut yet; always [] once a ride is reviewed
 * (`cuts` is an array). A suggestion is never applied on its own: ask the rider first.
 */
export const rideDetailSchema = rideViewSchema.extend({
  stream: rideStreamViewSchema.nullable(),
  suggestedCuts: z.array(cutViewSchema),
  /** Every jump the device detected, in time order, leaving out any inside a cut. [] when none. */
  jumps: z.array(rideJumpSchema),
});

/** A GPS box in degrees. */
export const boundsSchema = z.object({ minLat: z.number(), minLon: z.number(), maxLat: z.number(), maxLon: z.number() });

/**
 * Where a ride went, cheaply: its GPS box from the device's session (`necLat`/`swcLat`/…), null for
 * a ride without GPS. For finding the rides near a place without reading any stream (trails, #163).
 */
export const rideBoundsSchema = z.object({
  id: z.uuid(),
  localDate: calendarDate,
  startedAt: isoInstant,
  excludeFromStats: z.boolean(),
  bounds: boundsSchema.nullable(),
});

/**
 * A ride's track at full detail, from its raw file: every record (`t` = seconds from start, the
 * stream's clock), the timer-running spans (the device's own moving clock), its cuts and its
 * jumps. For work that needs every GPS point (trails, #163); heavy, so read one ride at a time.
 */
export const rideTrackSchema = z.object({
  id: z.uuid(),
  startedAt: isoInstant,
  localDate: calendarDate,
  t: z.array(z.number()),
  lat: z.array(z.number().nullable()),
  lon: z.array(z.number().nullable()),
  /** The device odometer (m), aligned to `t`. */
  distance: z.array(z.number().nullable()),
  timerSpans: z.array(z.tuple([z.number(), z.number()])),
  cuts: z.array(cutViewSchema).nullable(),
  jumps: z.array(rideJumpSchema),
});

/** `GET /api/rides`: a page of rides. */
export const rideListSchema = paginatedSchema(rideViewSchema);

/** One ISO week of the rollup (weeks with no matching rides are omitted; rides marked `excludeFromStats` never count). */
export const weeklyBucketSchema = z.object({
  /** Monday of the ISO week, 'YYYY-MM-DD'. */
  weekStart: calendarDate,
  rides: z.number().int(),
  distanceMeters: z.number(),
  movingSeconds: z.number(),
  totalAscentMeters: z.number(),
  /** Mean of avg_power_watts across the week's rides that have it; null when none do. */
  avgPowerWatts: z.number().nullable(),
});

export const weeklyStatsSchema = z.object({ weeks: z.array(weeklyBucketSchema) });

// --- Riding stats (GET /api/rides/stats and the web /rides/stats; docs/ios-app.md §11) ---

/** Sums and counts over a set of rides. SI; `days` = distinct local dates ridden. */
export const statsTotalsSchema = z.object({
  rides: z.number().int(),
  distanceMeters: z.number(),
  movingSeconds: z.number(),
  totalAscentMeters: z.number(),
  days: z.number().int(),
});

/** A ride's type: its bike's kind (MTB, Gravel/Road, BMX), or "other" when unknown. */
export const rideTypeKeySchema = z.enum(["mtb", "gravel_road", "bmx", "other"]);

/** The stats query: a period and an optional slice. Unknown values fall back (period → this month). */
export const rideStatsQuerySchema = z.object({
  /** 'YYYY-MM', 'YYYY' or 'all'; default the current month. */
  period: z.string().optional(),
  type: rideTypeKeySchema.optional(),
  /** A bike id, or 'untagged'. Needs garage:read; ignored without it. */
  bike: z.string().min(1).optional(),
});

/** A ride named in the stats footnotes (left out, or suspect). */
export const statsRideRefSchema = z.object({
  id: z.uuid(),
  localDate: calendarDate,
  name: z.string().nullable(),
  sportProfileName: z.string().nullable(),
});

/**
 * How much riding in a period, sliced by ride type and (with garage:read) bike. Every number is a
 * sum or count of the rides' own facts, cut-adjusted; rides marked `excludeFromStats` are listed in
 * `leftOut`, never summed. Bike fields are null when the caller can't read the garage. Each series
 * has a color `slot` (1–4, or null for the neutral "other"), fixed per entity so a filter never
 * repaints the survivors.
 */
export const rideStatsSchema = z.object({
  period: z.object({
    kind: z.enum(["month", "year", "all"]),
    /** The period as a query value: 'YYYY-MM', 'YYYY', 'all'. */
    param: z.string(),
    from: calendarDate,
    to: calendarDate,
    /** True while today falls inside it: its totals are still growing. */
    inProgress: z.boolean(),
    /** The period before / after as a query value; `nextParam` is null when it would be in the future, both null for 'all'. */
    previousParam: z.string().nullable(),
    nextParam: z.string().nullable(),
  }),
  /** The first ride's date, where the log begins (null with no rides). */
  logStartsOn: calendarDate.nullable(),
  /** What the totals are compared with: the same days of the period before while one is in progress. Null before the log began, and for 'all'. */
  comparison: z.object({ from: calendarDate, to: calendarDate, partial: z.boolean() }).nullable(),
  /**
   * Where the ride types came from: "bike" (each tagged ride's bike kind; untagged rides fall back
   * to the profile) or "profile" (the caller can't read the garage, so every ride's watch profile,
   * which can't tell bikes apart).
   */
  typesFrom: z.enum(["bike", "profile"]),
  /** The slice as applied. `bikeIgnored` when a bike was asked for without garage:read. */
  slice: z.object({ type: rideTypeKeySchema.nullable(), bike: z.string().nullable(), bikeIgnored: z.boolean() }),
  totals: statsTotalsSchema,
  previousTotals: statsTotalsSchema.nullable(),
  types: z.array(z.object({ key: rideTypeKeySchema, label: z.string(), slot: z.number().int().nullable() })),
  /** Every bike, by when it joined the garage; the first four have a slot, later ones fold into "other". Null without garage:read. */
  bikes: z.array(z.object({ id: z.uuid(), name: z.string(), slot: z.number().int().nullable(), retired: z.boolean() })).nullable(),
  /** True when some ride in the log has no bike (the "untagged" filter). Null without garage:read. */
  hasUntagged: z.boolean().nullable(),
  /**
   * The chart's columns (a month by day, longer periods by month), empty ones included. `byType` and
   * `byBike` hold totals only for the keys that rode in that column; `byBike` keys are bike ids or
   * "other" (untagged and fifth-on bikes), null without garage:read.
   */
  buckets: z.array(
    z.object({
      key: z.string(),
      from: calendarDate,
      to: calendarDate,
      byType: z.record(z.string(), statsTotalsSchema),
      byBike: z.record(z.string(), statsTotalsSchema).nullable(),
    })
  ),
  /** Totals per ride type in the period, biggest distance first. */
  byType: z.array(z.object({ key: rideTypeKeySchema, totals: statsTotalsSchema })),
  /** Totals per bike (id or "other"), biggest distance first. Null without garage:read. */
  byBike: z.array(z.object({ key: z.string(), totals: statsTotalsSchema })).nullable(),
  /** Rides and moving time per weekday, Monday first. */
  weekday: z.array(z.object({ rides: z.number().int(), movingSeconds: z.number() })),
  /** Rides and moving time by local start hour, 0–23. */
  startHour: z.array(z.object({ rides: z.number().int(), movingSeconds: z.number() })),
  /** The watch's own time-in-zone histograms, summed: below zone 1, zones 1–5, above zone 5. */
  hrZones: z.object({
    seconds: z.array(z.number()),
    /** Per limit, the lowest and highest bpm any counted ride recorded it at. */
    limits: z.array(z.object({ min: z.number(), max: z.number() })),
    /** The newest counted ride's six limits, for labels. */
    latestLimits: z.array(z.number()).nullable(),
    rides: z.number().int(),
  }),
  /** Rides in the period (and slice) left out of totals. */
  leftOut: z.array(statsRideRefSchema),
  /** Counted rides topping 30 mph: probably a recorded drive not yet cut. */
  suspect: z.array(statsRideRefSchema.extend({ maxSpeedMps: z.number() })),
});
