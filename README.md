# All-in-One System (Walking Skeleton)

Local walking skeleton of the All-in-One System: oRPC contract (`packages/contract`), NestJS ESM API (`apps/api`), BullMQ + LangGraph.js worker with durable Postgres checkpointer (`apps/worker` + `packages/domain-agent`), React + TanStack web app (`apps/web`), and OpenTelemetry + Pino telemetry exported to ClickStack (ClickHouse + HyperDX).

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

| Service         | Env Var                | Default Local Port | URL / Endpoint |
| --------------- | ---------------------- | ------------------ | -------------- |
| Web (Vite)      | `WEB_PORT`             | `4102`             | `http://127.0.0.1:4102` |
| API (NestJS)    | `API_PORT`             | `4101`             | `http://127.0.0.1:4101` (WS: `/ws`) |
| Postgres 17     | `POSTGRES_PORT`        | `15432`            | `postgresql://app:app@127.0.0.1:15432/app` |
| Redis 7         | `REDIS_PORT`           | `16379`            | `redis://127.0.0.1:16379` |
| HyperDX UI      | `HYPERDX_UI_PORT`      | `18080`            | `http://127.0.0.1:18080` |
| ClickHouse HTTP | `CLICKHOUSE_HTTP_PORT` | `18123`            | `http://127.0.0.1:18123` |
| OTLP gRPC       | `OTLP_GRPC_PORT`       | `24317`            | `127.0.0.1:24317` |
| OTLP HTTP       | `OTLP_HTTP_PORT`       | `24318`            | `http://127.0.0.1:24318` |

## Useful Commands

```bash
pnpm verify       # typecheck + unit tests + build across all workspaces
pnpm smoke        # HTTP-only E2E smoke test (approve -> completed, cancel -> cancelled)
pnpm infra:down   # stop aio-local Docker Compose containers
```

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
