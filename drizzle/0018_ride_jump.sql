CREATE TABLE "ride_jump" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ride_id" uuid NOT NULL,
	"offset_seconds" real NOT NULL,
	"lat" double precision,
	"lon" double precision,
	"distance_meters" real,
	"hang_time_seconds" real,
	"score" real,
	"speed_mps" real
);
--> statement-breakpoint
ALTER TABLE "ride_jump" ADD CONSTRAINT "ride_jump_ride_id_ride_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."ride"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ride_jump_ride_id_idx" ON "ride_jump" USING btree ("ride_id","offset_seconds");