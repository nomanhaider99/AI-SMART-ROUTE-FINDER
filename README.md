# Smart Traffic Route Finder

Finds routes on a real Karachi road network with classic AI search algorithms and simulated
traffic. [`PLAN.md`](PLAN.md) is the full specification and tracks progress.

**Status:** Phases 1 (road data) and 2 (search algorithms and route API) are complete.
Traffic is not applied yet (Phase 3), and there is no map UI yet (Phase 4).

## Local setup

### Requirements

- Node.js 22.12 or newer (developed on Node 24) and npm
- Docker with Docker Compose, with the Docker engine running
- Internet access for the first road-data import

### Steps

Run these from the repository root.

1. **Install dependencies**

   ```sh
   npm install
   ```

2. **Create your environment file**

   ```sh
   cp .env.example .env        # PowerShell: Copy-Item .env.example .env
   ```

   Then set `ADMIN_PASSWORD` in `.env` to your own password (at least 12 characters).
   The seed step refuses to run without it.

3. **Start Postgres**

   ```sh
   docker compose up -d
   ```

4. **Create the tables**

   ```sh
   npm run db:migrate
   ```

5. **Import the road network**

   ```sh
   npm run import:osm
   ```

   The first run downloads about 21 MB from the public Overpass API. Busy servers often
   answer with errors, so the importer retries automatically. The response is cached in
   `data/`, and later imports work offline.

6. **Seed traffic profiles and the admin user**

   ```sh
   npm run seed
   ```

7. **Start the API and web app**

   ```sh
   npm run dev
   ```

   - API: <http://localhost:4000/api/v1>
   - Web: <http://localhost:3000> (a placeholder until Phase 4)

### Verify

```sh
curl http://localhost:4000/api/v1/health
curl http://localhost:4000/api/v1/graph/bounds
```

In PowerShell, use `curl.exe` or `Invoke-RestMethod`.

With the default area, an import on 2026-11-30 gave these results. Later OpenStreetMap
edits will change the numbers slightly.

```json
{
  "nodeCount": 68177,
  "edgeCount": 191124,
  "bounds": {
    "minLat": 24.7800014,
    "minLng": 66.9700022,
    "maxLat": 24.969999,
    "maxLng": 67.1499929
  }
}
```

## Commands

| Command                           | What it does                                                   |
| --------------------------------- | -------------------------------------------------------------- |
| `npm run dev`                     | API and web app with reload                                    |
| `npm run db:migrate`              | Apply database migrations                                      |
| `npm run db:generate`             | Generate a migration after editing `apps/api/src/db/schema.ts` |
| `npm run import:osm`              | Import the road network (replaces the stored graph)            |
| `npm run import:osm -- --refresh` | Download fresh road data first                                 |
| `npm run import:osm -- --force`   | Allow deleting incidents and query history during a re-import  |
| `npm run seed`                    | Upsert traffic profiles; create the admin if missing           |
| `npm test`                        | Run all tests (no database needed)                             |
| `npm run test:coverage`           | Tests plus `routing-core` coverage (fails below 90%)           |
| `npm run lint`                    | ESLint and Prettier check                                      |
| `npm run format`                  | Apply Prettier                                                 |
| `npm run typecheck`               | Type-check every workspace                                     |

## API

All paths start with `/api/v1`.

| Method | Path                          | Purpose                                                   |
| ------ | ----------------------------- | --------------------------------------------------------- |
| GET    | `/health`                     | Liveness and database check (503 if the database is down) |
| GET    | `/graph/bounds`               | Node and edge counts, bounding box                        |
| GET    | `/graph/nearest?lat=&lng=`    | Snap a point to the nearest node                          |
| POST   | `/route`                      | Run one algorithm                                         |
| POST   | `/route/compare`              | Run all five algorithms on the same query                 |
| GET    | `/route/:id/trace?algorithm=` | Explored nodes of a saved run, in order, with coordinates |

Errors use the shape `{ "error": { "code": "...", "message": "..." } }`. Request and
response schemas are in `packages/shared/src`.

### Route requests

| Field           | Value                                                                       |
| --------------- | --------------------------------------------------------------------------- |
| `start`, `end`  | `{ "lat": number, "lng": number }`, snapped to the nearest node within 2 km |
| `algorithm`     | `bfs`, `dfs`, `ucs`, `greedy` or `astar` (`/route` only)                    |
| `mode`          | `fastest` (default) or `shortest`                                           |
| `departureTime` | Optional ISO 8601 time **with an offset**; defaults to now                  |

`cost` is in seconds (`fastest`) or metres (`shortest`). `durationS` is the travel time in
both modes. Until Phase 3, `trafficApplied` is `false`: times use free-flow speeds, and
`departureTime` only affects the ETA.

```sh
curl -X POST http://localhost:4000/api/v1/route/compare \
  -H "content-type: application/json" \
  -d '{"start":{"lat":24.8138,"lng":67.0300},"end":{"lat":24.9180,"lng":67.0971},"mode":"fastest","departureTime":"2026-12-01T08:30:00+05:00"}'
```

PowerShell:

```powershell
$body = '{"start":{"lat":24.8138,"lng":67.0300},"end":{"lat":24.9180,"lng":67.0971},"departureTime":"2026-12-01T08:30:00+05:00"}'
$r = Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/v1/route/compare -ContentType application/json -Body $body
$r.results | Format-Table algorithm, found, cost, distanceM, nodesExpanded, maxFrontier, runtimeMs
Invoke-RestMethod "http://localhost:4000/api/v1/route/$($r.queryId)/trace?algorithm=astar"
```

The API loads the road graph into memory at startup. **Restart it after
`npm run import:osm`**, because an import assigns new node and edge ids.

## Search algorithms

All five share one graph-search loop in `packages/routing-core`: the goal test happens when a
node is expanded, expanded nodes are never reopened, closed roads are excluded, and ties are
broken deterministically. They differ only in which waiting node is expanded next.

| Algorithm | Expands next                         | Optimal                    |
| --------- | ------------------------------------ | -------------------------- |
| BFS       | Oldest discovered                    | Fewest road segments only  |
| DFS       | Most recently discovered (iterative) | No                         |
| UCS       | Lowest cost so far, g(n)             | Yes                        |
| Greedy    | Lowest estimate to goal, h(n)        | No                         |
| A*        | Lowest g(n) + h(n)                   | Yes (consistent heuristic) |

Statistics: `nodesExpanded` counts goal-tested nodes, including the goal. `maxFrontier` is the
largest number of distinct nodes waiting at once. `runtimeMs` is the time of that one run, so
it varies between runs. DFS stops after `DFS_MAX_EXPANSIONS` nodes (default 100,000, above
the size of the default map).

### Measurements on the default map (2026-11-30)

200 random node pairs per mode, free-flow speeds:

|                                       | Fastest | Shortest |
| ------------------------------------- | ------- | -------- |
| A* cost differs from UCS cost         | 0 pairs | 0 pairs  |
| Total A* expansions as a share of UCS | 56%     | 26%      |
| Median Greedy cost / optimal cost     | 1.73    | 1.29     |
| Most nodes expanded by one compare    | 246,922 | 204,953  |
| Slowest compare (search time only)    | 331 ms  | 432 ms   |

A* gains less in fastest mode because its heuristic assumes the whole way can be driven at
the network's top speed (100 km/h), while most roads are much slower.

Searches run on the main thread, so a comparison delays other requests while it runs. Stored
traces are the largest data: one cross-city comparison used about 640 kB in
`algorithm_runs` (after Postgres compression). Retention limits are not implemented yet.

## Layout

```
apps/api/               Express API; Drizzle schema and migrations
apps/web/               Next.js app
packages/routing-core/  Pure TypeScript, no I/O: graph, cost, heuristic, search algorithms
packages/shared/        Zod schemas and shared types
scripts/                OSM import and database seed
```

## Road data

The area is set by `OSM_BBOX` (`south,west,north,east`). The default,
`24.780,66.970,24.970,67.150`, covers the Clifton, Saddar and Gulshan corridor.

How the importer builds the graph:

- **Roads kept:** `motorway` to `residential`, their link roads, `living_street` and `road`.
  Service roads (driveways, parking aisles), private or no-access roads, and reversible
  one-way roads are left out.
- **Area:** road segments crossing the edge of the bounding box are cut off.
- **Connectivity:** only the largest strongly connected component is kept, so every node can
  reach every other node (before any closures).
- **Nodes:** junctions, dead ends and points where road type, name or direction rules change.
  Other OSM points are merged into edge geometry.
- **Loops:** a road that starts and ends at the same junction is dropped, because it is never
  part of a best route.
- **Direction:** one-way tags and roundabouts are respected; two-way roads become two
  directed edges.
- **Length:** haversine distance along the geometry, using the same function that the A\*
  heuristic will use.
- **Speed:** a default for each road type
  (`scripts/lib/road-rules.ts`). OSM `maxspeed` tags are ignored.

**Known limitations:** turn restrictions and barriers such as gates and bollards are ignored.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available
under the ODbL.

## Troubleshooting

- **Port 5433 is in use:** change `POSTGRES_PORT` and the port in `DATABASE_URL` in `.env`.
- **`password authentication failed`:** check that `DATABASE_URL` points to this project's
  database and not another Postgres on your machine. Changing `POSTGRES_PASSWORD` has no
  effect on an existing volume.
- **Start again from an empty database:** `docker compose down -v` deletes all local data.
- **Overpass keeps failing:** wait a few minutes, or set `OVERPASS_URL` to another Overpass
  instance.
- **`npm audit` reports 4 moderate issues:** they come from an old `esbuild` inside
  `drizzle-kit`, a development tool. `npm audit --omit=dev` reports none. Do not run
  `npm audit fix --force`; it downgrades `drizzle-kit`.
