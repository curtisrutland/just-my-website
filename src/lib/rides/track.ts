import { getRideFile } from "./blob";
import { decodeFitCutInputs } from "./fit";
import { getRide, getRideStorageRow } from "./repo";
import type { RideTrackView } from "./types";

/**
 * A ride's track at full detail (`rideTrackSchema`): every record from the raw file, the timer
 * spans, its cuts and its jumps. A rides READ for work that needs every GPS point (the trails
 * matcher, #163), so other code never touches the blob or the decoder. One blob read per call.
 * Null for an unknown or deleted ride; throws when the raw file is missing (it never should be).
 */
export async function getRideTrack(id: string): Promise<RideTrackView | null> {
  const [row, detail] = await Promise.all([getRideStorageRow(id), getRide(id)]);
  if (!row || !detail) return null;
  const bytes = await getRideFile(row.blobKey);
  if (!bytes) throw new Error(`Raw file missing for ride ${id}`);
  const { samples, timerSpans } = decodeFitCutInputs(bytes);
  const n = samples.t.length;
  const col = (name: string) => (samples[name] as (number | null)[] | undefined) ?? new Array<number | null>(n).fill(null);
  return {
    id,
    startedAt: detail.startedAt,
    localDate: detail.localDate,
    t: samples.t as number[],
    lat: col("lat"),
    lon: col("lon"),
    distance: col("distance"),
    timerSpans,
    cuts: detail.cuts,
    jumps: detail.jumps,
  };
}
