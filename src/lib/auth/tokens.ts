import { createHash, timingSafeEqual } from "node:crypto";
import { unauthorized } from "@/lib/http/errors";
import { findLiveTokenByRaw, touchLastSeen, type DeviceTokenIdentity } from "./device-tokens";
import type { DeviceScope, ModuleScope } from "./scopes";

/**
 * Token auth at the `/api` boundary (CONVENTIONS §2). Two bearer tokens, no anonymous/session path:
 *  - `JMW_API_KEY`   — "primary": full access, including hard DELETE.
 *  - `JMW_AGENT_TOKEN` — "agent": Claude's write token; accepted for GET/POST/PATCH/soft-delete,
 *    **structurally rejected for hard DELETE** here in the auth layer (not by caller good behavior).
 */
export type TokenKind = "primary" | "agent";

/** Constant-time string compare (hash to fixed length first, so length never leaks via timing). */
function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

function extractBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

function identify(token: string): TokenKind | null {
  const primary = process.env.JMW_API_KEY;
  const agent = process.env.JMW_AGENT_TOKEN;
  if (primary && safeEqual(token, primary)) return "primary";
  if (agent && safeEqual(token, agent)) return "agent";
  return null;
}

type AuthOk = { ok: true; kind: TokenKind };
type AuthFail = { ok: false; response: Response };

/** `bearerAuth`: either token. For reads and non-destructive writes. */
export function requireBearer(request: Request): AuthOk | AuthFail {
  const token = extractBearer(request);
  if (!token) return { ok: false, response: unauthorized("Missing bearer token") };
  const kind = identify(token);
  if (!kind) return { ok: false, response: unauthorized("Invalid token") };
  return { ok: true, kind };
}

/** `primaryKey`: `JMW_API_KEY` only. Required for hard DELETE; the agent token is rejected (401). */
export function requirePrimary(request: Request): AuthOk | AuthFail {
  const auth = requireBearer(request);
  if (!auth.ok) return auth;
  if (auth.kind !== "primary") {
    return { ok: false, response: unauthorized("This operation requires the primary key") };
  }
  return auth;
}

/**
 * The scoped third token (documented kernel departure — docs/rides-model.md §2,
 * docs/vitals-model.md § "Kernel departure"): `JMW_PUBLISHER_TOKEN` is the Garmin daemon's
 * credential, accepted by EXACTLY THREE routes, each of which calls this instead of `requireBearer`:
 *
 *   - `POST /api/rides/upload`             — push a FIT file
 *   - `POST /api/vitals`                   — push one day of measurements
 *   - `POST /api/garage/rides/attribute`   — apply the bike rules to rides it just uploaded
 *                                            (docs/garage-model.md); it can't read or edit a tag
 *
 * All three are pushes of machine-collected facts from the box in Curtis's house. The token is
 * deliberately NOT added to `identify()`, so it can never pass `requireBearer`/`requirePrimary`:
 * no reads, no PATCH, no DELETE, anywhere, in any module. Least privilege — a leaked daemon box
 * can push facts and nothing else. Widening this list is a kernel change: it needs a model-doc
 * entry and a test, not just a call site.
 */
export type PublisherTokenKind = TokenKind | "publisher";
type PublisherAuthOk = { ok: true; kind: PublisherTokenKind };

export function requirePublisherToken(request: Request): PublisherAuthOk | AuthFail {
  const token = extractBearer(request);
  if (!token) return { ok: false, response: unauthorized("Missing bearer token") };
  const publisher = process.env.JMW_PUBLISHER_TOKEN;
  if (publisher && safeEqual(token, publisher)) return { ok: true, kind: "publisher" };
  return requireBearer(request);
}

/**
 * The scoped fourth token (documented kernel departure — docs/macro-model.md § "Kernel departure"):
 * `JMW_DISPLAY_TOKEN` is the ESP32 round display's credential, accepted by EXACTLY ONE route, which
 * calls this instead of `requireBearer`:
 *
 *   - `GET /api/macros/days/{date}` — the day rollup
 *
 * The publisher token inverted: read-only, macros-only. It lives in firmware — the most extractable
 * secret in the system — so it is deliberately NOT added to `identify()`, and can never pass
 * `requireBearer`/`requirePrimary`: no writes (macros included), no other macros read, no other
 * module. A recovered device can read one day's totals and nothing else. Widening this list is a
 * kernel change: it needs a model-doc entry and a test, not just a call site.
 */
export type DisplayTokenKind = TokenKind | "display";
type DisplayAuthOk = { ok: true; kind: DisplayTokenKind };

export function requireDisplayToken(request: Request): DisplayAuthOk | AuthFail {
  const token = extractBearer(request);
  if (!token) return { ok: false, response: unauthorized("Missing bearer token") };
  const display = process.env.JMW_DISPLAY_TOKEN;
  if (display && safeEqual(token, display)) return { ok: true, kind: "display" };
  return requireBearer(request);
}

/**
 * The DB-backed device tokens on module routes (documented kernel departure — CONVENTIONS §2,
 * `docs/ios-app.md` §3): the iOS app's credential. Each allowlisted route calls this instead of
 * `requireBearer`, naming the scope it needs (`weight:read`, `shopping:write`, …):
 *
 *  1. `JMW_API_KEY` / `JMW_AGENT_TOKEN` pass exactly as they do under `requireBearer` — switching a
 *     route to this changes nothing for the skills.
 *  2. Otherwise the token must resolve to a LIVE device token (not revoked, not deleted) that holds
 *     `scope`. A present-but-bad token is a 401; there is no fallback.
 *
 * Device tokens are deliberately NOT in `identify()`, so they can never pass `requireBearer` or
 * `requirePrimary`: a route accepts one only if its handler asks for a scope here, and hard DELETE
 * stays on `requirePrimary`. Widening the allowlist is a kernel change: it needs a model-doc entry
 * (`docs/ios-app.md` §3.4) and a test, not just a call site.
 */
export type ScopeTokenKind = TokenKind | "device";
type ScopeAuthOk = { ok: true; kind: ScopeTokenKind; tokenId?: string; scopes?: readonly DeviceScope[] };

export async function requireScope(request: Request, scope: ModuleScope): Promise<ScopeAuthOk | AuthFail> {
  const token = extractBearer(request);
  if (!token) return { ok: false, response: unauthorized("Missing bearer token") };
  const kind = identify(token);
  if (kind) return { ok: true, kind };
  const device = await findLiveTokenByRaw(token);
  if (!device) return { ok: false, response: unauthorized("Invalid token") };
  if (!device.scopes.includes(scope)) {
    return { ok: false, response: unauthorized(`Token lacks required scope: ${scope}`) };
  }
  touchLastSeen(device.id);
  return { ok: true, kind: "device", tokenId: device.id, scopes: device.scopes };
}

/**
 * Whether a caller that already passed `requireScope` also holds `scope`: for a route that serves
 * one module's read and adds another module's fields only to callers allowed to see them (the bike
 * fields of GET /api/rides/stats, `docs/ios-app.md` §11). The env tokens hold every scope, as in
 * `requireScope`; a device token holds what it was minted with.
 */
export function grantsScope(auth: ScopeAuthOk, scope: ModuleScope): boolean {
  return auth.kind !== "device" || (auth.scopes ?? []).includes(scope);
}

/**
 * A live device token and nothing else (`docs/ios-app.md` §3.3.7): for the one route where a device
 * acts on its own credential — minting its weigh-in token. The env tokens are REJECTED here: they
 * aren't devices, so there is no parent for a child token to hang from, and nothing a skill needs.
 * Returns the device's identity so the caller can apply the minting rules to it.
 */
type DeviceAuthOk = { ok: true; device: DeviceTokenIdentity };

export async function requireDevice(request: Request): Promise<DeviceAuthOk | AuthFail> {
  const token = extractBearer(request);
  if (!token) return { ok: false, response: unauthorized("Missing bearer token") };
  if (identify(token)) return { ok: false, response: unauthorized("This operation requires a device token") };
  const device = await findLiveTokenByRaw(token);
  if (!device) return { ok: false, response: unauthorized("Invalid token") };
  touchLastSeen(device.id);
  return { ok: true, device };
}
