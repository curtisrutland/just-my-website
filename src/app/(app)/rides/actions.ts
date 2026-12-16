"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import * as z from "zod";
import { rideTitle } from "@/components/rides/format";
import { attribute } from "@/lib/garage/repo";
import type { Cut } from "@/lib/rides/cuts";
import { FitDecodeError } from "@/lib/rides/fit";
import { CutError, ingestFitFile, updateRide } from "@/lib/rides/ingest";
import { softDeleteRide } from "@/lib/rides/repo";
import { ridePatchSchema } from "@/lib/rides/schema";
import { refreshRideTag, rideFacts } from "@/lib/surfaces/garage-tagging";
import { forgetRideQuietly, matchRideQuietly } from "@/lib/surfaces/trail-matching";

/**
 * Rides web write paths (CONVENTIONS §1): the UI writes through the SAME pipeline as the token
 * API — uploads via the shared `ingestFitFile` (decode → `fitRideSchema.parse` → repo), the
 * human layer via `ridePatchSchema.parse → repo`. The UI never calls the API.
 */

async function requireUser() {
  const { userId } = await auth();
  if (!userId) throw new Error("unauthorized");
}

const MAX_BYTES = 15 * 1024 * 1024;

export type UploadOutcome = {
  file: string;
  status: "ingested" | "deduped" | "failed";
  /** One honest line: the ride it became, the ride it already was, or why it failed. */
  detail: string;
};

/** Ingest ONE FIT file (the client calls this once per dropped file, so each row resolves
 *  independently). Failures return an outcome — they never throw across the wire. */
export async function uploadFitAction(formData: FormData): Promise<UploadOutcome> {
  await requireUser();
  const file = formData.get("file");
  if (!(file instanceof File)) return { file: "?", status: "failed", detail: "no file in request" };
  if (file.size === 0) return { file: file.name, status: "failed", detail: "empty file" };
  if (file.size > MAX_BYTES) return { file: file.name, status: "failed", detail: "over the 15 MB limit" };
  try {
    const { ride, deduped } = await ingestFitFile(Buffer.from(await file.arrayBuffer()));
    // Put it on a bike if a garage profile rule names its profile. Best-effort: the upload stands
    // either way, and the /garage sweep catches anything missed (docs/garage-model.md).
    try {
      await attribute([rideFacts(ride)]);
    } catch (e) {
      console.error("garage attribute after upload failed", e);
    }
    // Find the trails it rode (docs/trails-model.md); best-effort the same way.
    if (!deduped) await matchRideQuietly(ride.id);
    revalidatePath("/rides");
    revalidatePath("/garage");
    revalidatePath("/trails");
    return deduped
      ? { file: file.name, status: "deduped", detail: `already have this one · ${rideTitle(ride)}` }
      : { file: file.name, status: "ingested", detail: `new ride · ${rideTitle(ride)}` };
  } catch (e) {
    if (e instanceof FitDecodeError) return { file: file.name, status: "failed", detail: e.message };
    if (e instanceof z.ZodError) return { file: file.name, status: "failed", detail: "decoded shape failed validation" };
    throw e;
  }
}

/** Save (or clear, via empty string) the ride's name — the human layer. */
export async function saveNameAction(id: string, name: string) {
  await requireUser();
  const patch = ridePatchSchema.parse({ name: name.trim() ? name.trim() : null });
  await updateRide(id, patch);
  revalidatePath(`/rides/${id}`);
  revalidatePath("/rides");
}

/** Save (or clear) the ride's note — the only other writable field. */
export async function saveNoteAction(id: string, note: string) {
  await requireUser();
  const patch = ridePatchSchema.parse({ note: note.trim() ? note : null });
  await updateRide(id, patch);
  revalidatePath(`/rides/${id}`);
  revalidatePath("/rides");
}

/**
 * Leave the ride out of every total, or count it again (#139). The log still lists it. The garage
 * keeps its own copy of the flag (CONVENTIONS §9), so hand the ride over again to refresh it;
 * best-effort, like the upload: the /garage sweep refreshes every tag's copy too.
 */
export async function setExcludeFromStatsAction(id: string, excludeFromStats: boolean) {
  await requireUser();
  const ride = await updateRide(id, ridePatchSchema.parse({ excludeFromStats }));
  if (ride) await refreshRideTag(ride);
  if (ride) await matchRideQuietly(id);
  revalidatePath("/trails");
  revalidatePath(`/rides/${id}`);
  revalidatePath("/rides");
  revalidatePath("/rides/stats");
  revalidatePath("/garage");
}

/**
 * Replace the ride's cuts (docs/archive/ride-cuts-spec.md): `[]` = reviewed, nothing to cut ("Not a
 * drive"); null = back to unreviewed. The ride's distance and time change, so the garage's copy
 * is refreshed the same best-effort way as the exclude flag. A refused cut comes back as `error`.
 */
export async function setCutsAction(id: string, cuts: Cut[] | null): Promise<{ error?: string }> {
  await requireUser();
  const parsed = ridePatchSchema.safeParse({ cuts });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "invalid cuts" };
  let ride;
  try {
    ride = await updateRide(id, parsed.data);
  } catch (e) {
    if (e instanceof CutError) return { error: e.message };
    throw e;
  }
  if (ride) await refreshRideTag(ride);
  if (ride) await matchRideQuietly(id);
  revalidatePath(`/rides/${id}`);
  revalidatePath("/rides");
  revalidatePath("/rides/stats");
  revalidatePath("/garage");
  revalidatePath("/trails");
  return {};
}

/** Soft-delete (a bad upload). The raw file stays in Blob; re-uploading it restores the ride
 *  as a fresh row. */
export async function deleteRideAction(id: string) {
  await requireUser();
  if (await softDeleteRide(id)) await forgetRideQuietly(id);
  revalidatePath("/rides");
  revalidatePath("/trails");
}
