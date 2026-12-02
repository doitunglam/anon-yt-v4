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
- **Web**: `apps/web` (`@aio/web`) — React 19 + Vite + TanStack Router + TanStack Query + Mantine UI (`@mantine/core` 9.x, `@mantine/hooks`, `@mantine/notifications`, `@mantine/form`, `@tabler/icons-react`).
- **Mantine docs for agents**: `mantine` MCP server (`@mantine/mcp-server@9.8.3`) + official skills `mantine-form` / `mantine-custom-components` / `mantine-combobox`.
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

## UI Rules

All `apps/web` work follows [docs/ui-guide.md](docs/ui-guide.md) and passes [docs/ui-checklist.md](docs/ui-checklist.md):

1. **[RULE-mantine-only]** Use stock Mantine UI components (`@mantine/core`, `@mantine/notifications`) and `@tabler/icons-react`; never hand-roll CSS primitives or global CSS classes (see `[RULE-mantine-full]`).
2. **[RULE-theme-tokens]** All colours, typography, spacing, radius, and default props come from `apps/web/src/shared/ui/theme.ts` and Mantine CSS variables; never hard-code hex/rgb colours in components or CSS modules.
3. **[RULE-responsive]** Mobile-first using Mantine breakpoints (`xs`..`xl`), `AppShell` with `Burger` below `sm`, 1-column stacked forms below `sm`, `Modal` `fullScreen` below `sm`, ≥ 44px mobile touch targets, and zero horizontal scroll at `320px`.
4. **[RULE-no-explainer]** Labels name things; never add helper or explainer sentences in the UI (`docs/ui-guide.md`).
5. **[RULE-one-view]** Main, overview, and entity detail pages show scannable summary cards (≤ 1 viewport tall); detailed editors, entity edits, and forms open in a height-constrained `Modal` overlay on that page (no inline edit zones).
6. **[RULE-layers]** Assign secondary content by layer map (`Tooltip` = icon-button label, `HoverCard` = read-only preview/full truncated text, `Popover` = interactive/structured detail, `Collapse` = lists > 3 items with `"Show N more"`, `Menu` = > 3 secondary/overflow actions, `Tabs` = aspect switcher inside card/modal, `Timeline` = ordered pipelines, `Modal` = detailed/entity editor or form `fullScreen` below `sm`, `Drawer` = non-modal side list/log); max 2 layers deep, one `Modal` at a time unless `Modal.Stack`, every hover layer has a focus/tap equivalent, and destructive actions confirm in place (button over button), never in a `Modal`.
7. **[RULE-hover-feedback]** Every clickable answers the pointer with `cursor: pointer`, a theme-token hover state (`@mixin hover` / `--mantine-color-default-hover`), a pressed (`:active`) state, and a visible `:focus-visible` ring; clickable cards, badges, and icon actions use shared components (`ClickableCard`, `BadgeButton`, `IconAction`), never per-page CSS.
8. **[RULE-action-toast]** Every async mutation runs through `useActionToast` (`@mantine/notifications`), showing an immediate pending toast that settles to success or persistent error (`REQ-channel-015`).
9. **[RULE-ux-checklist]** Every page or component change must be verified on the rendered page against [docs/ui-checklist.md](docs/ui-checklist.md) before completion; any failed ⛔ item blocks approval.
10. **[RULE-color-scheme]** Light and dark are both first-class: Mantine owns the scheme (`defaultColorScheme="auto"` + a header toggle, persisted); no CSS sets `color-scheme`, a body/surface/text colour or any hex/rgb/hsl/named colour — use Mantine CSS variables (`--mantine-color-body`, `--mantine-color-text`, `--mantine-color-dimmed`, `--mantine-color-default-border`, `--mantine-color-<c>-light`, `light-dark()`); every page/story is checked in both schemes.
11. **[RULE-mantine-full]** Use the whole Mantine toolkit before hand-rolling anything (`@mantine/form` `useForm` / `createFormContext` with `<form onSubmit={form.onSubmit(...)}>`, `@mantine/hooks` like `useDisclosure`/`useMediaQuery`/`useDebouncedValue`/`useListState`, Mantine layout/typography/interactive components with no raw `div/span/p/button/input/textarea/select/ul/ol/li/table/h1-6/a`, style props and Styles API / `*.module.css` with no inline `style={{}}`, and `factory`/`polymorphicFactory` + `useProps`/`useStyles` + `Component.extend` for shared components, keeping registered element identities unchanged; see `docs/ui-guide.md`).
12. **[RULE-entity-header]** Every entity detail page starts with one `EntityHeader` (`Title`, type badge, one derived `EntityStatusBadge`, and entity actions: `Edit <entity>` → `Modal`, `Delete <entity>` → in-place confirm, overflow → `Menu`), and entity list cards reuse the same `EntityStatusBadge` and shared status→colour map.
13. **[RULE-activity-zone]** Live production work (running, queued, waiting-for-you, or failed, with task name, step, and recovery action; absorbs `RULE-steps-shown`) shows in a zone directly under the entity header and is not rendered when nothing is running or waiting.
14. **[RULE-pipeline-steps]** Ordered pipelines render as a vertical Mantine `Timeline` (Tabler bullet icon per step, step name and step controls in the item header, never a numbered list), with `@hello-pangea/dnd` drag-and-drop (`IconGripVertical` drag handle, keyboard Space/arrows, and `Move up`/`Move down` in a row `Menu`) that saves via CAS and rolls back to server order on error.
15. **[RULE-type-presets]** Every typed entity seeds its configuration and custom fields from a per-type preset on create, and the custom-fields editor offers `Add preset fields` to restore or add missing preset definitions by key without duplicating existing ones.
16. **[RULE-edit-in-modal]** Entity properties are shown read-only on the detail page and edited only in a `Modal` (`fullScreen` below `sm`) opened from the header `Edit <entity>` button (never an inline edit zone), confirming in place before discarding a dirty draft on close.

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
