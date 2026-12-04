import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { paginated } from "@/lib/http/pagination";
import type { McpScope } from "./oauth";

/**
 * What every MCP tool is built from (`docs/mcp.md` §4): the result shape, the refusals, the shared
 * argument types, and the two registration functions, `reader` and `writer`, which hold the scope
 * check so no tool can be added without one. The read tools are in `tools.ts`, the write tools in
 * `writes.ts`.
 */

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export const refusal = (text: string): ToolResult => ({ isError: true, content: [{ type: "text", text }] });

/** Thrown by a tool's reader to refuse a request it can't serve, with a message for the caller. */
export class Refused extends Error {}

/** Returned by a tool's reader when the thing asked for doesn't exist. */
export const NOT_FOUND = Symbol("not found");

/** claude.ai cuts a tool result off at about 150,000 characters; refuse clearly a little before that. */
export const MAX_RESULT_CHARS = 140_000;

export function toResult(data: unknown): ToolResult {
  if (data === NOT_FOUND) return refusal("Not found: nothing matches that id or date.");
  const text = JSON.stringify(data);
  if (text.length > MAX_RESULT_CHARS) {
    return refusal(`The result is too large to return (${text.length} characters). Ask for less: a smaller limit, a shorter range, or no stream.`);
  }
  return { content: [{ type: "text", text }] };
}

export type ToolSpec<Shape extends z.ZodRawShape> = {
  name: string;
  scope: McpScope;
  title: string;
  description: string;
  input: Shape;
  /** True when the tool reaches a service outside this platform. */
  openWorld?: boolean;
  /** `grant.scopes` lets a read include another module's data only when the grant may see it. */
  read: (args: z.infer<z.ZodObject<Shape>>, grant: { scopes: string[] }) => Promise<unknown>;
};

/**
 * Register one read tool. The scope check lives here so no tool can forget it: `/mcp` has already
 * refused a request without a live grant; this decides whether THIS grant may run THIS tool.
 */
export function reader<Shape extends z.ZodRawShape>(server: McpServer, spec: ToolSpec<Shape>): void {
  const run = async (args: z.infer<z.ZodObject<Shape>>, ctx: ServerContext): Promise<ToolResult> => {
    const scopes = ctx.http?.authInfo?.scopes ?? [];
    if (!scopes.includes(spec.scope)) {
      return refusal(
        `This connection was not granted the ${spec.scope} scope. Reconnect the connector in Claude and approve it again to add it.`
      );
    }
    try {
      return toResult(await spec.read(args, { scopes }));
    } catch (error) {
      if (error instanceof Refused) return refusal(error.message);
      throw error;
    }
  };
  server.registerTool(
    spec.name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema: z.object(spec.input),
      annotations: { readOnlyHint: true, openWorldHint: spec.openWorld ?? false },
    },
    // The SDK types the callback from the schema it is handed; through this generic wrapper that
    // inference can't see the shape, so the (identical) type is asserted once here.
    run as never
  );
}

/**
 * Why a write was refused, in words, for a refusal the route answers with a 400, 404 or 409. A tool's
 * `write` throws these (or `Refused`); anything else is a real failure and is rethrown.
 */
export type WriteRefusal = (error: unknown) => string | null;

export type WriteSpec<Shape extends z.ZodRawShape> = {
  name: string;
  /** A module's write scope. A read scope never lets a write tool run. */
  scope: `${string}:write`;
  /** For `remove`: the scope depends on the arguments (which kind of thing is removed). */
  scopeFor?: (args: z.infer<z.ZodObject<Shape>>) => `${string}:write`;
  title: string;
  description: string;
  input: Shape;
  destructive?: boolean;
  idempotent?: boolean;
  openWorld?: boolean;
  /** Repo errors this tool turns into a refusal with their message. */
  refusals?: WriteRefusal[];
  write: (args: z.infer<z.ZodObject<Shape>>) => Promise<unknown>;
};

/** A schema.parse failure, as one line per problem: the same detail the route's 400 carries. */
export const zodRefusal: WriteRefusal = (error) =>
  error instanceof z.ZodError ? "Not saved: " + error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") : null;

/**
 * Register one write tool (`docs/mcp-writes-spec.md` §3). The scope check lives here, as `reader`'s
 * does. The published input is strict, so a misspelled field is refused, never silently dropped
 * (the skill-client rule). The tool's `write` must run the module's own `schema.parse` and then the
 * same `repo` function the API route calls: this wrapper only checks, runs and reports.
 */
export function writer<Shape extends z.ZodRawShape>(server: McpServer, spec: WriteSpec<Shape>): void {
  const refusals = [zodRefusal, ...(spec.refusals ?? [])];
  const run = async (args: z.infer<z.ZodObject<Shape>>, ctx: ServerContext): Promise<ToolResult> => {
    const scope = spec.scopeFor ? spec.scopeFor(args) : spec.scope;
    if (!(ctx.http?.authInfo?.scopes ?? []).includes(scope)) {
      return refusal(`This connection was not granted the ${scope} scope. Reconnect the connector in Claude and approve it again to add it.`);
    }
    try {
      return toResult(await spec.write(args));
    } catch (error) {
      if (error instanceof Refused) return refusal(error.message);
      for (const refuse of refusals) {
        const message = refuse(error);
        if (message) return refusal(message);
      }
      throw error;
    }
  };
  server.registerTool(
    spec.name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema: z.object(spec.input).strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: spec.destructive ?? false,
        idempotentHint: spec.idempotent ?? false,
        openWorldHint: spec.openWorld ?? false,
      },
    },
    run as never
  );
}

/**
 * Dates and ids are validated here by refinement, not by `z.iso.date()` / `z.uuid()`: those put a
 * 200-character regular expression into the tool's published schema for every field, and the whole
 * tool list is sent with every conversation. A `format` hint tells the reader the same thing.
 */
export const date = z
  .string()
  .refine((value) => z.iso.date().safeParse(value).success, { error: "must be a YYYY-MM-DD calendar date" })
  .meta({ format: "date" });
export const id = z
  .string()
  .refine((value) => z.uuid().safeParse(value).success, { error: "must be an id (a UUID) from another tool's result" })
  .meta({ format: "uuid" });
/** An ISO date or datetime, as the lifting routes take it. */
export const instant = z.string().refine((value) => !Number.isNaN(Date.parse(value)), { error: "must be an ISO date or datetime" });
export const page = {
  limit: z.number().int().min(1).max(100).optional().describe("Items per page. Default 20."),
  offset: z.number().int().min(0).max(1_000_000).optional().describe("Items to skip. Default 0."),
};
export const paging = (args: { limit?: number; offset?: number }) => ({ limit: args.limit ?? 20, offset: args.offset ?? 0 });
export const PAGE = "The answer is a page: `items`, plus `count` (all matches), `limit` and `offset`.";

/** A list read wrapped in the API's pagination envelope (CONVENTIONS §4). */
export async function paged<T>(args: { limit?: number; offset?: number }, list: (p: { limit: number; offset: number }) => Promise<{ items: T[]; count: number }>) {
  const p = paging(args);
  const { items, count } = await list(p);
  return paginated(items, count, p.limit, p.offset);
}

