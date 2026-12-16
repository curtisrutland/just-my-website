import type { NextRequest } from "next/server";
import { requirePrimary, requireScope } from "@/lib/auth/tokens";
import { parseJson, validationError } from "@/lib/http/errors";
import { created, ok } from "@/lib/http/responses";
import { markTrail } from "@/lib/surfaces/trail-matching";
import { trailWrite } from "@/lib/trails/http";
import { listTrails } from "@/lib/trails/repo";
import { trailCreateSchema, trailListQuerySchema } from "@/lib/trails/schema";

/** GET — every live trail with its history; `?system=` narrows to one system. `trails:read`. */
export async function GET(request: NextRequest) {
  const auth = await requireScope(request, "trails:read");
  if (!auth.ok) return auth.response;
  const q = trailListQuerySchema.safeParse({ system: request.nextUrl.searchParams.get("system") ?? undefined });
  if (!q.success) return validationError(q.error);
  return ok({ items: await listTrails(q.data) });
}

/**
 * POST — mark a trail as a stretch of one ride, then find it on every ride (docs/trails-model.md).
 * Marking is the web's job, so only the full-access key may do it here; the agent token is refused.
 */
export async function POST(request: NextRequest) {
  const auth = requirePrimary(request);
  if (!auth.ok) return auth.response;
  const parsed = await parseJson(request, trailCreateSchema);
  if (!parsed.ok) return parsed.response;
  return trailWrite(async () => {
    const t = await markTrail(parsed.data);
    return created(t, `/api/trails/${t.id}`);
  });
}
