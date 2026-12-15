/**
 * Jumps — the Garmin Edge's per-jump `jump` messages (#162). Pure: no DB, no Blob.
 *
 * What the files hold (all 16 Edge files, measured 2026-12-15): only `cycling/mountain` rides carry
 * jumps (80 across 7 rides). Each has a timestamp, a position, `hangTime`, `enhancedSpeed`,
 * `distance` and Garmin's `score`. `height` is NaN on every one and `rotations` never appears, so
 * neither is modeled (the raw file keeps them). `distance` is NOT a separate measurement: it equals
 * speed × hang time exactly on all 80. Hang time and speed are the two real numbers.
 *
 * The Edge also counts rollers as jumps. A jump is DOUBTFUL when it barely left the ground or was
 * barely moving; that is computed on read from the thresholds below, never stored, so tuning them
 * needs no reprocess. Hang time floors at 0.320 s on these files (7 jumps sit exactly there),
 * which looks like the detection minimum: 0.34 s is the edge of it, about 5 in of lift.
 */

/** Below this hang time a "jump" is probably a roller the Edge caught (seconds). */
export const JUMP_MIN_HANG_S = 0.34;
/** Below this speed it is barely moving: 5 mph (m/s). */
export const JUMP_MIN_SPEED_MPS = 5 * 0.44704;

const SEMICIRCLES_TO_DEGREES = 180 / 2 ** 31;

/** One jump as decoded and normalized: SI, degrees, seconds from the ride's start (the stream's clock). */
export type FitJump = {
  offsetSeconds: number;
  lat: number | null;
  lon: number | null;
  distanceMeters: number | null;
  hangTimeSeconds: number | null;
  score: number | null;
  speedMps: number | null;
};

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Normalize the decoded `jumpMesgs` (time order; a jump with no timestamp before the start is dropped). */
export function jumpsFromMessages(mesgs: Record<string, unknown>[], startedAt: Date): FitJump[] {
  const t0 = startedAt.getTime();
  return mesgs
    .filter((m) => m.timestamp instanceof Date && (m.timestamp as Date).getTime() >= t0)
    .map((m) => {
      const lat = finite(m.positionLat);
      const lon = finite(m.positionLong);
      return {
        offsetSeconds: ((m.timestamp as Date).getTime() - t0) / 1000,
        lat: lat == null ? null : lat * SEMICIRCLES_TO_DEGREES,
        lon: lon == null ? null : lon * SEMICIRCLES_TO_DEGREES,
        distanceMeters: finite(m.distance),
        hangTimeSeconds: finite(m.hangTime),
        score: finite(m.score),
        speedMps: finite(m.enhancedSpeed) ?? finite(m.speed),
      };
    })
    .sort((a, b) => a.offsetSeconds - b.offsetSeconds);
}

/** Doubtful: too little air or too little speed to be a real jump. A missing measure never makes it doubtful. */
export function isDoubtfulJump(j: { hangTimeSeconds: number | null; speedMps: number | null }): boolean {
  return (
    (j.hangTimeSeconds != null && j.hangTimeSeconds < JUMP_MIN_HANG_S) ||
    (j.speedMps != null && j.speedMps < JUMP_MIN_SPEED_MPS)
  );
}
