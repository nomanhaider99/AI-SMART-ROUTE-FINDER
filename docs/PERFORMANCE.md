# Performance

All figures come from one laptop running the API (production build), the database and the load
generator together, so they show relative behaviour, not what a server would manage.

## Startup

- The road graph (68,177 nodes, 191,124 edges) loads into memory in about 2 to 3 seconds. It
  is loaded as soon as the API starts, and `/health` answers 503 until it is ready. From
  `npm run start:api` to a healthy answer took about 8 seconds.
- Computing live traffic takes about 0.1 s. Saving it takes 1 to 2 s when few levels change
  and about 15 s when nearly all do. It is saved in the background, so a request after a cold
  start does not wait for it.

## Indexes

`npm run perf:explain` fills a throwaway database with realistic row counts and checks the
plans. All nine lookups used an index; see [performance/explain.md](performance/explain.md).
It also showed that `saved_routes` needed an index on `user_id`, which has been added.
The `edges` and `nodes` indexes from the plan work, but routing does not use them: it
reads the whole graph into memory once.

## Caching repeated queries

Identical searches (same graph, traffic data, incidents, end points, mode and algorithms) are
reused for 60 seconds. A new closure or traffic update changes the key, so a stale route is
never served. Each query is still saved to history.

**The cache removes the search, not the saving.** In a traced, repeated cross-city A* request
of 60 ms, no search ran, but writing its explored nodes to the database took 35 ms, and the
rest of the save about 10 ms. Under load, cached and uncached A* requests therefore have
similar throughput.

## Memory

| Heap limit                 | After start and first traffic update | After 220 searches, caches full | Highest |
| -------------------------- | -----------------------------------: | ------------------------------: | ------: |
| none                       |                               277 MB |                          733 MB |  734 MB |
| `--max-old-space-size=300` |                               264 MB |                          334 MB |  474 MB |

(Process working set on Windows.) Without a limit, Node postpones freeing memory on a machine
with plenty of RAM. The result cache is also limited by the **size** of what it holds: a
count of entries alone let a few city-wide comparisons grow very large. Three traffic
forecasts are kept, about 10 MB each.

## Storage

On a clean copy of the database, 100 single A* searches between random points used 34 kB each
and 60 comparisons 369 kB each (tables and indexes, after Postgres compression). Longer routes
use more. Traces older than `TRACE_RETENTION_DAYS` are emptied by the scheduled job.

## Load test

`npm run perf:load` uses autocannon. Rate limiting must be off (it is refused in production),
and route requests are saved, so use a copy of the database:

```sh
docker compose exec db createdb -U trf -T traffic traffic_load   # with the API stopped
npm run build:api
# In one terminal: start the API against the copy
DATABASE_URL=postgres://trf:trf_local_dev@127.0.0.1:5433/traffic_load   NODE_ENV=test RATE_LIMIT_ENABLED=false OTEL_TRACES_EXPORTER=none LOG_LEVEL=error   npm run start:api
# In another, once it is healthy
npm run perf:load -- --seconds 10
docker compose exec db dropdb -U trf --force traffic_load
```

(The commands use a POSIX shell, such as Git Bash.)

### Without a memory limit

Run on 2026-12-01: 4 logical CPUs (Intel(R) Core(TM) i7-6600U CPU @ 2.60GHz), Node v24.16.0, API and database on the same machine, 10 s per scenario.

| Scenario                                | Connections | Requests/s | p50 ms | p97.5 ms | Max ms | Successful | Failed |
| --------------------------------------- | ----------- | ---------- | ------ | -------- | ------ | ---------- | ------ |
| GET /health                             | 20          | 900.2      | 20     | 34       | 145    | 9002       | 0      |
| GET /graph/nearest                      | 20          | 1965.6     | 8      | 20       | 74     | 19654      | 0      |
| GET /traffic (central box)              | 10          | 50.2       | 190    | 285      | 360    | 502        | 0      |
| POST /route A*, same trip (cached)      | 10          | 39.8       | 226    | 612      | 834    | 398        | 0      |
| POST /route A*, random trips            | 10          | 39.2       | 216    | 711      | 785    | 392        | 0      |
| POST /route/compare, same trip (cached) | 5           | 9.2        | 496    | 950      | 1081   | 92         | 0      |
| POST /route/compare, random trips       | 5           | 6.7        | 646    | 1813     | 1991   | 67         | 0      |

While random comparisons ran, a `/graph/nearest` request (normally a few milliseconds) waited up
to **541 ms**.

### With `--max-old-space-size=300` (for a 512 MB instance)

Run on 2026-12-01: 4 logical CPUs (Intel(R) Core(TM) i7-6600U CPU @ 2.60GHz), Node v24.16.0, API and database on the same machine, 10 s per scenario.

| Scenario                                | Connections | Requests/s | p50 ms | p97.5 ms | Max ms | Successful | Failed |
| --------------------------------------- | ----------- | ---------- | ------ | -------- | ------ | ---------- | ------ |
| GET /health                             | 20          | 733.4      | 24     | 53       | 192    | 7334       | 0      |
| GET /graph/nearest                      | 20          | 999.7      | 15     | 64       | 147    | 9997       | 0      |
| GET /traffic (central box)              | 10          | 45.4       | 195    | 444      | 666    | 454        | 0      |
| POST /route A*, same trip (cached)      | 10          | 12.3       | 806    | 1058     | 1248   | 123        | 0      |
| POST /route A*, random trips            | 10          | 14.1       | 663    | 1132     | 1414   | 141        | 0      |
| POST /route/compare, same trip (cached) | 5           | 2.8        | 1428   | 2181     | 2181   | 28         | 0      |
| POST /route/compare, random trips       | 5           | 3.0        | 1454   | 2872     | 2872   | 30         | 0      |

While random comparisons ran, a `/graph/nearest` request (normally a few milliseconds) waited up
to **1427 ms**.

No request failed in either run.

## What this means

- **Reading is cheap:** hundreds to thousands of nearest-node and health requests a second.
- **Routing is the limit:** tens of single routes and under ten comparisons a second on this
  machine without a memory limit.
- **The memory limit is expensive:** with it, routing throughput fell to about a third, as
  Node spends time freeing memory. A larger instance is better than a tight limit.
- **Searches block everything else.** They run on Node's main thread, so while comparisons
  ran, a trivial request waited hundreds of milliseconds, and over a second with the limit.
  The rate limit on comparisons reduces the risk; worker threads would remove it.
- **Traffic overlay requests** (about 200 ms under load) mostly serialise road geometry.

Possible improvements, not implemented: run searches in worker threads; store explored nodes
compactly (for example as compressed binary) or only when an animation is requested.
