# All-in-One System

The All-in-One System: oRPC contract (`packages/contract`), NestJS ESM API (`apps/api`), BullMQ + LangGraph.js worker with durable Postgres checkpointer (`apps/worker` + `packages/domain-agent`), React + TanStack web app (`apps/web`), and OpenTelemetry + Pino telemetry exported to ClickStack (ClickHouse + HyperDX).

Architecture source of truth: [docs/architecture-design.md](docs/architecture-design.md).

## Run locally

Prerequisites: Node 26 (see `.nvmrc`), `pnpm` 12, and Docker with Compose.

1. **Configure environment**
   ```bash
   cp .env.example .env
   ```
2. **Install dependencies**
   ```bash
   pnpm install
   ```
3. **Start local infrastructure (Postgres 17, Redis 7, ClickStack)**
   ```bash
   pnpm infra:up
   ```
4. **Run database migrations**
   ```bash
   pnpm db:migrate
   ```
5. **Start API, worker, and web app together**
   ```bash
   pnpm dev
   ```

Once running, open the web UI at `http://127.0.0.1:4102` (or run `pnpm smoke` in a second terminal to verify both the approve/complete and cancel flows end to end).

## Local Ports

All ports are configured in `.env` (see `.env.example`) and never hard-coded.

| Service         | Env Var                | Default Local Port | URL / Endpoint                             |
| --------------- | ---------------------- | ------------------ | ------------------------------------------ |
| Web (Vite)      | `WEB_PORT`             | `4102`             | `http://127.0.0.1:4102`                    |
| API (NestJS)    | `API_PORT`             | `4101`             | `http://127.0.0.1:4101` (WS: `/ws`)        |
| Postgres 17     | `POSTGRES_PORT`        | `15432`            | `postgresql://app:app@127.0.0.1:15432/app` |
| Redis 7         | `REDIS_PORT`           | `16379`            | `redis://127.0.0.1:16379`                  |
| HyperDX UI      | `HYPERDX_UI_PORT`      | `18080`            | `http://127.0.0.1:18080`                   |
| ClickHouse HTTP | `CLICKHOUSE_HTTP_PORT` | `18123`            | `http://127.0.0.1:18123`                   |
| OTLP gRPC       | `OTLP_GRPC_PORT`       | `24317`            | `127.0.0.1:24317`                          |
| OTLP HTTP       | `OTLP_HTTP_PORT`       | `24318`            | `http://127.0.0.1:24318`                   |

## Useful Commands

```bash
pnpm verify       # static checks + UT + IT (typecheck, lint, script tests, structure, spec coverage, tests.lock, tests, build)
pnpm verify:e2e   # API e2e -> Playwright -> Storybook -> BackstopJS (builds packages first)
pnpm test:e2e:web # Playwright web e2e (real API, worker and web on isolation-slot ports)
pnpm test:visual  # build Storybook, then BackstopJS visual baselines (Docker required)
pnpm hooks:install # (re)install the pre-commit hook after cloning or editing its config
pnpm smoke        # HTTP-only E2E smoke test (approve -> completed, cancel -> cancelled)
pnpm infra:down   # stop aio-local Docker Compose containers
```

## CI (GitHub Actions)

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every pull request and on every push
to `develop` or `main`. The merge gate is `verify` plus
`e2e (API + Playwright + Storybook + BackstopJS)`:

| Job                                               | Runs                                                                                                    | Artifacts on failure                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `verify`                                          | `pnpm verify` (typecheck, lint, script/structure/spec/lock gates, UT, IT)                               | —                                         |
| `e2e API and Playwright (shard 1–3)`              | One third of Playwright per runner (`--shard`, `fail-fast: false`); shard 1 also runs the API e2e layer | Playwright report + traces, one per shard |
| `e2e Storybook and BackstopJS`                    | Storybook tests, then BackstopJS in the BackstopJS Docker image                                         | BackstopJS `html_report` and `ci_report`  |
| `e2e (API + Playwright + Storybook + BackstopJS)` | Nothing of its own: passes only if every job above it in the e2e layer passed, and links the reports    | —                                         |

The test jobs run Postgres 17 and Redis 7 as service containers on the same ports as `.env.example`
(`15432`, `16379`) with `DATABASE_URL` / `REDIS_URL` set for CI (`REDIS_URL` uses Redis db `8`), create
the `langgraph` schema (`docker/postgres/init.sql`) and run `pnpm db:migrate` before the gate. Node
comes from `.nvmrc` through `actions/setup-node` with the pnpm store cache; pnpm itself comes from the
root `packageManager` field via `pnpm/action-setup`. The web e2e layer runs on its own isolation slot
(ports 4301/4302, Redis db 9, `zz_ci_` throwaway databases). One concurrency group per ref cancels a
superseded run of the same branch.

## Web e2e (Playwright)

`apps/web/e2e/` holds the web e2e layer (docs/testing-guide.md §6): owner journeys driven by
Playwright against a real API, worker, and web app, with a throwaway Postgres database and an
isolated Redis database. Nothing about a server state transition is mocked, and the domain agent
answers through the deterministic fake model, so a run never calls a paid LLM.

1. **Install the browser once per machine** (Chromium is the only browser the suite uses):
   ```bash
   pnpm --filter @aio/web exec playwright install chromium   # add --with-deps on a fresh CI image
   ```
   From inside `apps/web` the same command is `pnpm exec playwright install chromium`.
2. **Start local infra and configure the database** (`pnpm infra:up`; `DATABASE_URL` in `.env` is
   used only to reach the Postgres server, never as the e2e database).
3. **Run the suite**:
   ```bash
   pnpm test:e2e:web          # from the repo root, or: pnpm --filter @aio/web test:e2e
   ```

`apps/web/playwright.config.ts` starts all three servers itself (`webServer`):

| Server | Port (env)            | Notes                                                                                                                                                                            |
| ------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API    | `E2E_API_PORT` (4301) | `e2e/support/start-api.ts` creates the `zz_<slot>_…` throwaway database, runs the Drizzle migrations, then boots NestJS on `API_PORT`. It drops the database when the API exits. |
| Worker | —                     | BullMQ worker; ready once it logs `worker ready`.                                                                                                                                |
| Web    | `E2E_WEB_PORT` (4302) | Vite dev server pointed at the API through `VITE_API_URL`.                                                                                                                       |

Isolation slot B by default: API 4301, web 4302, `REDIS_URL=redis://127.0.0.1:16379/9`, throwaway
databases named `zz_b_…`. A run follows the slot its coordinator assigned by exporting
`E2E_API_PORT`, `E2E_WEB_PORT`, `E2E_REDIS_URL` and `E2E_DB_PREFIX` (for example slot A:
`4201`, `4202`, `redis://127.0.0.1:16379/8`, `zz_a_`). `reuseExistingServer` is `false` in CI,
traces are recorded on the first retry, and the HTML report goes to the gitignored
`apps/web/playwright-report/`. The unit-test runner (Vitest) never collects `apps/web/e2e/`.

Tests seed their own data over the API through the `channelsApi` fixture
(`apps/web/e2e/support/fixtures.ts`), so each journey starts from a known state and asserts what
the API actually stored.

Every suite on a slot shares that slot's Redis database, so jobs a previous suite left queued would
be drained by this run's worker into this run's throwaway database. `e2e/support/start-api.ts`
(before it creates the database) and the Playwright `globalSetup`
(`e2e/support/global-setup.ts`) therefore obliterate every queue the app uses, and both refuse an
`E2E_REDIS_URL` that points at Redis db 0 — the owner's own `pnpm dev` stack (docs/testing-guide.md
§7).

`e2e/queue-isolation.spec.ts` checks what that clear left behind, so it reads the queue as a whole:
`playwright.config.ts` runs it in its own `queue-isolation` project (one worker) before the
`chromium` journeys, which list it in `dependencies`. The API e2e layer has the same arrangement in
`apps/api/vitest.e2e.config.ts` (project `queue-isolation`, `fileParallelism: false`, after the
parallel `e2e` project).

## Visual regression (BackstopJS)

`apps/web/visual/` holds the visual layer (docs/testing-guide.md §6). Scenarios are **generated**
from the built Storybook story index: every `type: 'story'` entry in
`apps/web/storybook-static/index.json` becomes one BackstopJS scenario pointing at
`iframe.html?id=<story-id>&viewMode=story`, captured at the `phone` (375×667) and `desktop`
(1440×900) viewports. Nothing hand-maintains a URL list, so every component state that has a story
is visually checked.

**Docker is required.** Runs go through `--docker`, using the `backstopjs/backstopjs` image pinned
to the installed BackstopJS version, so Chrome, fonts, and pixels are identical on macOS, Linux,
and CI. BackstopJS's default template uses `-it` (breaks in piped CI output) and the default bridge
network (where `127.0.0.1` is the container itself), so `visual/backstop.config.cjs` overrides
`dockerCommandTemplate` with `--network=host` and forwards the slot's `VISUAL_PORT`. On Docker
Desktop, where host networking is off by default, enable it or export
`BACKSTOP_DOCKER_TEMPLATE` with your own `docker run` template.

1. **Build Storybook and capture the current state** (the reference baselines live in
   `apps/web/visual/backstop_data/bitmaps_reference/` and are committed):
   ```bash
   pnpm --filter @aio/web build-storybook
   pnpm --filter @aio/web visual:reference
   ```
2. **Compare against the committed baselines**:
   ```bash
   pnpm test:visual                               # root: build-storybook, then visual:test
   pnpm --filter @aio/web visual:test              # if Storybook is already built
   ```
3. **Approve an intended change** (only in a deliberate, reviewable commit — `approve` promotes
   the previous run's captures to the baselines):
   ```bash
   pnpm --filter @aio/web visual:approve
   ```

`visual/run-backstop.mjs` serves `storybook-static/` on the isolation slot's `WEB_PORT + 50`
(`4152` by default, `4352` in slot B; override with `VISUAL_PORT`) for the duration of a capture,
then hands off to BackstopJS. The container reaches that server through the shared host network.
Only the baselines and the two config files are tracked in git; `bitmaps_test/`, `html_report/`,
`json_report/`, and `ci_report/` are gitignored.

## Deployment

`dev` (`aio-dev`, `127.0.0.1:4702`, branch `develop` → `https://d-yts.pinekin.dev`) and `stg`
(`aio-stg`, `127.0.0.1:4802`, branch `release/4.0`) run from one multi-stage Docker image per git
tree hash via `docker-compose.deploy.yml` and the pull-based `scripts/deploy/deploy.mjs` script
(driven by systemd user timers in `deploy/systemd/`). See [docs/deployment.md](docs/deployment.md)
for setup, rollback, logs, and data reset instructions.

## Troubleshooting

- **Port already in use**: Update the conflicting port in `.env` (and matching `DATABASE_URL` / `REDIS_URL` / `OTEL_EXPORTER_OTLP_ENDPOINT` / `API_URL` / `VITE_API_URL`) and re-run `pnpm infra:up`.
- **`pnpm db:migrate` fails to connect to Postgres**: Postgres may still be initializing right after `pnpm infra:up`. Wait a few seconds until `docker ps` shows `aio-local-postgres-1` as `(healthy)`, then re-run `pnpm db:migrate`.
- **No spans appearing in ClickHouse / HyperDX**:
  - Verify `OTEL_EXPORTER_OTLP_ENDPOINT` in `.env` matches `OTLP_HTTP_PORT` (default `http://127.0.0.1:24318`).
  - Wait ~5 seconds for the OTel batch processor to flush, then query ClickHouse:
    ```bash
    curl -sS "http://127.0.0.1:18123/?query=SELECT+ServiceName,count()+FROM+otel_traces+GROUP+BY+ServiceName"
    ```
- **Jobs stay in `queued` state**: Ensure the worker is running (`pnpm dev` starts `@aio/api`, `@aio/worker`, and `@aio/web` together) and `REDIS_URL` matches between `.env`, API, and worker.
- **Fresh local state**: Stop containers and remove only the `aio-local` volumes with `docker compose -f docker-compose.dev.yml down -v`, then re-run `pnpm infra:up && pnpm db:migrate`.
