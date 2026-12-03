/**
 * Export GPS-free test fixtures for ride cuts (src/lib/rides/cuts.test.ts, docs/archive/ride-cuts-spec.md).
 *
 *   npx tsx scripts/export-cut-fixtures.ts
 *
 * Reads three real rides (their device facts from the DB, their raw FIT from Blob) and writes
 * src/lib/rides/fixtures/cuts-<date>.json with the device facts, full-resolution samples, timer
 * spans and the stored 10 s stream. Position channels (lat, lon) and MTB dynamics (grit, flow)
 * are dropped: the fixtures carry no location, so unlike the raw .fit fixture they can be committed.
 */
import { config } from "dotenv";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

config({ path: ".env.local" });

const RIDES: Record<string, string> = {
  // A drive at the end (the pump track, then home).
  "cuts-2026-11-07": "49f96708-2414-436b-9897-2cd854fea5de",
  // A drive in the middle (trailhead to the skills course), timer stopped after it.
  "cuts-2026-09-26": "d39ce08a-dba3-473f-8186-38e855d75425",
};
const DROP = new Set(["lat", "lon", "grit", "flow"]);

function strip(data: Record<string, (number | null)[]>, digits: number) {
  const out: Record<string, (number | null)[]> = {};
  for (const [k, v] of Object.entries(data)) {
    if (DROP.has(k)) continue;
    out[k] = v.map((x) => (x == null ? null : Number(x.toFixed(digits))));
  }
  return out;
}

async function main() {
  const { getRide, getRideStorageRow, listRides } = await import("@/lib/rides/repo");
  const { getRideFile } = await import("@/lib/rides/blob");
  const { decodeFitCutInputs } = await import("@/lib/rides/fit");

  // The ride that came closest to looking like a drive without being one (detector margin).
  const { items } = await listRides({ limit: 500, offset: 0 });
  let nearest: { id: string; date: string; buckets: number } | null = null;
  for (const r of items) {
    if (Object.values(RIDES).includes(r.id)) continue;
    const d = await getRide(r.id, { includeStream: true });
    const sp = d?.stream?.data.speed;
    if (!sp) continue;
    const buckets = sp.filter((v) => (v ?? 0) >= 11).length;
    if (!nearest || buckets > nearest.buckets) nearest = { id: r.id, date: r.localDate, buckets };
  }
  if (nearest) RIDES[`cuts-nearmiss-${nearest.date}`] = nearest.id;

  for (const [name, id] of Object.entries(RIDES)) {
    const ride = (await getRide(id, { includeStream: true }))!;
    const row = (await getRideStorageRow(id))!;
    const { samples, timerSpans } = decodeFitCutInputs((await getRideFile(row.blobKey))!);
    const device = {
      elapsedSeconds: ride.elapsedSeconds,
      movingSeconds: ride.movingSeconds,
      distanceMeters: ride.distanceMeters,
      totalAscentMeters: ride.totalAscentMeters,
      totalDescentMeters: ride.totalDescentMeters,
      avgSpeedMps: ride.avgSpeedMps,
      maxSpeedMps: ride.maxSpeedMps,
      avgHeartRate: ride.avgHeartRate,
      maxHeartRate: ride.maxHeartRate,
      avgCadence: ride.avgCadence,
      maxCadence: ride.maxCadence,
      avgPowerWatts: ride.avgPowerWatts,
      maxPowerWatts: ride.maxPowerWatts,
      normalizedPowerWatts: ride.normalizedPowerWatts,
      avgTemperatureC: ride.avgTemperatureC,
      timeInHrZone: ride.timeInHrZone,
    };
    const fixture = {
      note: `${ride.localDate} ${ride.sportProfileName}: exported by scripts/export-cut-fixtures.ts; no position data`,
      device,
      timerSpans,
      samples: strip(samples, 3),
      stream: { resolutionSeconds: ride.stream!.resolutionSeconds, data: strip(ride.stream!.data, 3) },
    };
    const path = join("src/lib/rides/fixtures", `${name}.json`);
    writeFileSync(path, JSON.stringify(fixture));
    console.log(`wrote ${path} (${samples.t.length} samples, ${timerSpans.length} timer spans)`);
  }
}

main().then(() => process.exit(0));
