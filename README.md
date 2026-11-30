# Smart Traffic Route Finder

Finds routes on a real Karachi road network with classic AI search algorithms and simulated
traffic. [`PLAN.md`](PLAN.md) is the full specification and tracks progress.

**Status:** Phase 1 (foundation and road data) is complete. There is no routing or map UI yet.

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
| `npm run lint`                    | ESLint and Prettier check                                      |
| `npm run format`                  | Apply Prettier                                                 |
| `npm run typecheck`               | Type-check every workspace                                     |

## API

| Method | Path                   | Response                                                                |
| ------ | ---------------------- | ----------------------------------------------------------------------- |
| GET    | `/api/v1/health`       | `{ status, db, uptimeSeconds }`; status 503 if the database is down     |
| GET    | `/api/v1/graph/bounds` | `{ nodeCount, edgeCount, bounds }`; `bounds` is `null` before an import |

Errors use the shape `{ "error": { "code": "...", "message": "..." } }`.

## Layout

```
apps/api/               Express API; Drizzle schema and migrations
apps/web/               Next.js app
packages/routing-core/  Pure TypeScript, no I/O (so far: haversine distance)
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
