CREATE TYPE "public"."algorithm" AS ENUM('bfs', 'dfs', 'ucs', 'greedy', 'astar');--> statement-breakpoint
CREATE TYPE "public"."congestion_level" AS ENUM('free', 'light', 'moderate', 'heavy', 'standstill');--> statement-breakpoint
CREATE TYPE "public"."incident_type" AS ENUM('closure', 'accident', 'roadwork');--> statement-breakpoint
CREATE TYPE "public"."query_algorithm" AS ENUM('bfs', 'dfs', 'ucs', 'greedy', 'astar', 'compare');--> statement-breakpoint
CREATE TYPE "public"."road_type" AS ENUM('motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street', 'road');--> statement-breakpoint
CREATE TYPE "public"."route_mode" AS ENUM('fastest', 'shortest');--> statement-breakpoint
CREATE TYPE "public"."stop_reason" AS ENUM('goal', 'unreachable', 'expansion-cap');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('user', 'admin');--> statement-breakpoint
CREATE TABLE "algorithm_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"query_id" integer NOT NULL,
	"algorithm" "algorithm" NOT NULL,
	"found" boolean NOT NULL,
	"stop_reason" "stop_reason" NOT NULL,
	"path_cost" double precision,
	"distance_m" double precision,
	"nodes_expanded" integer NOT NULL,
	"max_frontier" integer NOT NULL,
	"runtime_ms" double precision NOT NULL,
	"path" jsonb NOT NULL,
	"path_edge_ids" jsonb NOT NULL,
	"explored_order" jsonb NOT NULL,
	CONSTRAINT "algorithm_runs_query_algorithm_unique" UNIQUE("query_id","algorithm")
);
--> statement-breakpoint
CREATE TABLE "edge_traffic" (
	"edge_id" integer PRIMARY KEY NOT NULL,
	"level" "congestion_level" NOT NULL,
	"multiplier" double precision NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edge_traffic_multiplier_min" CHECK ("edge_traffic"."multiplier" >= 1)
);
--> statement-breakpoint
CREATE TABLE "edges" (
	"id" serial PRIMARY KEY NOT NULL,
	"from_node" integer NOT NULL,
	"to_node" integer NOT NULL,
	"length_m" double precision NOT NULL,
	"road_type" "road_type" NOT NULL,
	"speed_limit_kmh" smallint NOT NULL,
	"name" text,
	"one_way" boolean NOT NULL,
	"geometry" jsonb NOT NULL,
	CONSTRAINT "edges_length_positive" CHECK ("edges"."length_m" > 0),
	CONSTRAINT "edges_speed_positive" CHECK ("edges"."speed_limit_kmh" > 0)
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" serial PRIMARY KEY NOT NULL,
	"edge_id" integer NOT NULL,
	"type" "incident_type" NOT NULL,
	"both_directions" boolean DEFAULT true NOT NULL,
	"reported_by" integer,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "incidents_time_order" CHECK ("incidents"."ends_at" > "incidents"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "nodes" (
	"id" serial PRIMARY KEY NOT NULL,
	"osm_id" bigint NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	CONSTRAINT "nodes_osm_id_unique" UNIQUE("osm_id")
);
--> statement-breakpoint
CREATE TABLE "route_queries" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"start_node" integer NOT NULL,
	"end_node" integer NOT NULL,
	"algorithm" "query_algorithm" NOT NULL,
	"mode" "route_mode" NOT NULL,
	"departure_time" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_routes" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" text NOT NULL,
	"start_lat" double precision NOT NULL,
	"start_lng" double precision NOT NULL,
	"end_lat" double precision NOT NULL,
	"end_lng" double precision NOT NULL,
	"preferred_algorithm" "algorithm" NOT NULL,
	"mode" "route_mode" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "traffic_profiles" (
	"id" serial PRIMARY KEY NOT NULL,
	"road_type" "road_type" NOT NULL,
	"hour_of_day" smallint NOT NULL,
	"multiplier" double precision NOT NULL,
	CONSTRAINT "traffic_profiles_road_type_hour_unique" UNIQUE("road_type","hour_of_day"),
	CONSTRAINT "traffic_profiles_hour_range" CHECK ("traffic_profiles"."hour_of_day" between 0 and 23),
	CONSTRAINT "traffic_profiles_multiplier_min" CHECK ("traffic_profiles"."multiplier" >= 1)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "algorithm_runs" ADD CONSTRAINT "algorithm_runs_query_id_route_queries_id_fk" FOREIGN KEY ("query_id") REFERENCES "public"."route_queries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edge_traffic" ADD CONSTRAINT "edge_traffic_edge_id_edges_id_fk" FOREIGN KEY ("edge_id") REFERENCES "public"."edges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edges" ADD CONSTRAINT "edges_from_node_nodes_id_fk" FOREIGN KEY ("from_node") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edges" ADD CONSTRAINT "edges_to_node_nodes_id_fk" FOREIGN KEY ("to_node") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_edge_id_edges_id_fk" FOREIGN KEY ("edge_id") REFERENCES "public"."edges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_queries" ADD CONSTRAINT "route_queries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_queries" ADD CONSTRAINT "route_queries_start_node_nodes_id_fk" FOREIGN KEY ("start_node") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_queries" ADD CONSTRAINT "route_queries_end_node_nodes_id_fk" FOREIGN KEY ("end_node") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_routes" ADD CONSTRAINT "saved_routes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "edges_from_node_idx" ON "edges" USING btree ("from_node");--> statement-breakpoint
CREATE INDEX "edges_to_node_idx" ON "edges" USING btree ("to_node");--> statement-breakpoint
CREATE INDEX "incidents_active_edge_idx" ON "incidents" USING btree ("active","edge_id");--> statement-breakpoint
CREATE INDEX "nodes_lat_lng_idx" ON "nodes" USING btree ("lat","lng");--> statement-breakpoint
CREATE INDEX "route_queries_user_created_idx" ON "route_queries" USING btree ("user_id","created_at");