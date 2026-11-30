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
- Tests: Vitest (unit), Supertest (API), Playwright (e2e)
- Observability: pino with request IDs; OpenTelemetry (Phase 5)
- Infra: Docker Compose, GitHub Actions; Vercel (web), Render/Railway/Fly (API), Neon (DB)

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
| Seed | `npm run seed` (needs `ADMIN_PASSWORD` in `.env`) |
| Run API and web (dev) | `npm run dev` |
| Test | `npm test` |
| Coverage (routing-core, fails below 90%) | `npm run test:coverage` |
| Database integration tests (needs Postgres) | `npm run test:integration` |
| Lint | `npm run lint` (fix formatting: `npm run format`) |
| Typecheck | `npm run typecheck` |
| Build web | `npm run build -w @trf/web` (not yet verified; API build comes in Phase 5) |

TypeScript is pinned to 6.0.x because `typescript-eslint` does not support newer versions yet.

Where the section 1A pieces live (`packages/routing-core/src/`): cost in `cost.ts`, heuristic in `heuristic.ts`, goal test in `search/engine.ts`, edge-length check in `graph.ts`.

Congestion level multipliers are in `routing-core/src/congestion.ts`. Traffic and incidents are layered per query (`apps/api/src/routing/live-conditions.ts`); never write them into the cached graph.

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
