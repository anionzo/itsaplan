# Fork architecture — how we inject our code (verified against source)

The key facts that shape everything:

1. **Every seam installer is lazy, process-global mutable state** — read at request
   time, not init. Call order barely matters; they must run before the first request.
   Nothing in CE production code calls them — they exist purely as fork seams.
2. **Elysia instances are mutable**: `.use()` on `planner` from outside registers routes
   at runtime. They are missing from `type App` (Eden inference) — acceptable: the web
   app uses its own hand-written fetch client, not Eden. Only api tests consume `type App`.
3. **Tests import `app` from `app.ts`, never `index.ts`** — anything installed only in
   `index.ts` does not exist in tests.
4. `mountMcp(app)` at `app.ts:420-423` scans routes tagged `mcpTool()` — anything
   registered after that line never becomes an MCP tool.

## API: one fork-owned directory + one edited upstream line

```
apps/api/src/pro/index.ts     — calls every setX() installer, imports planner and
                                .use()s our route modules onto it
apps/api/src/pro/<feature>/   — route modules in the CE shape (index/model/service)
```

One added line in the import block of `apps/api/src/app.ts`:

```ts
import './pro';
```

ES module evaluation order guarantees our installers and route registrations complete
before the `new Elysia()` chain body executes — so routes merge into `planner` before
`.use(planner)` at line 418 and exist when `mountMcp` scans at line 423 (pro routes
tagged `mcpTool()` even become MCP tools).

`pro/index.ts` sketch:

```ts
import { setWorkspaceScim } from '@repo/auth';
import { setOwnedWorkspaceLimit } from '#shared/limits';
import { planner } from '../planner';
import { workspaceCreateRoutes } from './workspaces';

setWorkspaceScim(true);
setOwnedWorkspaceLimit(0);
planner.use(workspaceCreateRoutes);
```

Why not alternatives:
- Patching `.use()` lines into the planner chain: every added line is a merge-conflict
  candidate (upstream adds modules often). One import line in the import block merges
  cleanly.
- Wrapping `app` in a new Elysia: breaks mountMcp ordering and hook semantics. Not viable.

**Constraint — non-session routes**: SCIM and git-webhook routes are outside `planner`
because the planner's session guard would 401 them first. A feature needing bearer-style
auth (portal public endpoints, forms submission) cannot go on `planner` — plan for a
**second** one-line edit in app.ts: `mountProAppRoutes(app)` after composition, or
evaluate per feature whether the CSRF/trusted-origin rules permit session-less routes
inside planner. Open question, decide per feature.

**Test-suite caveat**: `import './pro'` makes installers run in CE's test suite —
upstream tests asserting CE defaults (workspace limit 1, workspace SCIM off) will fail.
Mitigation: gate installers on `NODE_ENV !== 'test'` in `pro/index.ts` and test pro
behavior in our own tests by calling installers explicitly (CE does exactly this, e.g.
`afterEach(() => setRunRefusal())`). Decide once, early — recommended: the NODE_ENV gate.

## Worker

`apps/worker/src/index.ts` is 4 lines; `start.ts` documents the seam: "A build that
registers import sources of its own does it before calling this." Edit index.ts to
import our `./pro` registrations before `startWorkers()` — a file upstream never edits.
Note: the worker never imports apps/api — shared pro logic must live in `packages/`.

## Web: `src/pro` + `CLOUD_UI_ENTRY`, not editing the stubs

- `@/cloud` is imported in 33 files. The alias resolves via tsconfig paths to
  `src/ce/index.ts` for tsc (always the stubs — a free interface-conformance check: our
  module must export the same names with compatible types or typecheck fails), and via
  `CLOUD_UI_ENTRY` env → turbopack resolveAlias at runtime — **works in `next dev` too**,
  read at server startup and needs a restart to change. Use `./src/pro/index.ts`; Turbopack
  treats a leading `/` as server-relative, not as a filesystem absolute path.
- Plan: create `apps/web/src/pro/index.ts` exporting the same 22 names — re-export CE
  stubs for whatever we don't override, so upstream additions are easy to adopt.
- Dev: `CLOUD_UI_ENTRY=./src/pro/index.ts bunx next dev`.
- Docker: one added `ENV CLOUD_UI_ENTRY=...` line in `apps/web/Dockerfile` before the
  build step (the Dockerfile does not set it — without this images build CE stubs).
- Do NOT edit `src/ce/*` in place: 23 files become conflict sources and upstream touches
  them when adding seams.
- Gotcha: consumers typecheck against stub prop types — overrides can only widen within
  what the stub types admit.

## Shared code placement

Logic shared between api and worker (spend accounting, schedule evaluation) must live in
`packages/` — the worker cannot import from apps/api. New workspace package candidate:
`packages/pro`. Remember the Dockerfile gotcha: a new workspace member needs its
`COPY packages/pro/package.json` line in **all four** Dockerfiles or Docker builds fail
while local dev passes.

## Migrations

`BUILD_MIGRATIONS_DIR` env — a folder of our own migrations applied after the core's.
Set it in `.env` and never patch `packages/db` schema files directly — patching upstream
schema is the worst conflict source imaginable. Verify exact mechanics of the folder
format before first use (open question — check packages/db/src/migrate.ts).

## Dev-gate commands (CI parity)

```bash
bun run format:check && bun run lint && bun run typecheck
bun run test          # needs test DB (below)
# single file while iterating:
cd apps/api && bun test --env-file=../../.env.test <path>
# full CI docker gate (slow, catches Dockerfile breakage):
docker compose -f docker-compose.test.yml build
docker compose -f docker-compose.test.yml run --rm api-test
docker compose -f docker-compose.test.yml down -v
```

Test DB one-time setup (done — see below):

```bash
cp .env.test.example .env.test   # DATABASE_URL port must be 5433
docker compose -f docker-compose.dev.yml exec -T postgres \
  psql -U itsaplan -d itsaplan -c 'CREATE DATABASE itsaplan_test'
bun run db:migrate:test          # re-run after every new migration; tests don't migrate
```

Gotchas: api suite runs `--parallel=5 --no-isolate` dropping/recreating per-worker DBs
— nothing may be connected to the test DB at suite start; never run two api suites at
once. `bunfig.toml` preload in apps/api installs test-time defaults (credential checks
answer "unknown", cheap scrypt) — our installers must not fight the preload.

## Dev server access over Tailscale (hard-won)

Next dev refuses non-localhost origins: pages render but never hydrate (clicks dead,
forms submit natively, no errors shown). Fix: `export DEV_ALLOWED_ORIGINS=<tailscale-ip>`
before `bunx next dev`. Symptom in log: Next prints the `allowedDevOrigins` hint.
