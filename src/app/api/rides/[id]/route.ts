import type { NextRequest } from "next/server";
import { refreshRideTag } from "@/lib/surfaces/garage-tagging";
import { forgetRideQuietly, matchRideQuietly } from "@/lib/surfaces/trail-matching";
import { requireBearer, requirePrimary, requireScope } from "@/lib/auth/tokens";
import { errorResponse, notFound, parseJson } from "@/lib/http/errors";
import { noContent, ok } from "@/lib/http/responses";
import { deleteRideFile } from "@/lib/rides/blob";
import { CutError, updateRide } from "@/lib/rides/ingest";
import { getRide, hardDeleteRide, softDeleteRide } from "@/lib/rides/repo";
import { ridePatchSchema } from "@/lib/rides/schema";

type Ctx = { params: Promise<{ id: string }> };

/** GET — the full ride. `?streams=1` includes the downsampled arrays (heavy; off by default —
 *  the agent wants the summary, not 1,800-point arrays). */
export async function GET(request: NextRequest, { params }: Ctx) {
  const auth = await requireScope(request, "rides:read");
  if (!auth.ok) return auth.response;
  const includeStream = request.nextUrl.searchParams.get("streams") === "1";
  const ride = await getRide((await params).id, { includeStream });
  return ride ? ok(ride) : notFound("Ride not found");
}

/**
 * PATCH — the human layer ONLY: `name`, `note` (both clearable), `excludeFromStats`, and `cuts`
 * (time ranges that weren't riding; replaces the set, `[]` = reviewed with nothing to cut, null =
 * back to unreviewed). Every measured column is immutable from the surfaces — `.strict()` turns
 * `{ avgPowerWatts: 250 }` into a 400. Corrections to facts happen via reprocess. Cuts that cover
 * the whole ride are a 400 (that's what `excludeFromStats` is for).
 *
 * When `excludeFromStats` or `cuts` change, this surface also hands the ride to the garage so its
 * copied facts (the flag, the cut-adjusted distance and time) and so the bike's totals follow
 * (CONVENTIONS §9: a surface writes each module through its own repo). Best-effort: the ride's
 * write stands, and the /garage sweep refreshes it.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = requireBearer(request);
  if (!auth.ok) return auth.response;
  const parsed = await parseJson(request, ridePatchSchema);
  if (!parsed.ok) return parsed.response;
  let ride;
  try {
    ride = await updateRide((await params).id, parsed.data);
  } catch (e) {
    if (e instanceof CutError) return errorResponse(400, "validation_error", e.message, { cuts: [e.message] });
    throw e;
  }
  if (!ride) return notFound("Ride not found");
  if (parsed.data.excludeFromStats !== undefined || parsed.data.cuts !== undefined) {
    await refreshRideTag(ride);
    await matchRideQuietly(ride.id);
  }
  return ok(ride);
}

/**
 * DELETE — soft by default (agent token allowed; the blob stays). `?hard=true` requires the
 * primary key, cascades to the stream, and removes the raw file from Blob storage too.
 */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const hard = request.nextUrl.searchParams.get("hard") === "true";
  const auth = hard ? requirePrimary(request) : requireBearer(request);
  if (!auth.ok) return auth.response;
  const id = (await params).id;
  if (!hard) {
    if (!(await softDeleteRide(id))) return notFound("Ride not found");
    await forgetRideQuietly(id);
    return noContent();
  }
  const row = await hardDeleteRide(id);
  if (!row) return notFound("Ride not found");
  await forgetRideQuietly(id);
  await deleteRideFile(row.blobKey);
  return noContent();
}
