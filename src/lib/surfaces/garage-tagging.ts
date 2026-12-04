import { attribute, createRideTag, patchRideTag, softDeleteRideTag, tagsForActivities } from "@/lib/garage/repo";
import { rideTagPatchSchema, type RideFacts } from "@/lib/garage/schema";
import type { AttributeResult, RideTagView } from "@/lib/garage/types";
import { getRide, listRides } from "@/lib/rides/repo";
import type { RideView } from "@/lib/rides/types";

/**
 * The writes that cross from rides into the garage (CONVENTIONS §9), shared by every surface that
 * makes them: the web actions, `PATCH /api/rides/{id}` and the MCP tools. Each one reads a ride
 * through the rides repo and hands its facts to the garage's own write path, so neither module reads
 * the other. Lives in `src/lib/surfaces/` (no module owns it) so the MCP tools can import it.
 */

/** A ride's facts as the garage copies them in. */
export function rideFacts(
  r: Pick<RideView, "id" | "localDate" | "startedAt" | "sportProfileName" | "movingSeconds" | "distanceMeters" | "excludeFromStats">
): RideFacts {
  return {
    activityId: r.id,
    localDate: r.localDate,
    startedAt: r.startedAt,
    sportProfileName: r.sportProfileName,
    movingSeconds: r.movingSeconds,
    distanceMeters: r.distanceMeters,
    excludeFromStats: r.excludeFromStats,
  };
}

/**
 * Put a ride on a bike by hand, move it to another, or (`bikeId` null) untag it. Returns the ride's
 * tag afterwards (null once untagged), or "no-ride" when the ride doesn't exist. A refused bike (it
 * doesn't exist, or it's retired) throws the garage's own `GarageError`.
 */
export async function tagRide(activityId: string, bikeId: string | null): Promise<RideTagView | null | "no-ride"> {
  const existing = (await tagsForActivities([activityId])).get(activityId);
  if (bikeId === null) {
    if (existing) await softDeleteRideTag(existing.id);
    return null;
  }
  if (existing) {
    if (existing.bikeId === bikeId) return existing;
    return patchRideTag(existing.id, rideTagPatchSchema.parse({ bikeId }));
  }
  const ride = await getRide(activityId);
  if (!ride) return "no-ride";
  return (await createRideTag({ ...rideFacts(ride), bikeId })).tag;
}

/** "Apply rules": run every ride, oldest pages included, through the profile rules. Hand tags are never touched. */
export async function applyBikeRules(): Promise<AttributeResult> {
  const facts: RideFacts[] = [];
  for (let offset = 0; ; offset += 200) {
    const { items, count } = await listRides({ limit: 200, offset });
    facts.push(...items.map(rideFacts));
    if (offset + 200 >= count) break;
  }
  return facts.length ? attribute(facts) : { tagged: [], unchanged: [], unmatched: [] };
}

/**
 * After a ride's `excludeFromStats` or `cuts` change, refresh its garage tag so the copied facts and
 * the bike's totals follow. Best-effort: the ride's write stands, and the /garage sweep repairs a miss.
 */
export async function refreshRideTag(ride: RideView): Promise<void> {
  try {
    await attribute([rideFacts(ride)]);
  } catch (e) {
    console.error("garage refresh after ride update failed", e);
  }
}
