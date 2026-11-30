# AGENTS.md

Instructions for coding agents and developers working in this repository.
Architecture source of truth: [docs/architecture-design.md](docs/architecture-design.md).
Specs and tests follow [docs/spec-standard.md](docs/spec-standard.md); `node scripts/spec-coverage.mjs` checks it and runs in `pnpm verify`.
Test layers, structure, TDD gates, and test doubles follow [docs/testing-guide.md](docs/testing-guide.md).

## Stack

- **Monorepo**: pnpm workspaces (`pnpm@12`) + Turborepo, TypeScript (strict), ESM everywhere (`"type": "module"`), Node 26 (`.nvmrc`).
- **Contract**: `packages/contract` (`@aio/contract`) — oRPC (`@orpc/contract`) + Zod; generates `openapi.json`.
- **Events**: `packages/agent-events` (`@aio/agent-events`) — typed `AgentEvent` discriminated union + BullMQ/Redis channel constants.
- **API**: `apps/api` (`@aio/api`) — NestJS + `@orpc/nest` (ESM), Drizzle ORM.
- **Worker**: `apps/worker` (`@aio/worker`) — BullMQ + LangGraph.js with Postgres checkpointer (`langgraph` schema).
- **Web**: `apps/web` (`@aio/web`) — React + Vite + TanStack Router + TanStack Query.
- **Local Infra** (`docker-compose.dev.yml`, project `aio-local`): Postgres 17, Redis 7 (`--appendonly yes --maxmemory-policy noeviction`), ClickStack all-in-one (ClickHouse + HyperDX + OTel Collector).
- **LLM**: Use a deterministic/fake chat model in local dev and tests. Never call a paid LLM provider.

## Layer Rules

Enforce these import boundaries strictly:

| Scope                                   | Rule                                                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo                                | `apps/*` may import `packages/*`, never the reverse.                                                                                                                |
| `packages/contract`                     | Imports **only** `zod` and `@orpc/*` (no other repo packages).                                                                                                      |
| `apps/api`                              | `interface` (controllers, oRPC handlers) -> `application` -> `domain`. `infrastructure` implements domain ports. `domain` imports no NestJS, DB, or LangChain code. |
| `apps/worker` / `packages/domain-agent` | Graph nodes call tools only through domain ports. Tools never import each other.                                                                                    |
| `apps/web`                              | `routes` -> `features` -> `shared`. A feature never imports another feature. Only `shared/api` imports the oRPC client.                                             |

## Local Ports

All ports come from `.env` (see `.env.example`) — **never hard-code ports** in application code.

| Service         | Env Var                | Default Local Port |
| --------------- | ---------------------- | ------------------ |
| Postgres 17     | `POSTGRES_PORT`        | `15432`            |
| Redis 7         | `REDIS_PORT`           | `16379`            |
| ClickHouse HTTP | `CLICKHOUSE_HTTP_PORT` | `18123`            |
| HyperDX UI      | `HYPERDX_UI_PORT`      | `18080`            |
| OTLP gRPC       | `OTLP_GRPC_PORT`       | `24317`            |
| OTLP HTTP       | `OTLP_HTTP_PORT`       | `24318`            |
| API (NestJS)    | `API_PORT`             | `4101`             |
| Web (Vite)      | `WEB_PORT`             | `4102`             |

## Running Locally

```bash
cp .env.example .env          # configure local ports and connection URLs
pnpm install                  # install workspace dependencies
pnpm infra:up                 # start Postgres, Redis, ClickStack (project: aio-local)
pnpm dev                      # start api, worker, and web via Turborepo
pnpm verify                   # static checks (typecheck, lint, spec:coverage, build) + UT + IT
pnpm verify:e2e               # API e2e + Playwright + Storybook tests + BackstopJS
pnpm infra:down               # stop local infra containers
```

## Test Layers & TDD Gates

Full rules live in [docs/testing-guide.md](docs/testing-guide.md) and [docs/spec-standard.md](docs/spec-standard.md):

- **Six layers**: **UT** (`<target>.test.ts` through doubles), **IT** (`<target>.pg.test.ts` against real Postgres/Redis, `WriteGate`/`interleave`, real `PostgresSaver`), **API e2e** (`apps/api/test/<area>.e2e-spec.ts`, booted Nest app + Supertest + throwaway DB), **Web e2e** (`apps/web/e2e/<journey>.spec.ts`, Playwright against real API/worker/web with fake model), **UI** (`<Component>.stories.tsx`, every state + `play` functions via Storybook Vitest addon), **Visual** (`apps/web/visual/`, BackstopJS from Storybook story index via Docker; baselines updated only via `backstop approve` in a deliberate commit).
- **TDD flow**: `spec → red` (failing tests in **every** layer the scenario's `Layers:` line declares) `→ green → verify` (all layers).
- **Gates**: both `pnpm verify` (static checks + UT + IT) and `pnpm verify:e2e` (API e2e + Playwright + Storybook tests + BackstopJS) must pass in green and verify; GitHub Actions CI runs both on every PR.
- **Naming & hygiene**: name tests after the target or behaviour (never `*.roundN.*` / `*.fixN.*`); one target maps to one test file per layer; titles start with scenario IDs; no stub-only assertions (`toBeTypeOf`, `toBeDefined`, `expect(true)`), no `skip`/`todo`/`only`; no scratch files in the worktree; Backstop output other than baselines is gitignored.

## Commit & Agent Rules

- **Conventional Commits** required (e.g., `feat(contract): add job approval procedure`), ending with a `Refs:` trailer (e.g., `Refs: SKEL` or `Refs: REQ-001`).
- **Never** use `--no-verify`, never force-push, never rewrite git history.
- **Path ownership**: only edit and `git add` files owned by your assigned task. If a change is needed outside your scope, ask the coordinator rather than editing directly.
- **Verification**: both `pnpm verify` and `pnpm verify:e2e` must pass before reporting completion on code tasks (docs-only tasks must pass `pnpm verify` / formatting checks as applicable).
- **Locked tests**: never edit `tests.lock` or any file it lists unless your task explicitly instructs you to.
- **PII rule**: raw prompts and tool outputs stay in Postgres, never in OTel spans or logs (spans carry IDs, sizes, token counts, and hashes).
- **Docker hygiene**: never stop or remove Docker containers outside the `aio-local` compose project.
