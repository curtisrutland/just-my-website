import { decodeFitSamples } from "../../../src/lib/rides/fit";
import { type Api, unwrap } from "./client";

/**
 * One ride at full resolution: its raw FIT file (GET /api/rides/{id}/fit), decoded by the site's
 * own decoder. There is no second decoder, so the channel names and unit conversions are exactly
 * the ones ingestion uses (docs/infographics.md §4). `t` is each sample's own offset in seconds.
 *
 * Only for a piece that needs every sample. The 10 s stream on the ride detail answers most
 * questions, including which rides are in an area.
 */
export async function fullResolution(api: Api, rideId: string) {
  const [bytes, ride] = await Promise.all([
    api.rides.GET("/api/rides/{id}/fit", { params: { path: { id: rideId } }, parseAs: "arrayBuffer" }).then(unwrap),
    api.rides.GET("/api/rides/{id}", { params: { path: { id: rideId } } }).then(unwrap),
  ]);
  const { startedAt, data } = decodeFitSamples(Buffer.from(bytes));
  return { startedAt: startedAt.toISOString(), data: dropCuts(data, ride.cuts ?? []) };
}

/**
 * Leave out the samples inside a ride's cuts (docs/archive/ride-cuts-spec.md): a cut part wasn't riding
 * (the drive home), so a piece never draws or counts it. The kept samples keep their own `t`.
 */
export function dropCuts(data: Record<string, (number | null)[]>, cuts: { startSeconds: number; endSeconds: number }[]) {
  if (!cuts.length) return data;
  const t = data.t as number[];
  const keep = t.map((s) => !cuts.some((c) => s >= c.startSeconds && s < c.endSeconds));
  return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.filter((_, i) => keep[i])]));
}
