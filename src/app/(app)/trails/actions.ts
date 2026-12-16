"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import * as z from "zod";
import { geometryFromRide, markTrail, similarTrails, updateTrail } from "@/lib/surfaces/trail-matching";
import { softDeleteTrail, TrailError } from "@/lib/trails/repo";
import { trailCreateSchema, trailFieldsPatchSchema, trailSourceInputSchema } from "@/lib/trails/schema";

/**
 * Trails web write paths (CONVENTIONS §1): `schema.parse → repo`, the same as the token API, through
 * the matching surface where a ride is read. The UI never calls the API.
 */

async function requireUser() {
  const { userId } = await auth();
  if (!userId) throw new Error("unauthorized");
}

function refresh(rideId?: string) {
  revalidatePath("/trails", "layout");
  if (rideId) revalidatePath(`/rides/${rideId}`);
}

/** A refusal the form shows inline (a name clash, a stretch without GPS); anything else throws. */
function message(e: unknown): string {
  if (e instanceof TrailError) return e.message;
  if (e instanceof z.ZodError) return e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
  throw e;
}

export type MarkResult =
  | { ok: true; trailId: string; passes: number }
  | { ok: false; error: string }
  /** Trails already starting and ending where this stretch does: probably meant as a replacement. */
  | { ok: false; similar: { id: string; name: string; system: string | null }[] };

/**
 * Mark a trail on this ride. Unless `asNew`, a trail that already starts and ends here comes back
 * as `similar` so the page can offer to replace its line instead.
 */
export async function markTrailAction(
  rideId: string,
  input: { name: string; system: string; difficulty: string | null; startSeconds: number; endSeconds: number; asNew?: boolean }
): Promise<MarkResult> {
  await requireUser();
  try {
    const parsed = trailCreateSchema.parse({
      name: input.name,
      system: input.system,
      difficulty: input.difficulty || null,
      source: { rideId, startSeconds: input.startSeconds, endSeconds: input.endSeconds },
    });
    const geometry = await geometryFromRide(parsed.source);
    if (!input.asNew) {
      const similar = await similarTrails(geometry.line);
      if (similar.length) return { ok: false, similar: similar.map(({ id, name, system }) => ({ id, name, system })) };
    }
    const t = await markTrail(parsed, geometry);
    refresh(rideId);
    return { ok: true, trailId: t.id, passes: t.passes.length };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** Replace a trail's line with a stretch of this ride, and rematch every ride. */
export async function replaceTrailLineAction(
  rideId: string,
  trailId: string,
  range: { startSeconds: number; endSeconds: number }
): Promise<MarkResult> {
  await requireUser();
  try {
    const source = trailSourceInputSchema.parse({ rideId, ...range });
    const t = await updateTrail(trailId, { source });
    if (!t) return { ok: false, error: "That trail no longer exists" };
    refresh(rideId);
    return { ok: true, trailId: t.id, passes: t.passes.length };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** Name, system, difficulty, note. */
export async function saveTrailFieldsAction(id: string, patch: Record<string, unknown>): Promise<{ error?: string }> {
  await requireUser();
  try {
    const parsed = trailFieldsPatchSchema.parse(patch);
    const t = await updateTrail(id, parsed);
    if (!t) return { error: "That trail no longer exists" };
    refresh();
    return {};
  } catch (e) {
    return { error: message(e) };
  }
}

/** Soft delete. */
export async function deleteTrailAction(id: string): Promise<void> {
  await requireUser();
  await softDeleteTrail(id);
  refresh();
}
