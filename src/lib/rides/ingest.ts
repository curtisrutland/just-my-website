import { getRideFile, putRideFile, rideBlobKey } from "./blob";
import { applyCuts, cutsCoverAll, normalizeCuts, type Cut, type CutFacts } from "./cuts";
import { decodeFitCutInputs, decodeFitRide } from "./fit";
import type { Ride } from "@/lib/db/schema";
import {
  createRideFromFit,
  deviceFactsOf,
  findExisting,
  getRide,
  getRideStorageRow,
  patchRide,
  reprocessRide,
  rideToView,
  setRideCuts,
} from "./repo";
import { fitRideSchema, type RidePatch } from "./schema";
import type { IngestResult, RideDetail, RideView } from "./types";

/**
 * The ONE ingestion pipeline — however the bytes arrive (API upload route in v1, the web
 * server action, the v2 daemon), they pass through here:
 *
 *   bytes → decode (fit.ts) → fitRideSchema.parse → dedupe → Blob put → repo insert
 *
 * The kernel rule survives the binary input: no write path skips validation. Blob-then-DB
 * ordering: a crash between the two strands an orphan blob, which is harmless — the retry
 * writes the same deterministic key and completes the row.
 */

/** Ingest one FIT file. Throws `FitDecodeError` (→ 400) on undecodable/multi-session input. */
export async function ingestFitFile(bytes: Buffer): Promise<IngestResult> {
  const parsed = fitRideSchema.parse(decodeFitRide(bytes));
  const existing = await findExisting(parsed.fileHash, parsed.startedAt, parsed.deviceSerial);
  if (existing) return { ride: rideToView(existing), deduped: true };
  const key = rideBlobKey(parsed.fileHash);
  await putRideFile(key, bytes);
  const row = await createRideFromFit(parsed, key);
  return { ride: rideToView(row), deduped: false };
}

export type ReprocessResult =
  | { status: "ok"; ride: RideDetail }
  | { status: "not_found" }
  | { status: "blob_missing" };

/**
 * Reprocess a ride from its stored raw file: re-decode → re-validate → rewrite the fact
 * columns + rebuild the stream in place. The corrections lever, and how history back-fills
 * when the parser learns new fields. Name/note are never touched.
 */
export async function reprocessRideFromBlob(id: string): Promise<ReprocessResult> {
  const row = await getRideStorageRow(id);
  if (!row) return { status: "not_found" };
  const bytes = await getRideFile(row.blobKey);
  if (!bytes) return { status: "blob_missing" };
  const parsed = fitRideSchema.parse(decodeFitRide(bytes));
  const updated = await reprocessRide(id, parsed);
  if (!updated) return { status: "not_found" };
  // The facts moved, so anything derived from them follows: re-apply the ride's cuts.
  const cuts = (updated.cuts as Cut[] | null) ?? null;
  if (cuts && cuts.length) await setRideCuts(id, cuts, cutFactsFor(updated, bytes, cuts));
  const detail = await getRide(id, { includeStream: false });
  return detail ? { status: "ok", ride: detail } : { status: "not_found" };
}

/** A cut request the ride can't take (a 400). */
export class CutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CutError";
  }
}

/** The ride's facts without `cuts`, measured from its raw file (docs/archive/ride-cuts-spec.md). */
function cutFactsFor(row: Ride, bytes: Buffer, cuts: Cut[]): CutFacts {
  const { samples, timerSpans } = decodeFitCutInputs(bytes);
  return applyCuts(deviceFactsOf(row), samples, timerSpans, cuts);
}

/**
 * The ONE human-layer write path, shared by the web action and PATCH /api/rides/{id}: the
 * patch is already `ridePatchSchema`-parsed. `name`, `note` and `excludeFromStats` go straight to
 * the row. `cuts` (when present) are normalized against the recording, refused if they'd leave
 * nothing (that's what "leave out of totals" is for), and stored with the facts derived from the
 * raw file. `[]` and null store no derived facts. Returns null for an unknown ride.
 */
export async function updateRide(id: string, patch: RidePatch): Promise<RideView | null> {
  const { cuts, ...rest } = patch;
  let view: RideView | null = null;
  if (Object.keys(rest).length) {
    view = await patchRide(id, rest);
    if (!view) return null;
  }
  if (cuts === undefined) {
    if (view) return view;
    const row = await getRideStorageRow(id);
    return row ? rideToView(row) : null;
  }

  const row = await getRideStorageRow(id);
  if (!row) return null;
  if (cuts === null || cuts.length === 0) return setRideCuts(id, cuts, null);

  const normalized = normalizeCuts(cuts, row.elapsedSeconds);
  if (normalized.length === 0) throw new CutError("Those cuts fall outside the recording");
  if (cutsCoverAll(normalized, row.elapsedSeconds)) {
    throw new CutError("Those cuts cover the whole ride; leave it out of totals instead");
  }
  const bytes = await getRideFile(row.blobKey);
  if (!bytes) throw new Error(`Raw file missing for ride ${id}`);
  return setRideCuts(id, normalized, cutFactsFor(row, bytes, normalized));
}
