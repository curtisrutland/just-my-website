ALTER TABLE "garage_ride" ADD COLUMN "exclude_from_stats" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ride" ADD COLUMN "exclude_from_stats" boolean DEFAULT false NOT NULL;