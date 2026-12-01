ALTER TABLE "traffic_state" ADD COLUMN "scenario" text;--> statement-breakpoint
ALTER TABLE "traffic_state" ADD COLUMN "scenario_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "saved_routes_user_idx" ON "saved_routes" USING btree ("user_id");