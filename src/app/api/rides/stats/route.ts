import type { NextRequest } from "next/server";
import { loadRideStats } from "@/app/(app)/rides/stats/load";
import { grantsScope, requireScope } from "@/lib/auth/tokens";
import { todayISO } from "@/lib/date";
import { validationError } from "@/lib/http/errors";
import { ok } from "@/lib/http/responses";
import { rideStatsQuerySchema } from "@/lib/rides/schema";

/**
 * GET /api/rides/stats — how much riding in a period, sliced by ride type and bike: the same view
 * the web `/rides/stats` page renders, built by the same function (docs/ios-app.md §11).
 *  - `period` — 'YYYY-MM', 'YYYY' or 'all'; default the current month
 *  - `type`   — mtb | gravel_road | bmx | other (a ride's type is its bike's kind; see `typesFrom`)
 *  - `bike`   — a bike id or 'untagged'
 *
 * Needs `rides:read`. The bike fields are garage data, so they come back only to a caller that also
 * holds `garage:read` (the env tokens hold every scope); otherwise they are null and a `bike` slice
 * is ignored (`slice.bikeIgnored`).
 */
export async function GET(request: NextRequest) {
  const auth = await requireScope(request, "rides:read");
  if (!auth.ok) return auth.response;
  const sp = request.nextUrl.searchParams;
  const parsed = rideStatsQuerySchema.safeParse({
    period: sp.get("period") ?? undefined,
    type: sp.get("type") ?? undefined,
    bike: sp.get("bike") ?? undefined,
  });
  if (!parsed.success) return validationError(parsed.error);
  return ok(await loadRideStats(parsed.data, todayISO(), { withGarage: grantsScope(auth, "garage:read") }));
}
