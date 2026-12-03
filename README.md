# Smart Traffic Route Finder

Finds routes on a real Karachi road network with classic AI search algorithms and simulated
traffic. [`PLAN.md`](PLAN.md) is the full specification and tracks progress.

**Status:** all five phases are complete: road data, search algorithms, traffic and incidents,
the web app, and production hardening. The code is verified with a local production build; the
live deployment steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

| Document                                   | What it covers                                                        |
| ------------------------------------------ | --------------------------------------------------------------------- |
| [docs/REPORT.md](docs/REPORT.md)           | University report draft: problem formulation, algorithms, experiments |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)   | Neon, Render and Vercel setup, every environment variable             |
| [docs/PERFORMANCE.md](docs/PERFORMANCE.md) | Memory, load test, index check                                        |
| [docs/openapi.json](docs/openapi.json)     | API description (OpenAPI 3.1)                                         |
| [PLAN.md](PLAN.md)                         | The specification and progress checklist                              |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js pages<br/>React + Leaflet"]
  end
  subgraph Web["Web app (Vercel)"]
    Proxy["Rewrite /api/v1/*<br/>strips client address headers"]
  end
  subgraph API["API (Render): one instance"]
    Edge["helmet, CORS, origin check,<br/>rate limits, request ids"]
    Routes["Express routes<br/>(Zod validation)"]
    Core["routing-core<br/>BFS, DFS, UCS, Greedy, A*"]
    Mem[("In memory:<br/>road graph, live traffic,<br/>incidents, result cache")]
    Jobs["Scheduled job:<br/>traffic, incident expiry,<br/>trace clean-up"]
  end
  DB[("PostgreSQL (Neon)")]
  OTel["Tracing backend<br/>(OTLP)"]
  OSM["OpenStreetMap<br/>tiles, Nominatim"]

  UI -->|same-origin requests| Proxy --> Edge --> Routes
  Routes --> Core
  Core --> Mem
  Routes -->|saves queries,<br/>accounts, incidents| DB
  Jobs --> DB
  Jobs --> Mem
  DB -->|loaded at startup| Mem
  Routes -.->|spans| OTel
  UI -->|map tiles| OSM
  Routes -.->|landmark search| OSM
```

Searches never read the database: the road graph is loaded into memory at startup, and
traffic and incidents are layered over it for each query. `packages/routing-core` is plain
TypeScript with no input or output, so the same code runs in the API, the report experiment and
the landing-page demonstration.

## Local setup

### Requirements

- Node.js 22.15 or newer (developed on Node 24) and npm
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

   Then set two values in `.env`:

   - `ADMIN_PASSWORD`: your own password (at least 12 characters), used by the seed step.
   - `JWT_SECRET`: at least 32 random characters, required by the API. Generate one with
     `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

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

   Then import the places used by search (neighbourhoods, chowks, landmarks):

   ```sh
   npm run import:places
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

   - Web app: <http://localhost:3000>
   - API: <http://localhost:4000/api/v1>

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

| Command                                     | What it does                                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                               | API and web app with reload                                                                                          |
| `npm run db:migrate`                        | Apply database migrations                                                                                            |
| `npm run db:generate`                       | Generate a migration after editing `apps/api/src/db/schema.ts`                                                       |
| `npm run import:osm`                        | Import the road network (replaces the stored graph)                                                                  |
| `npm run import:osm -- --refresh`           | Download fresh road data first                                                                                       |
| `npm run import:osm -- --force`             | Allow deleting incidents and query history during a re-import                                                        |
| `npm run import:places`                     | Import named places for search (`-- --refresh` downloads again); restart the API afterwards                          |
| `npm run seed`                              | Upsert traffic profiles; create the admin if missing                                                                 |
| `npm test`                                  | Run all tests (no database needed)                                                                                   |
| `npm run test:coverage`                     | Tests plus `routing-core` coverage (fails below 90%)                                                                 |
| `npm run test:integration`                  | Tests the SQL against Postgres, in a separate `traffic_test` database                                                |
| `npm run test:e2e`                          | Playwright: real web app and API on a separate `traffic_e2e` database. First time: `npx playwright install chromium` |
| `npm run build`                             | Production build of the API (`apps/api/dist`) and the web app                                                        |
| `npm run start:api`, `npm run start:web`    | Run the production builds (set `NODE_ENV=production`)                                                                |
| `npm run db:migrate:prod`                   | Apply migrations using the built API                                                                                 |
| `npm run openapi`                           | Regenerate `docs/openapi.json` from the schemas                                                                      |
| `npm run perf:explain`, `npm run perf:load` | Index check and load test ([docs/PERFORMANCE.md](docs/PERFORMANCE.md))                                               |
| `npm run experiment`                        | Run the 20-query experiment and update `docs/REPORT.md`                                                              |
| `npm run lint`                              | ESLint and Prettier check                                                                                            |
| `npm run format`                            | Apply Prettier                                                                                                       |
| `npm run typecheck`                         | Type-check every workspace                                                                                           |

## Using the web app

| Page                  | What it does                                                          |
| --------------------- | --------------------------------------------------------------------- |
| `/`                   | Introduction, with UCS and A* searching a sample grid side by side    |
| `/map`                | The route planner                                                     |
| `/problem`            | PLAN.md section 1A, filled in with your current trip                  |
| `/register`, `/login` | Accounts                                                              |
| `/saved`, `/history`  | Your saved routes and past searches (login required)                  |
| `/admin`              | Usage statistics, traffic scenarios, incident moderation (admin only) |

On `/map`:

1. **Set the start and destination.** Type a street name and pick a suggestion, or press
   **Enter** to search landmarks. You can also click the map, or use the two buttons beside
   each box ("pick on the map" and "use the map centre"). Markers can be dragged.
2. **Choose** an algorithm, fastest or shortest, and a departure time (Karachi time).
3. Press **Find route**, or **Compare all** for the five-way table and charts. Choose a row to
   show that algorithm's route.
4. **Animate the search** to replay the explored nodes, with play, pause, position and speed.
   The traffic colours are hidden while it plays.
5. **Traffic** (top right) toggles the congestion overlay and its key. Zoom in for side streets.
6. **Report a road problem** (login required): click a road, or move the map with the arrow
   keys and pick the road at the centre. The route is recalculated.
7. **Save route**, and open **Problem formulation** at the bottom of the panel.

The address bar always describes the trip, so it can be bookmarked or shared. Every search
(including automatic recalculations) is recorded in your history when you are signed in.

![Comparing the five algorithms](docs/screenshots/05-compare.jpg)
![UCS spreading out during the search animation](docs/screenshots/07-animation-ucs.jpg)
![A reported closure and the recalculated route](docs/screenshots/12-after-closure.jpg)

All screenshots are in [`docs/screenshots`](docs/screenshots). Map data © OpenStreetMap
contributors; base map from OpenFreeMap (vector tiles, drawn with English labels).

### Place search

Suggestions appear while you type and come from your own database: named places
(neighbourhoods, chowks, malls, hospitals, schools, parks and more) imported by
`npm run import:places`, plus street names from the road map. Matching ignores case,
hyphens and accents, treats common local variants as one word (DHA and Defence, chowk and
chowrangi), finds words still being typed and forgives small typing mistakes. The places cover
all of Karachi (`PLACES_BBOX`), including areas outside the road map; choosing one there
says that no road is close enough. Pressing Enter without choosing a suggestion also sends the
typed text to OpenStreetMap's public
[Nominatim](https://operations.osmfoundation.org/policies/nominatim/) service through the API,
which caches results and sends at most one request per second. Set `GEOCODER_ENABLED=false`
to keep search fully local. For a public deployment, set `GEOCODER_USER_AGENT` to identify
your deployment, and review the usage policy: heavy use needs another provider. The same
applies to the OpenFreeMap tiles; they need no key, but keep the attribution.

### How the web app reaches the API

The browser only talks to the web app, which forwards `/api/v1` to `API_URL` (default
`http://localhost:4000`), so the session cookie stays on one site. `API_URL` is read when the
web app is **built**.

## API

All paths start with `/api/v1`. "Login" means a session cookie is required.

| Method    | Path                                                            | Access                                      | Purpose                                                                             |
| --------- | --------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------- |
| GET       | `/health`                                                       | public                                      | Database and road graph check (503 until both are ready); never rate limited        |
| GET       | `/graph/bounds`                                                 | public                                      | Node and edge counts, bounding box                                                  |
| GET       | `/graph/nearest?lat=&lng=`                                      | public                                      | Snap a point to the nearest node                                                    |
| POST      | `/route`                                                        | public                                      | Run one algorithm                                                                   |
| POST      | `/route/compare`                                                | public                                      | Run all five algorithms on the same query                                           |
| GET       | `/route/:id/trace?algorithm=`                                   | owner, admin; public for anonymous searches | Explored nodes of a saved run                                                       |
| GET       | `/traffic?bbox=&time=&limit=`                                   | public                                      | Congestion and incidents on roads in view                                           |
| POST      | `/auth/register`, `/auth/login`, `/auth/logout`                 | public                                      | Accounts and sessions                                                               |
| GET       | `/auth/me`                                                      | login                                       | The signed-in user                                                                  |
| GET       | `/incidents`, `/incidents/:id`                                  | public                                      | Current incidents (the reporter is never shown)                                     |
| POST      | `/incidents`                                                    | login                                       | Report a closure, accident or roadwork                                              |
| DELETE    | `/incidents/:id`                                                | reporter or admin                           | Resolve an incident                                                                 |
| GET       | `/graph/nodes/:id/actions?time=`                                | public                                      | A node's outgoing roads and which are closed                                        |
| GET       | `/search/suggest?q=`, `/search/streets?q=`, `/search/places?q=` | public                                      | Suggestions while typing (places and streets); street names; online landmark search |
| GET, POST | `/saved-routes`                                                 | login                                       | List and save routes (at most 100)                                                  |
| DELETE    | `/saved-routes/:id`                                             | owner                                       | Delete a saved route                                                                |
| GET       | `/history?limit=&offset=`                                       | login                                       | Your searches, newest first                                                         |
| GET       | `/admin/stats`, `/admin/incidents`, `/admin/traffic`            | admin                                       | Statistics, moderation list, scenario in force                                      |
| POST      | `/admin/traffic/simulate`                                       | admin                                       | Force a traffic scenario for a while                                                |

Errors use the shape `{ "error": { "code": "...", "message": "..." } }`. Request and
response schemas are in `packages/shared/src`.

### Route requests

| Field           | Value                                                                       |
| --------------- | --------------------------------------------------------------------------- |
| `start`, `end`  | `{ "lat": number, "lng": number }`, snapped to the nearest node within 2 km |
| `algorithm`     | `bfs`, `dfs`, `ucs`, `greedy` or `astar` (`/route` only)                    |
| `mode`          | `fastest` (default) or `shortest`                                           |
| `departureTime` | Optional ISO 8601 time **with an offset**; defaults to now                  |

`cost` is in seconds (`fastest`) or metres (`shortest`). `durationS` is the travel time with
traffic in both modes. `trafficSource` is `live` for a departure within 15 minutes of now,
otherwise `forecast`. Signed-in searches are saved against your account.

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

## Traffic

For each road and departure time the simulator estimates a slowdown:

```
slowdown = 1 + (hourly profile - 1) x hotspot x jitter + occasional surge
```

- **Profile:** by road type and Karachi hour (`traffic_profiles`, peaks at 08:00 and 18:00).
- **Hotspot:** up to 1.6 for motorway, trunk, primary and secondary roads near Saddar,
  fading out at 5 km.
- **Jitter and surge:** ±20%, plus an extra delay on about 2% of roads. Both are derived from
  `TRAFFIC_SEED`, the road and the 15-minute slot, so results are repeatable.

The slowdown is rounded to the nearest level: free 1.0, light 1.3, moderate 1.8, heavy 2.6,
standstill 4.0. At peak hours every road is at least `light`, because even the smallest
streets reach the 1.15 rounding point.

- Departures within 15 minutes of now use **live** traffic: recomputed every
  `TRAFFIC_TICK_MINUTES` (default 5), kept in memory and saved to `edge_traffic`. If the job
  has not run for two intervals (for example, a sleeping server), it is recomputed on demand.
- Other departures use a **forecast** for that time.
- Traffic is fixed at the departure time for the whole trip.

A real traffic feed can replace the simulator by implementing `TrafficProvider`
(`apps/api/src/traffic/provider.ts`).

`GET /traffic` takes `bbox=west,south,east,north` (the order Leaflet uses; note that
`OSM_BBOX` is south first). It returns major roads first, 1,500 by default and at most 3,000,
and sets `truncated` when some were left out.

## Incidents

```json
{
  "edgeId": 17883,
  "type": "closure",
  "bothDirections": true,
  "endsAt": "2026-12-01T18:00:00+05:00"
}
```

- A `closure` removes the road from searches. An `accident` (x2) or `roadwork` (x1.5) slows
  it. Several slowdowns on one road do not stack, and a closure overrides them.
- An incident applies to departures from `startsAt` (default: now) until `endsAt` (default:
  two hours later; at most 7 days after the start, which is at most 30 days ahead).
- `bothDirections` (default `true`) also covers the opposite direction of a two-way road. It
  does not reach the other carriageway of a divided road, which is a separate one-way road.
- Find `edgeId` values with `GET /traffic`. Edge ids change when roads are re-imported.

## Accounts and sessions

- Passwords need at least 10 characters and are stored as argon2id hashes. Registration
  always creates a normal user; the admin comes from `npm run seed`.
- The session is a signed token in an `httpOnly`, `Secure`, `SameSite=Lax` cookie that lasts
  24 hours. The user and role are read from the database on every request.
- Logging out clears the cookie. A copied token stays valid until it expires.
- Browsers send `Secure` cookies to `http://localhost` (not all do; Safari may not).
  PowerShell's `Invoke-RestMethod` does not send them over plain HTTP: for scripted local
  testing only, set `COOKIE_SECURE=false`. Production refuses that setting.
- The web app must reach the API from the same site, for example through a Next.js rewrite.
- Rate limits apply (see Security below).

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

150 random node pairs per case, with traffic plus 300 random incidents. A* cost matched UCS in
every pair, and A* never expanded more nodes than UCS.

| Departure | Mode     | Total A* expansions as a share of UCS |
| --------- | -------- | ------------------------------------- |
| 03:00     | fastest  | 58%                                   |
| 08:30     | fastest  | 81%                                   |
| 03:00     | shortest | 26%                                   |
| 08:30     | shortest | 24%                                   |

A* gains less in fastest mode because its heuristic assumes the whole way can be driven freely
at the network's top speed (100 km/h). Rush-hour traffic widens that gap.

One route from Clifton to Gulshan (`24.8138,67.0300` to `24.9180,67.0971`):

| Departure | Travel time | Distance |
| --------- | ----------- | -------- |
| 03:00     | 18.9 min    | 16.80 km |
| 08:30     | 46.3 min    | 18.17 km |

Only 51 of the 149 road segments in the night route are also in the rush-hour route.

Searches run on the main thread, so a comparison delays other requests while it runs. Memory,
load-test results and storage figures are in [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Security

- **Headers:** helmet on the API; the web app adds a content security policy, frame denial,
  HSTS and a referrer policy.
- **CORS and origin:** only the origins in `CORS_ORIGIN` may read responses, and a browser
  write from any other website is refused (`403 ORIGIN_NOT_ALLOWED`).
- **Rate limits** (per client, counted in memory): 300 requests a minute overall, 60 routes,
  **10 comparisons**, **10 login or registration attempts per 15 minutes**, 20 failed logins per
  email per 15 minutes, 20 incident reports an hour per user, 20 landmark searches a minute.
  Answers are `429 RATE_LIMITED` with standard `RateLimit` headers. `/health` is never limited.
- **Who is a client?** Through the web proxy the API sees only the web server. The proxy removes
  every address header a browser sends and forwards the host's own header together with
  `PROXY_SECRET`. Without this, a made-up `X-Forwarded-For` gave a fresh allowance; this was
  found and fixed during Phase 5. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- **Bodies** are limited to 10 kB, and every input is validated with Zod.
- **Sessions:** argon2id passwords, `httpOnly`, `Secure`, `SameSite=Lax` cookie, role read from
  the database on each request. Production refuses `COOKIE_SECURE=false` and
  `RATE_LIMIT_ENABLED=false`.
- **Secrets** come from environment variables. `.env` is ignored by Git, and `.env.example` has
  no real values.
- **Dependencies:** CI runs `npm audit --omit=dev`. `npm audit` is also clean for development
  tools, using an override for an old `esbuild` that `drizzle-kit` pins.

## Observability

- **Logs:** pino, JSON in production, with a request id (also returned as `x-request-id`) and the
  `trace_id` of the request. Cookies, authorisation and the proxy secret are redacted.
- **Tracing (OpenTelemetry):** spans for every HTTP request, road-graph cache lookup, algorithm
  run and database query (SQL text only), plus the scheduled job. `console` prints one line per
  span in development; `otlp` exports to `OTEL_EXPORTER_OTLP_ENDPOINT`. An incoming
  `traceparent` header is continued.
- **Health:** `/api/v1/health` reports the database and whether the road graph is loaded.

## Layout

```
apps/api/               Express API; Drizzle schema and migrations
apps/web/               Next.js app (pages, components, browser logic in src/lib)
e2e/                    Playwright tests
packages/routing-core/  Pure TypeScript, no I/O: graph, cost, heuristic, search algorithms
packages/shared/        Zod schemas and shared types
scripts/                OSM import, seed, experiment, load test, index check, OpenAPI
docs/                   Report, deployment guide, performance notes, API description, screenshots
.github/workflows/      CI
```

## Road data

The area is set by `OSM_BBOX` (`south,west,north,east`). The default,
`24.780,66.950,25.030,67.420`, covers most of Karachi, from Orangi and North Karachi east through Korangi and Malir to Gulshan-e-Hadeed.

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

- **`JWT_SECRET: required`:** add it to `.env` (see step 2), then run `npm run db:migrate`
  if you are updating an existing setup.
- **`No traffic profiles found`:** run `npm run seed`.
- **Port 5433 is in use:** change `POSTGRES_PORT` and the port in `DATABASE_URL` in `.env`.
- **`password authentication failed`:** check that `DATABASE_URL` points to this project's
  database and not another Postgres on your machine. Changing `POSTGRES_PASSWORD` has no
  effect on an existing volume.
- **Start again from an empty database:** `docker compose down -v` deletes all local data.
- **Overpass keeps failing:** wait a few minutes, or set `OVERPASS_URL` to another Overpass
  instance.
- **`npm ls` shows `invalid` for `esbuild`:** expected. A root `overrides` entry replaces the
  old `esbuild` that `drizzle-kit` pins, which clears the audit warnings. `npm ci` works.
- **Port 3000 or 4000 is in use:** another copy of the app is running; stop it first.
