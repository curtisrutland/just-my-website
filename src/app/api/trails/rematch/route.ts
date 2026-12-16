import type { NextRequest } from "next/server";
import { requireBearer } from "@/lib/auth/tokens";
import { ok } from "@/lib/http/responses";
import { rematchAll } from "@/lib/surfaces/trail-matching";

/**
 * POST — the sweep: rematch every trail against every ride and drop passes of deleted rides. It
 * repairs anything a best-effort rematch missed, and backfills. Normal tokens (key or agent).
 */
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const auth = requireBearer(request);
  if (!auth.ok) return auth.response;
  return ok(await rematchAll());
}
