# PLAN.md: Smart Traffic Route Finder

A production-ready web app that finds the best route between two points on a real city road network (Karachi) using classic AI search algorithms, with live-simulated traffic and road closures affecting edge costs. Built for AI Theory + AI Lab, engineered like a real product.

---

## 1. Goals

1. Let a user pick a start and destination on a map and get a route.
2. Let the user choose an AI search algorithm (BFS, DFS, UCS/Dijkstra, Greedy Best-First, A*) or compare all.
3. Show search statistics (nodes expanded, frontier size, path cost, runtime) and animate the search.
4. Model traffic: time-of-day profiles, random congestion, and user/admin-reported road closures that change routing.
5. Persist users, saved routes, history, traffic state and algorithm runs in a database.
6. Ship it: tested, validated, rate-limited, containerized, documented, deployed.

### Non-goals
- No turn-by-turn voice navigation.
- No real live traffic feed (traffic is simulated; a provider interface is left open for later).
- No mobile native app.

---

## 1A. Problem Formulation (AI Theory)

The route-finding task is formally defined as a search problem. This table is shown in the app (a "Problem Formulation" panel beside the map) and reproduced in `docs/REPORT.md`.

| Element | Smart Traffic Route Finder |
|---|---|
| **Initial state** | The intersection node where the user starts |
| **State space** | All road intersections (nodes) in the imported Karachi road graph, including dead ends and points where road attributes change |
| **Actions** | Drive along an outgoing road segment (edge) from the current node |
| **Transition model** | Applying an action moves the agent to that edge's destination node |
| **Goal test** | Current node equals the destination node, checked when the node is expanded (same for all algorithms) |
| **Path cost** | Sum of edge costs: travel time in "fastest" mode (free-flow time x congestion multiplier x incident slowdown, if any), length in "shortest" mode. Closed edges are excluded |
| **Heuristic h(n)** | Haversine distance to goal / max network speed (time mode) or Haversine distance (distance mode). Admissible and consistent, so A* with a closed set stays optimal |
| **Solution** | A sequence of edges (a path) from start to goal; optimal if its cost is minimal |

**Conditions for a consistent heuristic** (each must be tested):
- Every edge's `length_m` is at least the Haversine distance between its end nodes (same formula and Earth radius, no rounding down).
- No edge speed exceeds the max network speed used in h(n).
- No traffic or incident multiplier, including jitter, is below 1.0.

**Task environment (PEAS)**
- **Performance measure:** route cost (time or distance), search efficiency (nodes expanded, runtime), optimality.
- **Environment:** dynamic road network with time-varying congestion and closures; fully observable at query time, deterministic per query, discrete, known map.
- **Actuators:** the route output (polyline, ETA, directions).
- **Sensors:** traffic simulator and incident reports.

**Properties to discuss in the report:** single-agent, fully observable (per query), deterministic, sequential, semi-dynamic (traffic changes between queries, not during one search), discrete.

---

## 2. Tech decisions

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | One language, shared types between web, api and algorithm core |
| Database | **PostgreSQL** | Road network is relational (nodes to edges), needs joins, constraints, transactions, and time-series-like traffic data. Neon for hosting, Docker for local |
| ORM | Drizzle ORM + drizzle-kit migrations | Type-safe, lightweight, matches your existing stack |
| API | Express + Zod validation | Simple, explicit |
| Frontend | Next.js (App Router) + Tailwind + shadcn/ui | |
| Map | Leaflet + react-leaflet, OpenStreetMap tiles | Free, no API key |
| Road data | OpenStreetMap via Overpass API, imported by script | Real roads, no paid map API |
| Auth | Email/password, JWT in httpOnly cookie, roles: `user`, `admin` | |
| Tests | Vitest (unit), Supertest (API), Playwright (a few e2e) | |
| Runtime tracing / logs | pino (structured logs + request IDs), OpenTelemetry (Phase 5), plus the app's own search trace (`exploredOrder`) | Trace requests through API and DB, and replay each search |
| Dev-time code navigation (optional) | Graphify (Python CLI skill for AI coding assistants, run as `/graphify .`) | Builds a knowledge graph of the codebase so Claude Code navigates it with fewer tokens. Development aid only, not part of the product or deployment |
| Infra | Docker Compose (local), GitHub Actions CI, deploy web on Vercel, api on Render/Railway/Fly, DB on Neon | |

Why not MongoDB: the data is a graph with strict relationships (edge to two nodes) and we want constraints and indexed joins. Postgres handles that natively, and JSONB covers any flexible fields.

---

## 3. Repository layout (monorepo, npm/pnpm workspaces)

```
traffic-route-finder/
├─ apps/
│  ├─ web/                 # Next.js frontend
│  └─ api/                 # Express backend
├─ packages/
│  ├─ routing-core/        # Pure TS: graph, algorithms, heuristics, instrumentation (no I/O)
│  └─ shared/              # Zod schemas + shared types
├─ scripts/
│  ├─ import-osm.ts        # Overpass to Postgres
│  └─ seed.ts
├─ docker-compose.yml
├─ PLAN.md
├─ CLAUDE.md
└─ README.md
```

`routing-core` must stay framework-free and fully unit-tested. It is the heart of the AI-lab grade.

---

## 4. Domain model

### Graph
- **Node** = intersection (OSM node). Dead ends and points where road attributes change are also nodes. OSM points that only trace a road's shape are merged into edge geometry at import. Fields: id, osm_id, lat, lng.
- **Edge** = directed road segment. Fields: id, from_node, to_node, length_m, road_type (motorway, primary, secondary, residential...), speed_limit_kmh, name, one_way, geometry (polyline for drawing).
- Two-way roads are stored as two directed edges.

### Cost function
```
free_flow_time = length_m / (speed_limit_kmh / 3.6)
travel_time    = free_flow_time * congestion_multiplier(edge, time) * incident_multiplier(edge, time)
cost           = travel_time            (or length_m if the algorithm mode is "shortest distance")
blocked edge   = cost = Infinity (excluded from the graph)
```

### Heuristic (for A* and Greedy)
Haversine distance to goal divided by the max speed on the network. This is admissible for time-based cost.

### Traffic model
- `congestion_level`: free (1.0x), light (1.3x), moderate (1.8x), heavy (2.6x), standstill (4.0x).
- Time-of-day profile per road type (morning rush, evening rush, night).
- Random jitter plus "hotspot" edges that congest more often.
- No multiplier, including jitter, may be below 1.0.
- Incidents apply only between their start and end times. A closure blocks the road and overrides everything. Accidents and roadworks only slow it (`incident_multiplier` >= 1.0, otherwise 1.0; values set in Phase 3).
- The reporter chooses whether an incident affects one direction or both (default: both).
- Any signed-in user's incident takes effect immediately. The owner or an admin can remove it, it expires automatically, and reporting is rate limited (Phase 5).
- Departure times are Karachi time (`Asia/Karachi`). Traffic is fixed for the duration of one search.
- For departures within 15 minutes of now, stored `edge_traffic` replaces the profile estimate (it is not multiplied on top). Other times use the time-of-day profile plus repeatable (seeded) hotspot and jitter values.
- Estimated slowdown = `1 + (profile - 1) * hotspot * jitter + occasional surge`, then rounded to the nearest congestion level, so travel time always uses one of the five level multipliers.
- Incident slowdowns: accident 2.0, roadwork 1.5. Several on one road do not stack (the largest applies).
- Simulated traffic comes from a `TrafficProvider` interface, so a real feed can replace it.

---

## 5. Database schema (Postgres)

| Table | Key columns |
|---|---|
| `users` | id, email (unique), password_hash, role, created_at |
| `nodes` | id, osm_id (unique), lat, lng |
| `edges` | id, from_node (FK), to_node (FK), length_m, road_type, speed_limit_kmh, name, one_way, geometry (jsonb or text polyline) |
| `traffic_profiles` | id, road_type, hour_of_day, multiplier |
| `edge_traffic` | edge_id (PK/FK), level, multiplier, updated_at |
| `traffic_state` | single row: id (= 1), provider, updated_at (when live traffic was last computed), scenario and scenario_until (an admin-forced scenario) |
| `incidents` | id, edge_id (FK), type (closure/accident/roadwork), both_directions (default true), reported_by (FK), starts_at, ends_at, active |
| `route_queries` | id, user_id (nullable), start_node, end_node, algorithm, mode, departure_time, created_at |
| `algorithm_runs` | id, query_id (FK), algorithm, found, stop_reason, path_cost, distance_m, nodes_expanded, max_frontier, runtime_ms, path (jsonb), path_edge_ids (jsonb), explored_order (jsonb) |
| `saved_routes` | id, user_id (FK), name, start (lat/lng), end (lat/lng), preferred_algorithm, mode. Index on `user_id` |

Indexes: `edges(from_node)`, `edges(to_node)`, `nodes(lat, lng)`, `incidents(active, edge_id)`, `route_queries(user_id, created_at)`.

Startup: the API loads nodes and edges into an in-memory adjacency list (cached). Traffic and incidents are not written into that graph: both depend on departure time, so each query layers its conditions over it, and a closed edge is excluded from that search. The live traffic cache refreshes on traffic ticks and the incident cache on incident changes and ticks. `edge_traffic` holds only congested edges (no row means free). Algorithms never hit the DB per step.

---

## 6. API surface (REST, `/api/v1`)

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register`, `/auth/login`, `/auth/logout` | Auth |
| GET | `/auth/me` | Current user |
| GET | `/graph/bounds` | Map bounds and network stats |
| GET | `/graph/nearest?lat=&lng=` | Snap a clicked point to the nearest node |
| POST | `/route` | Body: start, end, algorithm, mode, departureTime. Returns path, cost, distance, ETA, stats |
| POST | `/route/compare` | Run all algorithms on the same query, return a comparison table |
| GET | `/route/:id/trace?algorithm=` | Stored explored-node order of one algorithm's run, for the search animation |
| GET | `/traffic?bbox=west,south,east,north&time=&limit=` | Congestion and incidents for edges in view, major roads first, at most 3000 |
| POST | `/incidents` | Report closure (auth) |
| GET/DELETE | `/incidents`, `/incidents/:id` | List (public, reporter hidden) / resolve (admin or owner) |
| GET/POST/DELETE | `/saved-routes` | Saved routes (auth) |
| GET | `/history` | User's past queries (auth) |
| GET | `/graph/nodes/:id/actions?time=` | The outgoing edges of a node and which are closed (Problem Formulation panel) |
| GET | `/search/streets?q=` | Street names in the imported graph (suggestions while typing) |
| GET | `/search/places?q=` | Landmarks through OpenStreetMap Nominatim: only on Enter, cached, at most 1 request/second, can be switched off |
| GET | `/admin/stats` | Usage totals and per-algorithm averages (admin) |
| GET | `/admin/incidents` | Incidents with reporters, for moderation (admin) |
| GET | `/admin/traffic` | The traffic scenario in force (admin) |
| POST | `/admin/traffic/simulate` | Force `rush_hour`, `major_event` or `night` on live traffic for 5 to 240 minutes, or `normal` (admin) |
| GET | `/health` | Liveness: database reachable and road graph loaded (503 otherwise); never rate limited |

All inputs validated with Zod, consistent error shape `{ error: { code, message } }`.

---

## 7. Algorithms (in `packages/routing-core`)

Every algorithm implements one interface:

```ts
search(graph, startId, goalId, opts) => {
  found: boolean;
  stopReason: 'goal' | 'unreachable' | 'expansion-cap';
  path: NodeId[];
  pathEdgeIds: EdgeId[];  // the solution as a sequence of edges (section 1A)
  cost: number;           // time (s) or distance (m) depending on mode
  distanceM: number;
  nodesExpanded: number;
  maxFrontier: number;
  runtimeMs: number;
  exploredOrder: NodeId[]; // for animation
}
```

| Algorithm | Role in the lab |
|---|---|
| BFS | Uninformed baseline (fewest road segments) |
| DFS | Uninformed baseline, shows non-optimality |
| UCS / Dijkstra | Optimal, uninformed |
| Greedy Best-First | Informed, fast but not optimal |
| A* | Informed and optimal with an admissible heuristic |
| Bidirectional A* (stretch) | Bonus |

Requirements: a goal test on node expansion in every algorithm, a binary-heap priority queue (custom), deterministic tie-breaking, a closed set, no recursion for DFS (avoid stack overflow on large graphs), blocked edges excluded.

---

## 8. Phases

### Phase 1: Foundation and road data
**Deliverable:** Monorepo running locally, Postgres with the real Karachi road network imported.
- Workspaces, TypeScript config, ESLint, Prettier, Vitest, `.env` handling.
- Docker Compose with Postgres.
- Drizzle schema and migrations for all tables above.
- `import-osm.ts`: fetch a bounded Karachi area from Overpass (e.g., Saddar to Clifton to Gulshan corridor), keep drivable highways, build nodes and directed edges, compute `length_m`, assign default speeds by road type, store geometry.
- Merge shape-only OSM points into edge geometry (see section 4). Handle disconnected roads so map clicks never snap to an isolated section.
- Propose the bounding box (Saddar, Clifton, Gulshan) and confirm it before importing.
- Seed `traffic_profiles` and an admin user (password hashed with argon2 or bcrypt from the start; credentials from env).
- Initialise Git (`git init`).
- Express skeleton with `/health` and `/graph/bounds`.
- Optional dev aid: install Graphify (`pip install graphifyy && graphify install`, note the double "y"), run `/graphify .` inside Claude Code after Phase 2, and re-run it at the start of later phases. Add `graphify-out/` to `.gitignore`. It never ships with the app.
- **Done when:** `docker compose up`, `npm run db:migrate`, `npm run import:osm` works, and `/graph/bounds` returns real counts.

### Phase 2: Routing core and route API
**Deliverable:** All algorithms, tested, exposed through the API.
- Graph structure and min-heap in `routing-core`.
- BFS, DFS, UCS, Greedy, A* with full instrumentation.
- Haversine heuristic.
- Unit tests: the heuristic consistency conditions in section 1A; tiny hand-made graphs with known answers; property test that A* cost equals UCS cost within a small floating-point tolerance; DFS and Greedy may differ; unreachable goal; start equals goal.
- API: in-memory graph cache loader, `/graph/nearest`, `/route`, `/route/compare`, persistence to `route_queries` and `algorithm_runs`.
- **Done when:** `/route/compare` between two real Karachi points (a fixed, non-trivial route) returns five results, A* and UCS have equal cost (within tolerance), and A* expands fewer nodes.

### Phase 3: Traffic engine and incidents
**Deliverable:** Routes change with time and conditions.
- Cost function with congestion multipliers.
- Traffic simulator (scheduled job): time-of-day profile + jitter + hotspots, writing `edge_traffic`.
- `departureTime` support (route for "8:30 AM" vs "3:00 AM").
- Incidents CRUD, with closures removing edges from the live graph and triggering a cache refresh.
- Auth (register, login, roles) since incident reporting needs it.
- `/traffic` bbox endpoint.
- Tests: closure forces an alternate route; rush hour changes the chosen path or ETA.
- **Done when:** the same query gives a different route and ETA at rush hour, and blocking an edge on the best path reroutes it.

### Phase 4: Frontend
**Deliverable:** A polished, usable web app.
- Next.js app: landing page, map page, login/register, history, saved routes.
- Leaflet map: click or search to set start and end (snapped to graph), draggable markers, route polyline, traffic-colored road overlay with a legend.
- Controls: algorithm picker, mode (fastest or shortest), departure time, "Compare all".
- Results panel: distance, ETA, stats; comparison table plus bar charts (nodes expanded, runtime, cost).
- Search animation: play, pause and speed slider replaying `exploredOrder`.
- **Problem Formulation panel:** a collapsible panel (and a `/problem` page) showing the table from section 1A, filled with the live query: actual start and goal nodes, selected cost mode, selected heuristic, and the current action count at the start node.
- Report closure: click a road segment, mark it blocked, and the route recalculates.
- Responsive, dark mode, loading and error states, accessible controls.
- **Done when:** a new user can register, route across the city, compare algorithms, animate the search, and save a route.

### Phase 5: Production hardening and delivery
**Deliverable:** Deployed, documented, defensible project.
- Admin dashboard: usage stats, algorithm performance averages, incident moderation, traffic scenario controls.
- Security: helmet, CORS allowlist, rate limiting (stricter on `/route/compare` and auth), input limits, password hashing (argon2 or bcrypt), cookie flags, secrets via env.
- Performance: graph cache warmup, response caching for repeated queries, DB indexes verified with EXPLAIN, a basic load test.
- Observability and tracing: structured logging (pino), request IDs, error handler, `/health`, and OpenTelemetry tracing (spans for HTTP request, graph cache lookup, each algorithm run, and DB queries) exported to the console locally and to a free backend (e.g., Grafana Cloud) in production.
- Testing: coverage gate on `routing-core` (>90%), API tests, 3 to 5 Playwright flows.
- CI: GitHub Actions (lint, typecheck, test with the coverage gate, build, dependency audit; plus database and browser tests against a Postgres service). The apps are built natively with npm scripts (`build:api`, `start:api`, `build:web`, `start:web`); there are no Dockerfiles.
- Deployment: Neon (DB), api on Render/Railway/Fly, web on Vercel; env docs.
- Docs: README (setup, architecture diagram), API docs (OpenAPI), and a `docs/REPORT.md` for the university: problem statement, the full Problem Formulation (section 1A: state space, actions, transition model, goal test, path cost, heuristic, PEAS and environment properties), algorithm explanations, complexity table, experiment results (algorithm comparison on 20 sample queries), screenshots, limitations (including ignored turn restrictions) and future work.
- Safeguards added during Phase 5: an origin check on browser writes; a shared secret (`PROXY_SECRET`) so the web server can tell the API who a visitor is, because Next.js does not forward client addresses and a spoofed `X-Forwarded-For` otherwise evaded rate limits; a result cache bounded by size; removal of old search traces (`TRACE_RETENTION_DAYS`).
- **Done when:** the live URL works, CI is green, and the report is ready. _Status: CI, the production build and the report are done and verified locally. The live deployment needs the owner's Neon, Render and Vercel accounts; follow `docs/DEPLOYMENT.md`._

---

## 9. Definition of Done (every phase)
- Typecheck, lint and tests pass.
- No secrets committed; `.env.example` updated.
- README and this PLAN's checklist updated.
- Changes committed with a clear message.

## 10. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Whole-city graph too large for Overpass or memory | Restrict to a bounding box; filter to drivable roads; simplify degree-2 nodes later |
| DFS is slow or huge on big graphs | Iterative DFS with an expansion cap and a clear UI note |
| Overpass rate limits | Cache the raw response to `data/karachi.osm.json` and re-import from file |
| Simulated traffic feels fake | Realistic time-of-day profiles, hotspots, and an interface ready for a real provider |
| Free-tier cold starts | Health pings; document in README |

## 11. Deployment

| Piece | Service |
|---|---|
| Database | Neon (serverless Postgres). Pooled URL for the app, direct URL for migrations |
| API | Render (or Railway / Fly.io), a long-running Node server (it holds the graph in memory and runs the traffic job) |
| Frontend | Vercel, root directory `apps/web` |
| CI/CD | GitHub Actions, plus platform Git auto-deploy from `main` |
| Build and start | Native npm scripts: `npm run build` then `npm run start:api` and `npm run start:web`. No Dockerfiles; Docker Compose runs only the local Postgres |

Steps: (1) push to GitHub with `.env.example`, no secrets; (2) create the Neon project; (3) from your machine run `db:migrate`, `import:osm`, `seed` against the Neon direct URL; (4) deploy the API with `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`, `NODE_ENV=production`, health check `/api/v1/health`; (5) deploy the web app with `API_URL` (the API origin; it is read at build time and `/api/v1` is proxied through the web app); (6) set `CORS_ORIGIN` to the final Vercel URL and test end to end.

Gotchas:
- **Cookies across domains:** proxy API calls through Next.js `rewrites` so requests look same-origin, or use subdomains of one custom domain. Otherwise cookies need `SameSite=None; Secure`.
- **Free-tier sleep:** a sleeping API pauses the cron traffic job. The traffic simulator must also compute congestion on demand from the clock and `edge_traffic.updated_at`, not only on schedule.
- **Graph load time and RAM:** keep the bounding box modest; warm the cache at startup.
- **Free-tier limits change:** verify current limits and pricing on each platform before choosing.

---

## 12. Progress checklist
- [x] Phase 1: Foundation and road data
- [x] Phase 2: Routing core and route API
- [x] Phase 3: Traffic engine and incidents
- [x] Phase 4: Frontend
- [x] Phase 5: Production hardening and delivery
