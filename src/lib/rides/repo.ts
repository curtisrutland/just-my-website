import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, ilike, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import { ride, rideJump, rideStream, type Ride, type RideJump } from "@/lib/db/schema";
import { suggestCuts, VEHICLE_MPS, type Cut, type CutFacts, type DeviceFacts } from "./cuts";
import { isDoubtfulJump } from "./jumps";
import type { FitRide } from "./schema";
import type {
  RecordedFacts,
  RideDetail,
  RideBoundsView,
  RideJumpView,
  RideStreamView,
  RideView,
  TimeInHrZone,
  WeeklyStats,
} from "./types";

/**
 * Rides repo — the ONLY place `ride` / `ride_stream` / `ride_jump` are touched (CONVENTIONS §1). Reads
 * exclude soft-deleted rows. The fact columns are written by exactly two paths — ingest and
 * reprocess — both fed by `fitRideSchema.parse`d input; the surfaces can only ever reach
 * `patchRide` (name/note) and the delete pair.
 *
 * neon-http has no interactive transactions; multi-statement writes use `db.batch` (runs as
 * one transaction), with parent ids pre-generated — the lifting pattern.
 */

const live = () => isNull(ride.deletedAt);

// --- View mapping ---

/** The device's own values for the facts a cut adjusts (the row's columns, untouched by cuts). */
export function deviceFactsOf(row: Ride): DeviceFacts {
  return {
    elapsedSeconds: row.elapsedSeconds,
    movingSeconds: row.movingSeconds,
    distanceMeters: row.distanceMeters,
    totalAscentMeters: row.totalAscentMeters,
    totalDescentMeters: row.totalDescentMeters,
    avgSpeedMps: row.avgSpeedMps,
    maxSpeedMps: row.maxSpeedMps,
    avgHeartRate: row.avgHeartRate,
    maxHeartRate: row.maxHeartRate,
    avgCadence: row.avgCadence,
    maxCadence: row.maxCadence,
    avgPowerWatts: row.avgPowerWatts,
    maxPowerWatts: row.maxPowerWatts,
    normalizedPowerWatts: row.normalizedPowerWatts,
    avgTemperatureC: row.avgTemperatureC,
    timeInHrZone: (row.timeInHrZone as Record<string, unknown> | null) ?? null,
  };
}

/**
 * The one view schema every read surface shares (field-parity rule). Storage-only columns
 * (fileHash, blobKey, deviceSerial, rawSession, cut_facts) stay out of the contract. A ride with
 * cuts reads as what was RIDDEN: the fact fields come from `cut_facts`, and `recorded` keeps the
 * device's values (docs/archive/ride-cuts-spec.md).
 */
export function rideToView(row: Ride): RideView {
  const device = deviceFactsOf(row);
  const cut = (row.cutFacts as CutFacts | null) ?? null;
  const { removed, ...adjusted } = cut ?? { removed: null };
  const facts: DeviceFacts = cut ? { ...device, ...(adjusted as DeviceFacts) } : device;
  return {
    id: row.id,
    name: row.name,
    note: row.note,
    excludeFromStats: row.excludeFromStats,
    cuts: (row.cuts as Cut[] | null) ?? null,
    recorded: cut ? { ...device, timeInHrZone: device.timeInHrZone as TimeInHrZone | null } satisfies RecordedFacts : null,
    cutSummary: removed,
    sport: row.sport,
    subSport: row.subSport,
    sportProfileName: row.sportProfileName,
    startedAt: row.startedAt.toISOString(),
    localDate: row.localDate,
    elapsedSeconds: facts.elapsedSeconds,
    movingSeconds: facts.movingSeconds,
    distanceMeters: facts.distanceMeters,
    totalAscentMeters: facts.totalAscentMeters,
    totalDescentMeters: facts.totalDescentMeters,
    avgPowerWatts: facts.avgPowerWatts,
    maxPowerWatts: facts.maxPowerWatts,
    normalizedPowerWatts: facts.normalizedPowerWatts,
    avgHeartRate: facts.avgHeartRate,
    maxHeartRate: facts.maxHeartRate,
    avgCadence: facts.avgCadence,
    maxCadence: facts.maxCadence,
    avgSpeedMps: facts.avgSpeedMps,
    maxSpeedMps: facts.maxSpeedMps,
    calories: row.calories,
    avgTemperatureC: facts.avgTemperatureC,
    timeInHrZone: (facts.timeInHrZone as TimeInHrZone | null) ?? null,
    deviceManufacturer: row.deviceManufacturer,
    deviceProduct: row.deviceProduct,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The jumps as read: time order, each marked doubtful or not (jumps.ts), leaving out any inside a
 * cut (a jump during the drive home is noise, and the cut ride is what was ridden).
 */
export function jumpsToView(rows: RideJump[], startedAt: Date, cuts: Cut[] | null): RideJumpView[] {
  const t0 = startedAt.getTime();
  return rows
    .filter((j) => !(cuts ?? []).some((c) => j.offsetSeconds >= c.startSeconds && j.offsetSeconds < c.endSeconds))
    .sort((a, b) => a.offsetSeconds - b.offsetSeconds)
    .map((j) => ({
      offsetSeconds: j.offsetSeconds,
      at: new Date(t0 + j.offsetSeconds * 1000).toISOString(),
      lat: j.lat,
      lon: j.lon,
      distanceMeters: j.distanceMeters,
      hangTimeSeconds: j.hangTimeSeconds,
      score: j.score,
      speedMps: j.speedMps,
      doubtful: isDoubtfulJump(j),
    }));
}

/** The jump rows to insert for a ride (none → no insert: an empty VALUES list is a SQL error). */
const jumpInserts = (rideId: string, jumps: FitRide["jumps"]) =>
  jumps.length ? [db.insert(rideJump).values(jumps.map((j) => ({ rideId, ...j })))] : [];

// --- Dedupe + ingest writes (fed only by fitRideSchema-validated input) ---

/**
 * The dedupe check, both keys: exact bytes (`fileHash`), or the same activity re-exported with
 * different bytes (`startedAt` + `deviceSerial`; skipped when the file carries no serial).
 */
export async function findExisting(
  fileHash: string,
  startedAt: Date,
  deviceSerial: string | null
): Promise<Ride | null> {
  const sameActivity =
    deviceSerial != null
      ? and(eq(ride.startedAt, startedAt), eq(ride.deviceSerial, deviceSerial))
      : undefined;
  const match = sameActivity ? or(eq(ride.fileHash, fileHash), sameActivity) : eq(ride.fileHash, fileHash);
  const rows = await db
    .select()
    .from(ride)
    .where(and(live(), match))
    .limit(1);
  return rows[0] ?? null;
}

/** Insert the ride + its stream + its jumps as one transaction (`db.batch`). Returns the persisted row. */
export async function createRideFromFit(parsed: FitRide, blobKey: string): Promise<Ride> {
  const id = randomUUID();
  const { stream, jumps, ...facts } = parsed;
  await db.batch([
    db.insert(ride).values({ id, ...facts, blobKey }),
    db.insert(rideStream).values({
      rideId: id,
      resolutionSeconds: stream.resolutionSeconds,
      data: stream.data,
    }),
    ...jumpInserts(id, jumps),
  ]);
  const rows = await db.select().from(ride).where(eq(ride.id, id)).limit(1);
  return rows[0];
}

/**
 * Reprocess: rewrite every fact column + rebuild the stream and the jumps in place (same row id), from a
 * fresh decode of the SAME raw file. The human layer (name/note) and identity (fileHash,
 * blobKey) are untouched — exactly as a Hevy re-pull never touches the annotation.
 */
export async function reprocessRide(id: string, parsed: FitRide): Promise<Ride | null> {
  const existing = await getRideRow(id);
  if (!existing) return null;
  const { stream, jumps, fileHash: _fileHash, ...facts } = parsed;
  await db.batch([
    db.update(ride).set(facts).where(eq(ride.id, id)),
    db.delete(rideStream).where(eq(rideStream.rideId, id)),
    db.insert(rideStream).values({
      rideId: id,
      resolutionSeconds: stream.resolutionSeconds,
      data: stream.data,
    }),
    db.delete(rideJump).where(eq(rideJump.rideId, id)),
    ...jumpInserts(id, jumps),
  ]);
  return getRideRow(id);
}

// --- Reads ---

export type ListRidesOptions = {
  limit: number;
  offset: number;
  sport?: string;
  from?: string;
  to?: string;
  q?: string;
};

/** The log read: summaries (never streams), newest `startedAt` first. `from`/`to` bound the
 *  LOCAL calendar date; `q` matches the name or the device profile name (unnamed rides are the
 *  norm, and "MTB" should find them). */
export async function listRides(opts: ListRidesOptions): Promise<{ items: RideView[]; count: number }> {
  const conds: (SQL | undefined)[] = [live()];
  if (opts.sport) conds.push(eq(ride.sport, opts.sport));
  if (opts.from) conds.push(gte(ride.localDate, opts.from));
  if (opts.to) conds.push(lte(ride.localDate, opts.to));
  if (opts.q) {
    const pattern = `%${opts.q}%`;
    conds.push(or(ilike(ride.name, pattern), ilike(ride.sportProfileName, pattern)));
  }
  const where = and(...conds);
  const [rows, total] = await Promise.all([
    db.select().from(ride).where(where).orderBy(desc(ride.startedAt)).limit(opts.limit).offset(opts.offset),
    db.select({ n: count() }).from(ride).where(where),
  ]);
  return { items: rows.map(rideToView), count: total[0].n };
}

async function getRideRow(id: string): Promise<Ride | null> {
  const rows = await db
    .select()
    .from(ride)
    .where(and(live(), eq(ride.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The detail read. The stream rides along only when asked for (it's the heavy part); the jumps
 * always do (a few dozen rows at most).
 * `suggestedCuts` (the drive detector) needs the stream too, so it's read whenever a suggestion is
 * possible: the ride was never reviewed (`cuts` null) and the DEVICE's top speed reaches vehicle
 * speed (no 10 s bucket can be faster than the device's maximum, so slower rides skip the read).
 */
export async function getRide(id: string, { includeStream = false } = {}): Promise<RideDetail | null> {
  const row = await getRideRow(id);
  if (!row) return null;
  const mightSuggest = row.cuts == null && (row.maxSpeedMps ?? 0) >= VEHICLE_MPS;
  let stream: RideStreamView | null = null;
  const [streams, jumpRows] = await Promise.all([
    includeStream || mightSuggest
      ? db.select().from(rideStream).where(eq(rideStream.rideId, id)).limit(1)
      : Promise.resolve([]),
    db.select().from(rideJump).where(eq(rideJump.rideId, id)).orderBy(asc(rideJump.offsetSeconds)),
  ]);
  if (streams[0]) {
    stream = {
      resolutionSeconds: streams[0].resolutionSeconds,
      data: streams[0].data as RideStreamView["data"],
    };
  }
  const suggestedCuts = mightSuggest ? suggestCuts(stream, null) : [];
  const jumps = jumpsToView(jumpRows, row.startedAt, (row.cuts as Cut[] | null) ?? null);
  return { ...rideToView(row), stream: includeStream ? stream : null, suggestedCuts, jumps };
}

/**
 * A fact as counted in totals: the cut-adjusted value when the ride has cuts, else the device's.
 * (A cut ride's adjusted power can legitimately be null, so the key's PRESENCE decides, not its value.)
 */
const counted = (key: keyof DeviceFacts, column: AnyPgColumn) =>
  sql`(case when ${ride.cutFacts} ? ${key} then (${ride.cutFacts}->>${key})::float8 else ${column} end)`;

/**
 * The weekly rollup, newest week first, at most `weeks` buckets. Weeks with no matching rides
 * are omitted (the strip renders what happened, not a calendar). `avgPowerWatts` is the mean
 * across rides that have it — null when none do. Rides marked `excludeFromStats` never count.
 */
export async function weeklyStats({ weeks, sport }: { weeks: number; sport?: string }): Promise<WeeklyStats> {
  const weekStart = sql<string>`(date_trunc('week', ${ride.localDate}::date))::date`;
  const conds: (SQL | undefined)[] = [live(), eq(ride.excludeFromStats, false)];
  if (sport) conds.push(eq(ride.sport, sport));
  const rows = await db
    .select({
      weekStart,
      rides: count(),
      distanceMeters: sql<number>`coalesce(sum(${counted("distanceMeters", ride.distanceMeters)}), 0)::float8`,
      movingSeconds: sql<number>`coalesce(sum(${counted("movingSeconds", ride.movingSeconds)}), 0)::float8`,
      totalAscentMeters: sql<number>`coalesce(sum(${counted("totalAscentMeters", ride.totalAscentMeters)}), 0)::float8`,
      avgPowerWatts: sql<number | null>`avg(${counted("avgPowerWatts", ride.avgPowerWatts)})::float8`,
    })
    .from(ride)
    .where(and(...conds))
    .groupBy(weekStart)
    .orderBy(desc(weekStart))
    .limit(weeks);
  return {
    weeks: rows.map((r) => ({
      weekStart: r.weekStart,
      rides: Number(r.rides),
      distanceMeters: Number(r.distanceMeters),
      movingSeconds: Number(r.movingSeconds),
      totalAscentMeters: Number(r.totalAscentMeters),
      avgPowerWatts: r.avgPowerWatts == null ? null : Number(r.avgPowerWatts),
    })),
  };
}

/**
 * Every live ride's GPS box, from the session the device wrote (`necLat`/`necLong`/`swcLat`/
 * `swcLong`, semicircles, present on both of Curtis's devices). Null for a ride without GPS. Oldest
 * first. Reads four numbers per ride, never a stream.
 */
export async function rideBounds(): Promise<RideBoundsView[]> {
  const deg = (key: string) => sql<number | null>`((${ride.rawSession}->>${key})::float8 * 180.0 / 2147483648.0)`;
  const rows = await db
    .select({
      id: ride.id,
      localDate: ride.localDate,
      startedAt: ride.startedAt,
      excludeFromStats: ride.excludeFromStats,
      maxLat: deg("necLat"),
      maxLon: deg("necLong"),
      minLat: deg("swcLat"),
      minLon: deg("swcLong"),
    })
    .from(ride)
    .where(live())
    .orderBy(ride.startedAt);
  return rows.map((r) => {
    const box = [r.minLat, r.minLon, r.maxLat, r.maxLon].map((v) => (v == null ? null : Number(v)));
    const ok = box.every((v) => v != null && Number.isFinite(v));
    return {
      id: r.id,
      localDate: r.localDate,
      startedAt: r.startedAt.toISOString(),
      excludeFromStats: r.excludeFromStats,
      bounds: ok ? { minLat: box[0]!, minLon: box[1]!, maxLat: box[2]!, maxLon: box[3]! } : null,
    };
  });
}

// --- The human layer + lifecycle ---

/** PATCH the human layer (the schema already guarantees nothing else arrives). Returns the view. */
export async function patchRide(
  id: string,
  patch: { name?: string | null; note?: string | null; excludeFromStats?: boolean }
): Promise<RideView | null> {
  const rows = await db
    .update(ride)
    .set(patch)
    .where(and(live(), eq(ride.id, id)))
    .returning();
  return rows[0] ? rideToView(rows[0]) : null;
}

/**
 * Store a ride's cuts and the facts derived from them (computed by the caller from the raw file;
 * `cutFacts` null when nothing is cut). Only `ingest.updateRide` and reprocess call this.
 */
export async function setRideCuts(id: string, cuts: Cut[] | null, cutFacts: CutFacts | null): Promise<RideView | null> {
  const rows = await db
    .update(ride)
    .set({ cuts, cutFacts })
    .where(and(live(), eq(ride.id, id)))
    .returning();
  return rows[0] ? rideToView(rows[0]) : null;
}

/** Soft delete (the kernel default). The blob stays — finished ≠ purged. */
export async function softDeleteRide(id: string): Promise<boolean> {
  const rows = await db
    .update(ride)
    .set({ deletedAt: new Date() })
    .where(and(live(), eq(ride.id, id)))
    .returning({ id: ride.id });
  return rows.length > 0;
}

/**
 * Hard delete (primary key only, route-gated). Cascades to the stream; returns the row so the
 * route can also remove the blob. Works on soft-deleted rows too (that's the cleanup path).
 */
export async function hardDeleteRide(id: string): Promise<Ride | null> {
  const rows = await db.delete(ride).where(eq(ride.id, id)).returning();
  return rows[0] ?? null;
}

/** Internal: the storage row incl. blobKey (reprocess/delete orchestration), live rows only. */
export async function getRideStorageRow(id: string): Promise<Ride | null> {
  return getRideRow(id);
}
