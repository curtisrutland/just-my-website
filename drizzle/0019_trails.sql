CREATE TABLE "trail" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"name" text NOT NULL,
	"system" text,
	"difficulty" text,
	"note" text,
	"line" jsonb NOT NULL,
	"length_meters" real NOT NULL,
	"bounds" jsonb NOT NULL,
	"source" jsonb NOT NULL,
	"line_version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trail_pass" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trail_id" uuid NOT NULL,
	"ride_id" uuid NOT NULL,
	"line_version" integer NOT NULL,
	"direction" text NOT NULL,
	"start_seconds" real NOT NULL,
	"end_seconds" real NOT NULL,
	"moving_seconds" real NOT NULL,
	"elapsed_seconds" real NOT NULL,
	"distance_meters" real NOT NULL,
	"jumps" integer NOT NULL,
	"doubtful_jumps" integer NOT NULL,
	"ride_local_date" date NOT NULL,
	"ride_started_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trail_pass" ADD CONSTRAINT "trail_pass_trail_id_trail_id_fk" FOREIGN KEY ("trail_id") REFERENCES "public"."trail"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trail_name_key" ON "trail" USING btree (lower("name"),lower(coalesce("system", ''))) WHERE "trail"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "trail_pass_trail_idx" ON "trail_pass" USING btree ("trail_id","ride_started_at");--> statement-breakpoint
CREATE INDEX "trail_pass_ride_idx" ON "trail_pass" USING btree ("ride_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trail_pass_key" ON "trail_pass" USING btree ("trail_id","ride_id","start_seconds");