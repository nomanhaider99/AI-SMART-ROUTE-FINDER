# Deployment

| Piece    | Service                                                                                |
| -------- | -------------------------------------------------------------------------------------- |
| Database | [Neon](https://neon.tech) (serverless Postgres)                                        |
| API      | [Render](https://render.com), or Railway or Fly.io: **one** long-running Node instance |
| Web app  | [Vercel](https://vercel.com)                                                           |

The apps are built natively with npm; they need no Docker images.

> **Status:** these steps have been verified with a local production build (`npm run build`,
> then `npm run start:api` and `npm run start:web`). They have **not** been run on Neon,
> Render, Railway, Fly.io or Vercel. Check each platform's current limits, prices and
> settings, and complete the [checks after deploying](#checks-after-deploying).

## Before you start

**Memory.** The API holds the whole road graph in memory. Measured on Windows with the default
map ([PERFORMANCE.md](PERFORMANCE.md)):

| Setting                                 | After start | Peak under load | Routing throughput                 |
| --------------------------------------- | ----------: | --------------: | ---------------------------------- |
| `NODE_OPTIONS=--max-old-space-size=300` |      264 MB |          474 MB | about a third of the uncapped rate |
| no limit                                |      277 MB |          734 MB | full                               |

> **The default map is now larger.** Those figures were measured on the original map of about
> 68,000 nodes. The default (`OSM_BBOX`) now covers most of Karachi: 146,606 nodes and 413,683
> directed edges, about twice the data. In development the API used about **620 MB** after loading
> it and answering a few routes (not a load test). Treat a **512 MB** instance as too small for the
> default map: use **2 GB** (with `NODE_OPTIONS=--max-old-space-size=1536`), or import a smaller
> area with `OSM_BBOX`. Loading the graph also takes about twice as long, which matters for
> the Vercel option below.

A **512 MB** instance needs the limit (for the original map), and has only about 40 MB to spare. Linux may differ. If
the service runs out of memory, use an instance with **1 GB or more** (then use
`--max-old-space-size=768`), or import a smaller area with `OSM_BBOX`.

**Storage.** The road data is about 100 MB. Every search is saved with its explored nodes:
on average about 35 kB for a shorter single search and **370 kB for a comparison**. On a
database limited to 0.5 GB, set `TRACE_RETENTION_DAYS=1` and watch usage. Old traces are
emptied automatically; history summaries remain. Postgres reuses the freed space rather than
shrinking the files at once. Live traffic updates also rewrite many rows, which counts towards
a provider's history and compute allowances.

## 1. Database: Neon

1. Create a project, choosing a region close to where the API will run.
2. Copy two connection strings: the **pooled** one (its host contains `-pooler`) for the app,
   and the **direct** one for migrations and imports. Keep `sslmode=require`.
3. From your machine, with the repository installed, set the variables for this terminal only
   (do not save production credentials in `.env`):

   ```powershell
   $env:DATABASE_URL = "<direct connection string>"
   $env:DATABASE_URL_DIRECT = $env:DATABASE_URL
   $env:ADMIN_EMAIL = "<your admin email>"
   $env:ADMIN_PASSWORD = "<a new, strong password>"
   npm run db:migrate
   npm run import:osm
   npm run seed
   ```

   Variables set in the terminal take priority over `.env`. Close the terminal afterwards.
   The import takes longer over the network than locally. To reuse the map you already have,
   keep your `data/` folder.

Run `npm run db:migrate` the same way after any update that adds a migration, **before**
deploying the new API.

## 2. API: Render

Use the included `render.yaml` ("New > Blueprint"), or create a **Web Service** by hand:

| Setting           | Value                                       |
| ----------------- | ------------------------------------------- |
| Root directory    | the repository root (leave empty)           |
| Build command     | `npm ci --include=dev && npm run build:api` |
| Start command     | `npm run start:api`                         |
| Health check path | `/api/v1/health`                            |
| Instances         | 1                                           |

`--include=dev` is needed because the build tool (esbuild) is a development dependency.

The health check returns 200 only when the database answers **and** the road graph is loaded,
so a new version receives traffic only once it can route. Loading took about 7 seconds
locally; a small instance with a remote database will be slower. A platform may need a longer
health-check grace period.

**Generate secrets** (run twice; one value each for `JWT_SECRET` and `PROXY_SECRET`):

```sh
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

### Railway

Create a service from the repository. Use the same build and start commands and health check
path, set the variables below, and keep one replica.

### Fly.io

Fly.io deploys containers. This repository ships no Dockerfile, so `fly launch` would
generate one; check that it runs `npm ci --include=dev`, `npm run build:api` and
`npm run start:api`, keep exactly one machine, and give it enough memory.

## 3. Web app: Vercel

1. Import the repository and set **Root Directory** to `apps/web`. Keep the option that lets
   the build use files outside the root directory: the web app imports the shared packages.
2. The framework preset is Next.js; the default build command (`next build`) is correct.
3. Set `API_URL`, `PROXY_SECRET` and `CLIENT_IP_HEADER=x-real-ip` (see below).
4. Deploy.

`API_URL` is read **when the app is built**: redeploy after changing it. The build fails on
Vercel if it is missing.

Finally, set the API's `CORS_ORIGIN` to the web app's exact URL (for example
`https://your-app.vercel.app`, no trailing slash) and redeploy the API. Preview deployments
have other URLs, so signing in and other writes will be refused there unless you add them.

### Why requests go through the web app

The browser only ever talks to the web app, which forwards `/api/v1/*` to `API_URL`
(a Next.js rewrite). To the browser the API is the same website, so the session cookie
(`httpOnly`, `Secure`, `SameSite=Lax`) works without third-party cookies.

### Visitor addresses and rate limits

Through that proxy, the API sees the web server's address, not the visitor's. So:

- The web app **removes** every address header a browser sends (`x-forwarded-for`,
  `x-real-ip` and similar), because otherwise a visitor could invent addresses and escape the
  limits.
- It then forwards the address from `CLIENT_IP_HEADER` as `x-client-ip`, along with
  `PROXY_SECRET`. The API believes it only if the secret matches.

`CLIENT_IP_HEADER` must name a header that **the web host itself sets and overwrites**. On
Vercel that is `x-real-ip`; confirm this in Vercel's current documentation. With any other
host, if you are not sure, leave it empty. Without it, all visitors share one rate limit, so
busy periods may refuse honest users.

`TRUST_PROXY` is the number of proxies in front of the **API** (its host's load balancer),
used for people who call the API directly. Start with `1` on Render and run the check below.

## Environment variables

### API

| Variable                      | Required      | Default                 | Meaning                                                                                                               |
| ----------------------------- | ------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                    | yes           | `development`           | `production` for deployment: JSON logs and strict settings                                                            |
| `DATABASE_URL`                | yes           |                         | Postgres connection string (Neon: pooled)                                                                             |
| `DATABASE_URL_DIRECT`         | no            |                         | Direct connection used by migrations                                                                                  |
| `JWT_SECRET`                  | yes           |                         | Signs sessions: 32+ random characters. Changing it signs everyone out                                                 |
| `CORS_ORIGIN`                 | yes           | `http://localhost:3000` | Allowed website origins, comma separated. Writes from other websites are refused                                      |
| `PORT`                        | set by host   |                         | Overrides `API_PORT`                                                                                                  |
| `API_PORT`                    | no            | `4000`                  | Local port                                                                                                            |
| `LOG_LEVEL`                   | no            | `info`                  | `fatal` to `trace`, or `silent`                                                                                       |
| `COOKIE_SECURE`               | no            | `true`                  | Cannot be disabled in production                                                                                      |
| `TRUST_PROXY`                 | in production | `0`                     | Proxies in front of the API                                                                                           |
| `PROXY_SECRET`                | in production |                         | Same value as the web app's, 32+ characters                                                                           |
| `RATE_LIMIT_ENABLED`          | no            | `true`                  | Cannot be disabled in production                                                                                      |
| `ROUTE_CACHE_TTL_SECONDS`     | no            | `60`                    | How long identical searches are reused; `0` disables                                                                  |
| `TRACE_RETENTION_DAYS`        | no            | `7`                     | Age at which search animation data is removed; `0` keeps it                                                           |
| `DFS_MAX_EXPANSIONS`          | no            | `100000`                | DFS gives up after this many nodes                                                                                    |
| `TRAFFIC_TICK_MINUTES`        | no            | `5`                     | How often live traffic is recomputed (1 to 30)                                                                        |
| `TRAFFIC_SEED`                | no            | `1`                     | Seed of the simulated variation                                                                                       |
| `GEOCODER_ENABLED`            | no            | `true`                  | Landmark search through Nominatim                                                                                     |
| `GEOCODER_URL`                | no            | public Nominatim        | Search endpoint                                                                                                       |
| `GEOCODER_USER_AGENT`         | in production | generic                 | Must identify your deployment, under the [Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/) |
| `OTEL_TRACES_EXPORTER`        | no            | see below               | `console`, `otlp` or `none`                                                                                           |
| `OTEL_SERVICE_NAME`           | no            | `route-finder-api`      | Name shown by the tracing backend                                                                                     |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | for OTLP      |                         | Collector base URL                                                                                                    |
| `OTEL_EXPORTER_OTLP_HEADERS`  | for OTLP      |                         | Authentication header (secret)                                                                                        |

Also set `NODE_OPTIONS` (see memory, above).

### Web app

| Variable           | Required      | Meaning                                                                    |
| ------------------ | ------------- | -------------------------------------------------------------------------- |
| `API_URL`          | yes           | The API's origin, e.g. `https://your-api.onrender.com`. Read at build time |
| `PROXY_SECRET`     | in production | Same value as the API's. Server only; never prefix it with `NEXT_PUBLIC_`  |
| `CLIENT_IP_HEADER` | in production | `x-real-ip` on Vercel                                                      |

### Only for local setup and data loading

| Variable                                                             | Used by                              |
| -------------------------------------------------------------------- | ------------------------------------ |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | the local database in Docker Compose |
| `OSM_BBOX`, `OVERPASS_URL`                                           | `npm run import:osm`                 |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`                                      | `npm run seed`                       |

## Tracing

The API creates a span for each HTTP request, road-graph cache lookup, algorithm run and
database query (SQL text only, never values), plus one for each traffic update. Log lines
carry the request's `trace_id`.

Without `OTEL_TRACES_EXPORTER`: OTLP if `OTEL_EXPORTER_OTLP_ENDPOINT` is set, otherwise
console in development and off in production.

**Grafana Cloud (free tier):** open your stack's OpenTelemetry (OTLP) setup page. It shows the
endpoint and an `Authorization` header to put in `OTEL_EXPORTER_OTLP_ENDPOINT` and
`OTEL_EXPORTER_OTLP_HEADERS` (format `Authorization=Basic%20<token>`). Locally, OTLP export
was checked against a stand-in collector, not against Grafana Cloud.

## API on Vercel (alternative, no card needed)

Use this when a long-running host is not available. It is **less faithful** to the design: the
API is built for one long-running instance, and on Vercel each function instance keeps its own
copy of the road graph, result cache and rate-limit counters.

Create a second Vercel project from the same repository with **Root Directory** `apps/api`
(keep the option to use files outside the root). `apps/api/vercel.json` sets the install and
build commands, a 60 s limit and the `iad1` region (pick the region next to your database).
`src/vercel.ts` is the entry; it exports the same Express app as `server.ts`, without a
listening socket or scheduler.

Set the same API variables as above (`NODE_ENV=production`, `DATABASE_URL` pooled,
`JWT_SECRET`, `PROXY_SECRET`, `CORS_ORIGIN`, `TRUST_PROXY=1`, `TRACE_RETENTION_DAYS=1`,
`GEOCODER_USER_AGENT`). Do not set `NODE_OPTIONS`. Then set the web project's `API_URL` to
this project's URL and redeploy it.

What to expect:

- **Cold starts.** The first request on a new instance loads the graph from the database; allow
  for 20 to 60 seconds with the default map (it is about twice the size of the original). Loading from far away (another continent) was 70 s in one local test.
- **Rate limits are per instance**, so they are weaker than with one server.
- **No scheduler.** Live traffic is recomputed from the clock when stale. Old search traces are
  pruned when an instance starts, on a best-effort basis.
- Not verified on Vercel itself; check `/api/v1/health` after deploying.

## Free-tier sleeping

A sleeping API runs no scheduled jobs. It stays correct anyway: live traffic older than two
update intervals is recomputed from the clock on the next request (without waiting for it to
be saved), and incidents are checked against the current time whenever they are read. The
first request after sleeping waits for the instance to start and load the graph. A health ping
every few minutes avoids sleeping, if the platform's terms allow it.

## Checks after deploying

1. `https://<api>/api/v1/health` returns `status: "ok"` with the node count of your import (146,606 for the default map).
2. On the website: register, find a route, compare, animate, save, and reload the page; you
   should stay signed in.
3. Sign in as the admin, force rush hour, check the map shows it, then return to normal.
4. **Direct calls cannot dodge limits.** Send 11 wrong logins to the API, each with a different
   made-up address. The 11th must answer `429`:

   ```sh
   for i in $(seq 1 11); do
     curl -s -o /dev/null -w "%{http_code} " -X POST https://<api>/api/v1/auth/login \
       -H "content-type: application/json" -H "x-forwarded-for: 198.51.100.$i" \
       -d '{"email":"nobody@example.com","password":"wrong password"}'
   done
   ```

   If it never does, `TRUST_PROXY` is too high: lower it.

5. **Visitors have separate limits.** After running out through the website on one network
   (wait 15 minutes first, then try 11 wrong logins), a second network (a phone on mobile
   data) should still be able to try. If it cannot, check `PROXY_SECRET` on both sides and
   `CLIENT_IP_HEADER`. Adding a made-up `x-real-ip` header must not give the first network
   more attempts.
6. Memory and database usage stay within the platform's limits after some real use.
