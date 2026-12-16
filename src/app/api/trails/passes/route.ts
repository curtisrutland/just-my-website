import type { NextRequest } from "next/server";
import { requireScope } from "@/lib/auth/tokens";
import { validationError } from "@/lib/http/errors";
import { ok } from "@/lib/http/responses";
import { passesForRide } from "@/lib/trails/repo";
import { trailPassesQuerySchema } from "@/lib/trails/schema";

/** GET ?rideId= — the trails one ride covered, in the order it rode them. `trails:read`. */
export async function GET(request: NextRequest) {
  const auth = await requireScope(request, "trails:read");
  if (!auth.ok) return auth.response;
  const q = trailPassesQuerySchema.safeParse({ rideId: request.nextUrl.searchParams.get("rideId") ?? undefined });
  if (!q.success) return validationError(q.error);
  return ok({ items: await passesForRide(q.data.rideId) });
}
