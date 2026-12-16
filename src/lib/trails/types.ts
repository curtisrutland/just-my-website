import type * as z from "zod";
import type {
  boundsSchema,
  rematchResultSchema,
  ridePassSchema,
  trailDetailSchema,
  trailHistorySchema,
  trailLineSchema,
  trailPassViewSchema,
  trailSourceSchema,
  trailViewSchema,
} from "./schema";

/** Trails domain + response-contract types, inferred from the view schemas in `schema.ts`. */

export type TrailView = z.infer<typeof trailViewSchema>;
export type TrailDetail = z.infer<typeof trailDetailSchema>;
export type TrailHistory = z.infer<typeof trailHistorySchema>;
export type TrailPassView = z.infer<typeof trailPassViewSchema>;
export type RidePassView = z.infer<typeof ridePassSchema>;
export type RematchResult = z.infer<typeof rematchResultSchema>;
export type TrailLine = z.infer<typeof trailLineSchema>;
export type TrailBounds = z.infer<typeof boundsSchema>;
export type TrailSource = z.infer<typeof trailSourceSchema>;
