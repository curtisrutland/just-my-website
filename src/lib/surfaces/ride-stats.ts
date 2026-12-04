import { listBikes, tagsForActivities } from "@/lib/garage/repo";
import { listRides } from "@/lib/rides/repo";
import { buildRideStats, type StatsBikes } from "@/lib/rides/stats-view";
import type { RideStatsQuery, RideStatsView, RideView } from "@/lib/rides/types";

/**
 * Surface glue for the riding stats (docs/ios-app.md §11), shared by the web `/rides/stats` page,
 * `GET /api/rides/stats` and the MCP `rides_stats` tool so all three build the view from the same
 * reads. It lives here, not beside the page, because `src/lib` never imports from `src/app`. It
 * belongs to no module: `src/lib/surfaces/` holds glue that more than one surface shares. It reads two modules,
 * which a surface may do (CONVENTIONS §9): every cycling ride from the rides repo and, only when
 * the caller may read the garage, the bikes and tags from the garage repo. The numbers themselves
 * are `buildRideStats`, in the rides library, which never imports the garage.
 */
export async function loadRideStats(query: RideStatsQuery, today: string, { withGarage }: { withGarage: boolean }): Promise<RideStatsView> {
  const rides: RideView[] = [];
  for (let offset = 0; ; offset += 500) {
    const { items, count } = await listRides({ sport: "cycling", limit: 500, offset });
    rides.push(...items);
    if (offset + 500 >= count) break;
  }
  let garage: StatsBikes | null = null;
  if (withGarage) {
    const [tags, bikes] = await Promise.all([tagsForActivities(rides.map((r) => r.id)), listBikes({ includeRetired: true })]);
    garage = { bikes, tagOf: new Map([...tags].map(([rideId, t]) => [rideId, t.bikeId])) };
  }
  return buildRideStats(rides, query, today, garage);
}
