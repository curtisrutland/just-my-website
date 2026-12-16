import { rideBounds } from "@/lib/rides/repo";
import { getRideTrack } from "@/lib/rides/track";
import type { RideBoundsView, RideTrackView } from "@/lib/rides/types";
import { boundsOf, boxesNear, ENDPOINT_RADIUS_M, findPasses, lineFromTrack, projector, type Pass } from "@/lib/trails/match";
import {
  createTrail,
  forgetRide,
  forgetRidesExcept,
  getTrail,
  getTrailRow,
  listTrails,
  matchableTrails,
  patchTrailFields,
  replacePassesForRide,
  replacePassesForTrail,
  replaceTrailLine,
  TrailError,
  type MatchableTrail,
  type TrailGeometry,
} from "@/lib/trails/repo";
import type { PassInput, TrailCreate, TrailPatch, TrailSourceInput } from "@/lib/trails/schema";
import type { RematchResult, TrailDetail, TrailLine, TrailView } from "@/lib/trails/types";

/**
 * The writes that cross from rides into trails (CONVENTIONS §9; docs/trails-model.md), shared by
 * every surface that makes them: the web actions, the API routes and the MCP tools. Each reads
 * rides only through the rides repo's read functions (`rideBounds`, `getRideTrack`) and hands the
 * result to the trails repo's own write path, so neither module reads the other. A pass carries
 * the ride facts it needs, copied in here.
 */

/** A ride stretch as a trail's line. Throws `TrailError` 404 (no ride) or 400 (no GPS there). */
export async function geometryFromRide(source: TrailSourceInput): Promise<TrailGeometry> {
  const track = await getRideTrack(source.rideId);
  if (!track) throw new TrailError(404, "Ride not found");
  const end = track.t[track.t.length - 1] ?? 0;
  if (source.startSeconds >= end) throw new TrailError(400, "That stretch starts after the ride ends");
  const got = lineFromTrack(track, source.startSeconds, source.endSeconds);
  if (!got || got.line.lat.length < 10) throw new TrailError(400, "That stretch of the ride has no GPS track");
  return {
    line: got.line,
    lengthMeters: got.lengthMeters,
    bounds: boundsOf(got.line),
    source: { kind: "ride", ...source },
  };
}

function toPassInputs(rideId: string, lineVersion: number, track: RideTrackView, passes: Pass[]): PassInput[] {
  return passes.map((p) => ({
    rideId,
    lineVersion,
    ...p,
    rideLocalDate: track.localDate,
    rideStartedAt: track.startedAt,
  }));
}

/** The rides worth reading for a trail: near its box, with GPS, counted in stats. */
function candidateRides(rides: RideBoundsView[], t: Pick<MatchableTrail, "bounds">): RideBoundsView[] {
  return rides.filter((r) => r.bounds && !r.excludeFromStats && boxesNear(r.bounds, t.bounds));
}

/** Find every ride's passes over one trail and replace that trail's set. */
async function matchTrail(t: MatchableTrail): Promise<number> {
  const passes: PassInput[] = [];
  for (const r of candidateRides(await rideBounds(), t)) {
    const track = await getRideTrack(r.id);
    if (!track) continue;
    passes.push(...toPassInputs(r.id, t.lineVersion, track, findPasses(t, track)));
  }
  await replacePassesForTrail(t.id, passes);
  return passes.length;
}

/** Mark a trail on a ride, then find it on every ride. `geometry` saves a second read when the
 *  caller already measured the stretch (the web's duplicate check). */
export async function markTrail(input: TrailCreate, measured?: TrailGeometry): Promise<TrailDetail> {
  const geometry = measured ?? (await geometryFromRide(input.source));
  const row = await createTrail(input, geometry);
  await matchTrail({ ...row, line: geometry.line, bounds: geometry.bounds });
  return (await getTrail(row.id))!;
}

/** Change a trail: its descriptive fields, and (`source`) its line, which rematches every ride. */
export async function updateTrail(id: string, patch: TrailPatch): Promise<TrailDetail | null> {
  const { source, ...fields } = patch;
  if (!(await getTrailRow(id))) return null;
  if (Object.keys(fields).length) await patchTrailFields(id, fields);
  if (source) {
    const geometry = await geometryFromRide(source);
    const row = await replaceTrailLine(id, geometry);
    if (!row) return null;
    await matchTrail({ ...row, line: geometry.line, bounds: geometry.bounds });
  }
  return getTrail(id);
}

/**
 * Rematch one ride against every trail (after it's uploaded, reprocessed, re-cut, or its
 * exclude-from-stats flag changes). An excluded ride, or one without GPS, ends with no passes.
 */
export async function matchRide(rideId: string): Promise<number> {
  const ride = (await rideBounds()).find((r) => r.id === rideId);
  const near = ride?.bounds && !ride.excludeFromStats ? (await matchableTrails()).filter((t) => boxesNear(ride.bounds!, t.bounds)) : [];
  if (!near.length) {
    await replacePassesForRide(rideId, []);
    return 0;
  }
  const track = await getRideTrack(rideId);
  if (!track) {
    await replacePassesForRide(rideId, []);
    return 0;
  }
  const byTrail = near.map((t) => ({ trailId: t.id, passes: toPassInputs(rideId, t.lineVersion, track, findPasses(t, track)) }));
  await replacePassesForRide(rideId, byTrail);
  return byTrail.reduce((n, t) => n + t.passes.length, 0);
}

/** `matchRide`, best-effort: the ride's own write stands, and the rematch sweep repairs a miss. */
export async function matchRideQuietly(rideId: string): Promise<void> {
  try {
    await matchRide(rideId);
  } catch (e) {
    console.error("trail match after ride write failed", e);
  }
}

/** After a ride is deleted, drop its passes. Best-effort, like `matchRideQuietly`. */
export async function forgetRideQuietly(rideId: string): Promise<void> {
  try {
    await forgetRide(rideId);
  } catch (e) {
    console.error("trail forget after ride delete failed", e);
  }
}

/**
 * The sweep (`POST /api/trails/rematch`): rematch every trail against every ride, reading each
 * ride's raw file at most once, and drop passes of rides that are gone.
 */
export async function rematchAll(): Promise<RematchResult> {
  const trails = await matchableTrails();
  const rides = await rideBounds();
  const byTrail = new Map<string, PassInput[]>(trails.map((t) => [t.id, []]));
  let ridesRead = 0;
  for (const r of rides) {
    if (!r.bounds || r.excludeFromStats) continue;
    const near = trails.filter((t) => boxesNear(r.bounds!, t.bounds));
    if (!near.length) continue;
    const track = await getRideTrack(r.id);
    ridesRead++;
    if (!track) continue;
    for (const t of near) byTrail.get(t.id)!.push(...toPassInputs(r.id, t.lineVersion, track, findPasses(t, track)));
  }
  let passes = 0;
  for (const [trailId, list] of byTrail) {
    await replacePassesForTrail(trailId, list);
    passes += list.length;
  }
  await forgetRidesExcept(rides.map((r) => r.id));
  return { trails: trails.length, ridesRead, passes };
}

/**
 * Trails that already start and end where this line does (either way round): marking it again
 * is probably meant as "replace that trail's line", so the marking UI offers that instead.
 */
export async function similarTrails(line: TrailLine): Promise<TrailView[]> {
  const n = line.lat.length - 1;
  const proj = projector({ lat: line.lat[0], lon: line.lon[0] });
  const a = proj(line.lat[0], line.lon[0]);
  const b = proj(line.lat[n], line.lon[n]);
  const near = (p: [number, number], q: { lat: number; lon: number }) => {
    const [x, y] = proj(q.lat, q.lon);
    return Math.hypot(p[0] - x, p[1] - y) <= ENDPOINT_RADIUS_M;
  };
  return (await listTrails()).filter(
    (t) => (near(a, t.start) && near(b, t.end)) || (near(a, t.end) && near(b, t.start))
  );
}
