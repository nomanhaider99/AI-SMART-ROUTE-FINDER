# CLAUDE.md

Smart Traffic Route Finder: a production-ready web app that finds routes on a real Karachi road network using AI search algorithms, with simulated traffic and road closures. University project (AI Theory + AI Lab).

**`PLAN.md` is the source of truth.** This file only summarizes it. If the two disagree, follow `PLAN.md` and point out the mismatch.

## Workflow rules

- **Update the `PLAN.md` checklist (section 12) at the end of every phase.**
- Definition of Done for every phase (PLAN.md section 9): typecheck, lint and tests pass; no secrets committed; `.env.example` updated; README and the PLAN checklist updated; changes committed with a clear message.
- Work one phase at a time. Each phase has a "Done when" condition in PLAN.md section 8.

## Problem Formulation (graded deliverable)

PLAN.md section 1A is a **graded AI-theory deliverable**. It is shown in the app and reproduced in `docs/REPORT.md`.

- Keep the **cost function, heuristic and goal test** in `packages/routing-core` consistent with section 1A (see also section 4).
- **If code ever diverges from 1A, tell the user.** This includes divergence found in existing code or forced by a design choice. Do not silently change either the code or section 1A to make them match.

Summary:

- **State:** a road intersection node (including dead ends and road-attribute changes). **Initial state:** the start node.
- **Actions:** drive an outgoing directed edge. **Transition:** move to that edge's destination node.
- **Goal test:** current node equals destination node, checked on expansion in every algorithm.
- **Path cost:** sum of edge costs. "Fastest": `length_m / (speed_limit_kmh / 3.6) * congestion_multiplier * incident_multiplier`, in seconds. "Shortest": `length_m`. Closed edges are excluded.
- **Heuristic:** time mode: Haversine distance to goal / max network speed (units must match: m and m/s). Distance mode: Haversine distance. It must stay consistent: `length_m` >= Haversine distance between the edge's ends, no speed above the max used in `h`, no multiplier below 1.0.
- **Solution:** a sequence of edges from start to goal; optimal if its cost is minimal.
- PEAS and environment properties: see PLAN.md section 1A.

## Stack

- TypeScript everywhere; monorepo with workspaces
- Web: Next.js (App Router), Tailwind, shadcn/ui, Leaflet + react-leaflet, OpenStreetMap tiles
- API: Express, Zod, REST under `/api/v1`
- DB: PostgreSQL (Docker locally, Neon hosted), Drizzle ORM + drizzle-kit migrations
- Road data: OpenStreetMap through the Overpass API, imported by script
- Auth: email/password, JWT in an httpOnly cookie, roles `user` and `admin`
- Tests: Vitest (unit), Supertest (API), Playwright (e2e); autocannon for load tests
- Observability: pino with request IDs; OpenTelemetry spans (console locally, OTLP in production)
- Infra: Docker Compose for the local database only, GitHub Actions; Vercel (web), Render/Railway/Fly (API, built natively), Neon (DB)

## Folder layout

The repo root is this directory.

```
apps/web/               Next.js frontend
apps/api/               Express backend
packages/routing-core/  Pure TS: graph, algorithms, heuristics, instrumentation
packages/shared/        Zod schemas and shared types
scripts/                import-osm.ts, seed.ts
docker-compose.yml
PLAN.md
CLAUDE.md
README.md
```

Also: `apps/api/src/db/` holds the Drizzle schema (migrations in `apps/api/drizzle/`); `scripts/lib/` holds the pure, tested import logic.

## Commands

Run from the repo root. Setup steps are in README.md.

| Task | Command |
|---|---|
| Install | `npm install` |
| Start local Postgres (port 5433) | `docker compose up -d` |
| Run migrations | `npm run db:migrate` |
| Generate a migration | `npm run db:generate` |
| Import road data | `npm run import:osm` (`-- --refresh`, `-- --force`) |
| Import search places | `npm run import:places` (`-- --refresh`); restart the API after |
| Seed | `npm run seed` (needs `ADMIN_PASSWORD` in `.env`) |
| Run API and web (dev) | `npm run dev` |
| Test | `npm test` |
| Coverage (routing-core, fails below 90%) | `npm run test:coverage` |
| Database integration tests (needs Postgres) | `npm run test:integration` |
| Lint | `npm run lint` (fix formatting: `npm run format`) |
| Typecheck | `npm run typecheck` |
| End-to-end tests (needs Postgres) | `npm run test:e2e` (first time: `npx playwright install chromium`) |
| Production build, then start | `npm run build`; `npm run start:api`, `npm run start:web` (set `NODE_ENV=production`) |
| Regenerate API description | `npm run openapi` (a test fails if `docs/openapi.json` is out of date) |
| Index check, load test, report experiment | `npm run perf:explain`, `npm run perf:load`, `npm run experiment` |

TypeScript is pinned to 6.0.x because `typescript-eslint` does not support newer versions yet.

Where the section 1A pieces live (`packages/routing-core/src/`): cost in `cost.ts`, heuristic in `heuristic.ts`, goal test in `search/engine.ts`, edge-length check in `graph.ts`.

Congestion level multipliers are in `routing-core/src/congestion.ts`. Traffic and incidents are layered per query (`apps/api/src/routing/live-conditions.ts`); never write them into the cached graph.

Web app: pages in `apps/web/src/app`, UI in `src/components`, testable logic in `src/lib`; `src/components/ui` is generated by shadcn. Design tokens are in `src/app/globals.css` (Overpass font, road-sign blue, lane-marking yellow); map colours in `src/components/map/palette.ts`. The section 1A text shown in the app lives in `packages/shared/src/problem-formulation.ts`; a test fails if it differs from PLAN.md.

Phase 5 notes: security and rate limits are in `apps/api/src/http/` (client addresses come from `client-address.ts`; never trust `X-Forwarded-For` from browsers; the web proxy strips it in `apps/web/src/proxy.ts`). Tracing is in `apps/api/src/observability/`. Docs live in `docs/` (REPORT, DEPLOYMENT, PERFORMANCE, openapi.json); `docs/REPORT.md` copies section 1A and a test keeps it identical, so edit PLAN.md and the report together. The API has no Docker images: it is bundled by `apps/api/build.mjs`.

Restart the API after `npm run import:osm`: it caches the graph, and an import changes ids.

## Coding conventions

- **Strict TypeScript. No `any`.** For unknown input, use `unknown` and narrow it.
- **Zod at every API boundary:** validate all inputs (body, query, params). Shared schemas live in `packages/shared`.
- API errors always have the shape `{ error: { code, message } }`.
- **`routing-core` stays pure with no I/O:** no database, network, filesystem, environment access, logging or framework imports. Callers pass data in. Tracing and persistence belong in `apps/api`.
- `routing-core` is fully unit-tested (coverage gate above 90% in Phase 5).
- All algorithms implement the common `search(graph, startId, goalId, opts)` interface (PLAN.md section 7).
- Search requirements: custom binary-heap priority queue, deterministic tie-breaking, closed set, iterative (non-recursive) DFS, blocked edges excluded.
- Algorithms never query the DB during a search; they run on the in-memory graph.
- No secrets in the repo. Configuration comes from env vars, documented in `.env.example`.

## Graphify (optional dev aid)

Graphify is not part of the product.

- If the user has installed it, use `/graphify` queries to navigate the codebase.
- **Never add it to the app's dependencies or deployment** (no `package.json`, Dockerfile, CI or runtime reference).
- Keep `graphify-out/` in `.gitignore`.
