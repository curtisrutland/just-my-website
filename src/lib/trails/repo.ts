import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { trail, trailPass, type Trail, type TrailPass } from "@/lib/db/schema";
import {
  passInputSchema,
  type Difficulty,
  type Direction,
  type PassInput,
  type TrailFieldsPatch,
} from "./schema";
import type {
  RidePassView,
  TrailBounds,
  TrailDetail,
  TrailHistory,
  TrailLine,
  TrailPassView,
  TrailSource,
  TrailView,
} from "./types";

/**
 * Trails module — repository (docs/trails-model.md). The only place the `trail` and `trail_pass`
 * tables are touched. A logging module: every read is answered from these two tables, never from
 * the rides module (CONVENTIONS §9). The passes are a projection the matching surface
 * (`src/lib/surfaces/trail-matching.ts`) rebuilds; history is derived from them on read.
 *
 * neon-http has no interactive transactions, so replace-the-set writes go through `db.batch`.
 */

/** A write the trails module refuses: a stretch that can't be a trail (400), an unknown trail or
 *  ride (404), or a name clash (409). Routes and actions map it. */
export class TrailError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string
  ) {
    super(message);
  }
}

const liveTrail = isNull(trail.deletedAt);

// -- Views --------------------------------------------------------------------------------------

export function toPassView(p: TrailPass): TrailPassView {
  return {
    id: p.id,
    trailId: p.trailId,
    rideId: p.rideId,
    lineVersion: p.lineVersion,
    direction: p.direction as Direction,
    startSeconds: p.startSeconds,
    endSeconds: p.endSeconds,
    movingSeconds: p.movingSeconds,
    elapsedSeconds: p.elapsedSeconds,
    distanceMeters: p.distanceMeters,
    jumps: p.jumps,
    doubtfulJumps: p.doubtfulJumps,
    rideLocalDate: p.rideLocalDate,
    rideStartedAt: p.rideStartedAt.toISOString(),
  };
}

/**
 * A trail's history from its passes (any order): counts, first and last ridden, real jumps, and
 * per direction the best (least moving time) and latest pass. Directions are never mixed.
 */
export function historyOf(passes: TrailPassView[]): TrailHistory {
  const byNewest = [...passes].sort((a, b) => b.rideStartedAt.localeCompare(a.rideStartedAt) || b.startSeconds - a.startSeconds);
  const ref = (p: TrailPassView) => ({
    passId: p.id,
    rideId: p.rideId,
    rideLocalDate: p.rideLocalDate,
    movingSeconds: p.movingSeconds,
    elapsedSeconds: p.elapsedSeconds,
  });
  const direction = (d: Direction) => {
    const these = byNewest.filter((p) => p.direction === d);
    if (!these.length) return null;
    const best = these.reduce((a, b) => (b.movingSeconds < a.movingSeconds ? b : a));
    return { passes: these.length, best: ref(best), latest: ref(these[0]) };
  };
  return {
    passes: passes.length,
    rides: new Set(passes.map((p) => p.rideId)).size,
    firstRiddenOn: byNewest.length ? byNewest[byNewest.length - 1].rideLocalDate : null,
    lastRiddenOn: byNewest.length ? byNewest[0].rideLocalDate : null,
    jumps: passes.reduce((n, p) => n + p.jumps, 0),
    forward: direction("forward"),
    reverse: direction("reverse"),
  };
}

function toTrailView(row: Trail, passes: TrailPassView[]): TrailView {
  const line = row.line as TrailLine;
  const last = line.lat.length - 1;
  return {
    id: row.id,
    name: row.name,
    system: row.system,
    difficulty: (row.difficulty as Difficulty | null) ?? null,
    note: row.note,
    lengthMeters: row.lengthMeters,
    start: { lat: line.lat[0], lon: line.lon[0] },
    end: { lat: line.lat[last], lon: line.lon[last] },
    bounds: row.bounds as TrailBounds,
    source: row.source as TrailSource,
    lineVersion: row.lineVersion,
    history: historyOf(passes),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function passesFor(trailIds: string[]): Promise<Map<string, TrailPassView[]>> {
  const out = new Map<string, TrailPassView[]>();
  if (!trailIds.length) return out;
  const rows = await db
    .select()
    .from(trailPass)
    .where(inArray(trailPass.trailId, trailIds))
    .orderBy(desc(trailPass.rideStartedAt), desc(trailPass.startSeconds));
  for (const r of rows) {
    const list = out.get(r.trailId) ?? [];
    list.push(toPassView(r));
    out.set(r.trailId, list);
  }
  return out;
}

// -- Reads --------------------------------------------------------------------------------------

/** Every live trail with its history, by system then name (ungrouped last). */
export async function listTrails(opts: { system?: string } = {}): Promise<TrailView[]> {
  const rows = await db
    .select()
    .from(trail)
    .where(opts.system ? and(liveTrail, sql`lower(${trail.system}) = lower(${opts.system})`) : liveTrail)
    .orderBy(sql`${trail.system} asc nulls last`, asc(sql`lower(${trail.name})`));
  const passes = await passesFor(rows.map((r) => r.id));
  return rows.map((r) => toTrailView(r, passes.get(r.id) ?? []));
}

/** One live trail with its line and every pass, newest first. */
export async function getTrail(id: string): Promise<TrailDetail | null> {
  const row = await getTrailRow(id);
  if (!row) return null;
  const passes = (await passesFor([id])).get(id) ?? [];
  return { ...toTrailView(row, passes), line: row.line as TrailLine, passes };
}

export async function getTrailRow(id: string): Promise<Trail | null> {
  const [row] = await db
    .select()
    .from(trail)
    .where(and(eq(trail.id, id), liveTrail));
  return row ?? null;
}

/** The trails a ride covered, in the order it rode them. */
export async function passesForRide(rideId: string): Promise<RidePassView[]> {
  const rows = await db
    .select({ pass: trailPass, trail: { id: trail.id, name: trail.name, system: trail.system, difficulty: trail.difficulty } })
    .from(trailPass)
    .innerJoin(trail, eq(trailPass.trailId, trail.id))
    .where(and(eq(trailPass.rideId, rideId), liveTrail))
    .orderBy(asc(trailPass.startSeconds));
  return rows.map((r) => ({
    ...toPassView(r.pass),
    trail: { ...r.trail, difficulty: (r.trail.difficulty as Difficulty | null) ?? null },
  }));
}

/** Every live trail's name and system, light (no passes): for pickers. */
export async function listTrailNames(): Promise<{ id: string; name: string; system: string | null }[]> {
  return db
    .select({ id: trail.id, name: trail.name, system: trail.system })
    .from(trail)
    .where(liveTrail)
    .orderBy(sql`${trail.system} asc nulls last`, asc(sql`lower(${trail.name})`));
}

/** The system names in use, for suggestions. */
export async function listSystems(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ system: trail.system })
    .from(trail)
    .where(and(liveTrail, sql`${trail.system} is not null`))
    .orderBy(asc(trail.system));
  return rows.map((r) => r.system!);
}

/** What the matcher needs of every live trail. */
export type MatchableTrail = { id: string; line: TrailLine; lengthMeters: number; bounds: TrailBounds; lineVersion: number };

export async function matchableTrails(): Promise<MatchableTrail[]> {
  const rows = await db
    .select({ id: trail.id, line: trail.line, lengthMeters: trail.lengthMeters, bounds: trail.bounds, lineVersion: trail.lineVersion })
    .from(trail)
    .where(liveTrail);
  return rows.map((r) => ({ ...r, line: r.line as TrailLine, bounds: r.bounds as TrailBounds }));
}

// -- Writes -------------------------------------------------------------------------------------

async function assertNameFree(name: string, system: string | null, exceptId?: string) {
  const [clash] = await db
    .select({ id: trail.id })
    .from(trail)
    .where(
      and(
        liveTrail,
        sql`lower(${trail.name}) = lower(${name})`,
        sql`lower(coalesce(${trail.system}, '')) = lower(${system ?? ""})`,
        exceptId ? ne(trail.id, exceptId) : undefined
      )
    );
  if (clash) throw new TrailError(409, `A trail named "${name}" already exists${system ? ` in ${system}` : ""}`);
}

/** A trail's line and where it came from, as the matching surface measured it. */
export type TrailGeometry = { line: TrailLine; lengthMeters: number; bounds: TrailBounds; source: TrailSource };

export async function createTrail(
  fields: { name: string; system?: string | null; difficulty?: Difficulty | null; note?: string | null },
  geometry: TrailGeometry
): Promise<Trail> {
  const system = fields.system ?? null;
  await assertNameFree(fields.name, system);
  const [row] = await db
    .insert(trail)
    .values({
      id: randomUUID(),
      name: fields.name,
      system,
      difficulty: fields.difficulty ?? null,
      note: fields.note ?? null,
      ...geometry,
    })
    .returning();
  return row;
}

/** Change the descriptive fields. Null when the trail doesn't exist. */
export async function patchTrailFields(id: string, patch: TrailFieldsPatch): Promise<Trail | null> {
  const row = await getTrailRow(id);
  if (!row) return null;
  const name = patch.name ?? row.name;
  const system = patch.system !== undefined ? patch.system : row.system;
  if (patch.name !== undefined || patch.system !== undefined) await assertNameFree(name, system, id);
  const [updated] = await db
    .update(trail)
    .set({
      name,
      system,
      ...(patch.difficulty !== undefined ? { difficulty: patch.difficulty } : {}),
      ...(patch.note !== undefined ? { note: patch.note } : {}),
    })
    .where(and(eq(trail.id, id), liveTrail))
    .returning();
  return updated ?? null;
}

/** Replace a trail's line (bumps `lineVersion`). The caller rematches its passes. */
export async function replaceTrailLine(id: string, geometry: TrailGeometry): Promise<Trail | null> {
  const [updated] = await db
    .update(trail)
    .set({ ...geometry, lineVersion: sql`${trail.lineVersion} + 1` })
    .where(and(eq(trail.id, id), liveTrail))
    .returning();
  return updated ?? null;
}

/** Soft delete. Its passes stay (a projection) but no read shows a deleted trail's. */
export async function softDeleteTrail(id: string): Promise<boolean> {
  const rows = await db
    .update(trail)
    .set({ deletedAt: new Date() })
    .where(and(eq(trail.id, id), liveTrail))
    .returning({ id: trail.id });
  return rows.length > 0;
}

/** Hard delete (the full-access key only): the trail and, by cascade, its passes. */
export async function hardDeleteTrail(id: string): Promise<boolean> {
  const rows = await db.delete(trail).where(eq(trail.id, id)).returning({ id: trail.id });
  return rows.length > 0;
}

function passRows(trailId: string, passes: PassInput[]) {
  return passes.map((raw) => {
    const p = passInputSchema.parse(raw);
    return { ...p, trailId, rideStartedAt: new Date(p.rideStartedAt) };
  });
}

/** Rebuild one trail's passes wholesale (after marking it or replacing its line, or the sweep). */
export async function replacePassesForTrail(trailId: string, passes: PassInput[]): Promise<void> {
  const rows = passRows(trailId, passes);
  const del = db.delete(trailPass).where(eq(trailPass.trailId, trailId));
  if (rows.length) await db.batch([del, db.insert(trailPass).values(rows)]);
  else await del;
}

/** Rebuild one ride's passes on every trail (after it's uploaded, reprocessed or re-cut). */
export async function replacePassesForRide(rideId: string, byTrail: { trailId: string; passes: PassInput[] }[]): Promise<void> {
  const rows = byTrail.flatMap((t) => passRows(t.trailId, t.passes));
  if (rows.some((r) => r.rideId !== rideId)) throw new Error("replacePassesForRide: a pass belongs to another ride");
  const del = db.delete(trailPass).where(eq(trailPass.rideId, rideId));
  if (rows.length) await db.batch([del, db.insert(trailPass).values(rows)]);
  else await del;
}

/** Drop a ride's passes (it was deleted). */
export async function forgetRide(rideId: string): Promise<void> {
  await db.delete(trailPass).where(eq(trailPass.rideId, rideId));
}

/** Drop the passes of rides that no longer exist (the sweep hands over the live ride ids). */
export async function forgetRidesExcept(liveRideIds: string[]): Promise<number> {
  const rows = await db.select({ rideId: trailPass.rideId }).from(trailPass);
  const keep = new Set(liveRideIds);
  const gone = [...new Set(rows.map((r) => r.rideId).filter((id) => !keep.has(id)))];
  if (gone.length) await db.delete(trailPass).where(inArray(trailPass.rideId, gone));
  return gone.length;
}
