CREATE TABLE "places" (
	"id" serial PRIMARY KEY NOT NULL,
	"osm_ref" text NOT NULL,
	"name" text NOT NULL,
	"alt_names" text[] NOT NULL,
	"kind" text NOT NULL,
	"detail" text NOT NULL,
	"importance" smallint NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	CONSTRAINT "places_osm_ref_unique" UNIQUE("osm_ref")
);
