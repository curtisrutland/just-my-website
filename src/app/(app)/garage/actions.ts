"use server";

import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import * as z from "zod";
import { todayISO } from "@/lib/date";
import { createBike, GarageError, patchBike } from "@/lib/garage/repo";
import { bikeCreateSchema, bikePatchSchema } from "@/lib/garage/schema";
import { applyBikeRules, tagRide } from "@/lib/surfaces/garage-tagging";

/**
 * Garage web write paths (CONVENTIONS §1): `schema.parse → repo`, the same as the token API. The
 * page is a surface, so it may read rides and hand their facts to the garage; neither module reads
 * the other. The UI never calls the API.
 */

async function requireUser() {
  const { userId } = await auth();
  if (!userId) throw new Error("unauthorized");
}

function refresh() {
  revalidatePath("/garage");
  revalidatePath("/rides", "layout");
}

/** A refusal the form shows inline (a name or profile clash, a bad year); anything else throws. */
function message(e: unknown): string {
  if (e instanceof GarageError) return e.message;
  if (e instanceof z.ZodError) return e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
  throw e;
}

export type BikeForm = { name: string; brand: string; model: string; modelYear: string; note: string; profiles: string; kind: string };

const profileList = (raw: string) => raw.split(/[,\s]+/).map((p) => p.trim()).filter(Boolean);

/** Add (no id) or edit a bike, then apply the rules to every ride so a new profile reaches the old ones. */
export async function saveBikeAction(id: string | null, form: BikeForm): Promise<{ error?: string }> {
  await requireUser();
  try {
    const fields = {
      name: form.name.trim() || undefined,
      brand: form.brand,
      model: form.model,
      modelYear: Number(form.modelYear),
      note: form.note.trim() || null,
      profiles: profileList(form.profiles),
      kind: form.kind || null,
    };
    if (id) await patchBike(id, bikePatchSchema.parse(fields));
    else await createBike(bikeCreateSchema.parse(fields));
    await applyBikeRules();
  } catch (e) {
    return { error: message(e) };
  }
  refresh();
  return {};
}

/** Retire a bike today (its rules go, its rides stay), or bring it back. */
export async function setRetiredAction(id: string, retired: boolean): Promise<{ error?: string }> {
  await requireUser();
  try {
    await patchBike(id, bikePatchSchema.parse({ retiredOn: retired ? todayISO() : null }));
  } catch (e) {
    return { error: message(e) };
  }
  refresh();
  return {};
}

/** Put a ride on a bike by hand, move it, or (empty bikeId) untag it. */
export async function tagRideAction(activityId: string, bikeId: string): Promise<{ error?: string }> {
  await requireUser();
  try {
    if ((await tagRide(activityId, bikeId || null)) === "no-ride") return { error: "Ride not found" };
  } catch (e) {
    return { error: message(e) };
  }
  refresh();
  return {};
}

/** "Apply rules": run every ride through the profile rules. Hand tags are never touched. */
export async function applyRulesAction(): Promise<{ tagged: number }> {
  await requireUser();
  const result = await applyBikeRules();
  refresh();
  return { tagged: result.tagged.length };
}
