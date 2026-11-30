CREATE TABLE "traffic_state" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"provider" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "traffic_state_single_row" CHECK ("traffic_state"."id" = 1)
);
