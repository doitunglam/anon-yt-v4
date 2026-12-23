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
- **Web**: `apps/web` (`@aio/web`) — React 19 + Vite + TanStack Router + TanStack Query + Mantine UI (`@mantine/core` 9.x, `@mantine/hooks`, `@mantine/notifications`, `@mantine/form`, `@phosphor-icons/react`).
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

Boundary rules are enforced by `dependency-cruiser` in `pnpm verify`, never by review alone, and also enforce:

- **No circular imports** anywhere (for example, a form module and the component it renders never import each other; shared types move to a third module).
- **`apps/api` composition root:** `apps/api/src/{main,app.module,config,telemetry}.ts` sit at the `src/` root and are the only files that wire `infrastructure` into `interface`. `interface/` never imports `infrastructure/`; `infrastructure/` holds only domain-port adapters (a concern gets its own folder once it has ≥ 2 files).
- **Domain logic lives in `domain/`:** compare-and-set equality, merge/patch rules, review-state transitions, and slug/normalisation rules are pure domain functions. Adapters (`drizzle-*.repository.ts`) and test doubles (`src/test/in-memory-*.ts`) call them; they never re-implement them, and port types are declared once, in `domain/`.
- **One owner per cross-app concern:** code needed by both `apps/api` and `apps/worker` (queue payload schemas, Redis connection parsing, event-payload extraction, run statuses, telemetry bootstrap) lives in a `packages/*` module (`@aio/agent-events`, `@aio/contract`) and is imported, never copied. Queue payloads are Zod-validated at both ends.
- **Rules the server enforces live once:** logic the web must mirror (slugs, limits, labels the API already returns) is imported from `@aio/contract` or read from the API response, never re-implemented in `apps/web`.
- **Database schema has one owner:** tables are defined in Drizzle `schema.ts` + migrations; no runtime `CREATE TABLE` / raw DDL in app code.

## Reuse Before You Write

Agents reinvent helpers they cannot see. Before adding any helper, hook, component, query key, or error wrapper, read the catalog and reuse or extend what exists:

- **Catalog:** [apps/web/src/shared/README.md](apps/web/src/shared/README.md) lists every export of `shared/ui` and `shared/api`; backend/worker shared conventions are listed below. A new shared export updates the catalog in the same commit.
- **[RULE-orpc-query]** Server state in `apps/web` goes through `@orpc/tanstack-query`: `orpc.<router>.<proc>.queryOptions()` / `.mutationOptions()` for queries and mutations and `.key()` for invalidation. Never call `client.*` from a feature or route, and never write a string query key (`['channels', id]`).
- **[RULE-single-writer]** Every write to an entity goes through that entity's feature write hook (for a channel: `useChannelWrites`), which owns the single in-flight write and rollback (`REQ-channel-018`). No component or hook calls a mutation, `queryClient.setQueryData`, or `invalidateQueries` for that entity on its own.
- **[RULE-extend-shared]** When a shared helper almost fits, add an option to it (for example `useActionToast({ quietError })`) instead of re-implementing it beside your feature. `EditorModal` owns responsive drawer placement; pages never repeat a breakpoint literal (`useMediaQuery('(max-width: …)')`) — use `theme.breakpoints`.
- **No hard-coded config in app code:** no port, host, or URL fallback (`'http://localhost:4101'`); read it from env through one config module (`loadConfig()`, Zod-validated, in both `apps/api` and `apps/worker`). No `process.env` reads outside config modules, and no import-time side effects (`dotenv.config()` / `initTelemetry()` run from `main.ts`).
- **Backend errors:** oRPC handlers do not wrap each method in `try/catch { rethrowAsOrpcError() }`; one `onError` interceptor in `ORPCModule.forRoot` (and the WS `RPCHandler`) maps domain errors.
- **Platform first:** prefer standard and installed APIs over hand-rolled ones (`node:util` `isDeepStrictEqual`, Zod for env/payload parsing, Pino `logger` — never `console.log` in app code).
- **File size:** a production module over ~400 lines, or one mixing more than one concern (state + data access + view), is split by concern before it grows further. A feature folder whose files keep growing is a refactor task, not a place to append.

## Source layout

Feature roots contain only `index.ts` and the groups they need:

```text
features/<feature>/
  index.ts
  page/<Page>/           # page, skeleton, tests and stories
  components/<Unit>/     # component and its helpers, CSS, tests and stories
  modals/  hooks/  model/  stories/
```

For channel detail, components include `AttributeTable`, `OutputPlanCard` (including `OutputRow`), `SeriesEpisodeFieldsCard` and `ActivityZone`; modals include `AddOutputModal`, `EditChannelModal` and `EditFieldsModal`. Hooks include `useChannelWrites`, `useOutputPlanReorder` and `usePresetFields`; React-free logic belongs in `model/`. Page-level visual stories live in `stories/`.

Shared UI is grouped by role, with `shared/ui/index.ts` as the only feature import path:

```text
shared/ui/
  index.ts               # barrel imported by features
  primitives/            # ActorChip, BadgeButton, CategoryText, ClickableCard, IconAction, InfoTip
  status/                # StatusBadge, EntityStatusBadge
  feedback/              # ToastProvider, ToastSlot, ToastStatus stories, useActionToast
  overlays/              # EditorModal, EntityHeader
  theme/                 # theme.ts, theme.module.css, theme.test.ts, ColorSchemeToggle
  lib/                   # plural, test-ids, formatTimestamp
```

A component or hook with companion files has a unit folder with an `index.ts`; outside imports use that index. Standalone helpers remain flat in their group. Tests and component stories live beside their target; page-level visual stories live in the feature's `stories/`.

Backend support belongs in `apps/api/src/testing/` for in-memory doubles and `apps/api/test/{e2e,support}/` for API e2e tests and support. Worker run and startup code lives in `apps/worker/src/{run,bootstrap}/`.

## UI Rules

All `apps/web` work follows [docs/ui-guide.md](docs/ui-guide.md) and passes [docs/ui-checklist.md](docs/ui-checklist.md):

1. **[RULE-mantine-only]** Use stock Mantine UI components (`@mantine/core`, `@mantine/notifications`) and Phosphor icons (`@phosphor-icons/react`, `RULE-icons`); never hand-roll CSS primitives or global CSS classes (see `[RULE-mantine-full]`).
2. **[RULE-theme-tokens]** All colours, typography, spacing, radius, and default props come from `apps/web/src/shared/ui/theme/theme.ts` and Mantine CSS variables; never hard-code hex/rgb colours in components or CSS modules.
3. **[RULE-responsive]** Mobile-first using Mantine breakpoints (`xs`..`xl`, read from `theme.breakpoints`, never a literal), `AppShell` with `Burger` below `sm`, 1-column stacked forms below `sm`, a bottom-sheet editor drawer below `sm` (owned by `EditorModal`), ≥ 44px mobile touch targets, and zero horizontal scroll at `320px`.
4. **[RULE-no-explainer]** Never add helper or explainer paragraphs in the page flow; labels name things, and controls whose effect is not obvious follow `[RULE-explain]` (`docs/ui-guide.md` §1.6, §12.5).
5. **[RULE-one-view]** Main, overview, and entity detail pages show scannable summary cards (≤ 1 viewport tall); detailed editors, entity edits, and forms open in a height-constrained `Drawer` overlay on that page (no inline edit zones).
6. **[RULE-layers]** Use `(i)` click/tap/Enter triggers for short explanations in a `Popover` and long explanations in a `Drawer`; expose truncated content through click-to-expand with a fade cue or an `(i)` trigger. Use `Menu` for overflow/row actions with three or more items (`RULE-row-actions`), `Tabs` for aspects, `Timeline` for pipelines and `Drawer` for editors. No layer opens on casual hover; max 2 layers deep, one editor drawer at a time; reserve `Modal` for a short blocking decision, and destructive actions confirm in place.
7. **[RULE-hover-feedback]** Every clickable answers the pointer with `cursor: pointer`, a theme-token hover state (`@mixin hover` / `--mantine-color-default-hover`), a pressed (`:active`) state, and a visible `:focus-visible` ring; clickable cards, status pills, actor toggles, info triggers, and icon actions use shared components (`ClickableCard`, `BadgeButton`, `ActorChip`, `InfoTip`, `IconAction`), never per-page CSS.
8. **[RULE-action-toast]** Every async mutation in every feature (channels and jobs alike) runs through `useActionToast` (`@mantine/notifications`) — extend it with an option rather than re-implementing it, showing an immediate pending toast that settles to domain consequence success copy (`[RULE-explain]`) or persistent error (`REQ-channel-015`).
9. **[RULE-ux-checklist]** Every page or component change must be verified on the rendered page against [docs/ui-checklist.md](docs/ui-checklist.md) before completion; any failed ⛔ item blocks approval.
10. **[RULE-color-scheme]** Light and dark are both first-class: Mantine owns the scheme (`defaultColorScheme="auto"` + a header toggle, persisted); no CSS sets `color-scheme`, a body/surface/text colour or any hex/rgb/hsl/named colour — use Mantine CSS variables (`--mantine-color-body`, `--mantine-color-text`, `--mantine-color-dimmed`, `--mantine-color-default-border`, `--mantine-color-<c>-light`, `light-dark()`); every page/story is checked in both schemes.
11. **[RULE-mantine-full]** Use the whole Mantine toolkit before hand-rolling anything (`@mantine/form` `useForm` / `createFormContext` with `<form onSubmit={form.onSubmit(...)}>`, `@mantine/hooks` like `useDisclosure`/`useMediaQuery`/`useDebouncedValue`/`useListState`, Mantine layout/typography/interactive components with no raw `div/span/p/button/input/textarea/select/ul/ol/li/table/h1-6/a`, style props and Styles API / `*.module.css` with no inline `style={{}}`, and `factory`/`polymorphicFactory` + `useProps`/`useStyles` + `Component.extend` for shared components, keeping registered element identities unchanged; see `docs/ui-guide.md`).
12. **[RULE-entity-header]** Every entity detail page starts with one profile `EntityHeader` (avatar tile, dot-form `EntityStatusBadge`, category/meta line, description, entity-level custom fields, visible `Edit <entity>` → `Drawer`, and one inline trash `Delete <entity>…` icon for in-place delete confirmation). On a channel route the switcher displays the channel name and the page owns a visually hidden channel-name `h1`; the shell header has no `h1`. Entity list cards reuse the dot-form status and shared status→colour map.
13. **[RULE-activity-zone]** Live production work (running, queued, waiting-for-you, or failed, with task name, step, and recovery action; absorbs `RULE-steps-shown`) shows in a zone directly under the entity header and is not rendered when nothing is running or waiting.
14. **[RULE-pipeline-steps]** Ordered pipelines render as a vertical Mantine `Timeline` (32px Phosphor bullet sharing the step title's line box, one `Switch` in a bottom gate row per step (`D17`), never a numbered list), with shared-grid rows (`grip · kind icon · name · kind text · actor chip · edit + remove icons`), `@hello-pangea/dnd` drag-and-drop (`DotsSixVerticalIcon` drag handle, keyboard Space/arrows) that saves via CAS and rolls back to server order on error.
15. **[RULE-type-presets]** Every typed entity seeds its configuration and custom fields from a per-type preset on create, and each attribute-table editor offers one-click preset suggestion chips under the table to add or restore missing preset definitions by key without duplicating existing ones.
16. **[RULE-edit-in-modal]** Entity properties and entity-level custom fields are shown read-only in the profile header (`Not set · Add value` opens `Edit <entity>` focused on that row) and edited only in a `Drawer` opened from the header `Edit <entity>` button (never an inline edit zone on the page), confirming in place (`Discard changes` / `Keep editing`) before discarding a dirty draft on close.
17. **[RULE-taste]** Follow the "Studio desk" aesthetic (`docs/ui-guide.md` §12.1): cool paper / raised graphite surfaces, one cobalt accent (`primaryColor: 'cobalt'`), self-hosted Bricolage Grotesque + Instrument Sans + JetBrains Mono, soft radius family, subject details as content, and zero slop patterns (no grey pill soup, all-caps micro-badges, resting card shadows, decorative gradients, or ≥ 3 icon buttons per row).
18. **[RULE-align]** One grid per list and one line box per icon (`docs/ui-guide.md` §12.2): every icon centres vertically on its label's line box, Timeline bullets share the step title's 32px line box, repeated rows share one CSS grid column template, and card children share the card's inner edges with no ad-hoc indents.
19. **[RULE-entity-profile]** Identity lives at the top (`docs/ui-guide.md` §12.3): the profile renders the avatar tile, status pill, category/meta line, description, and every entity-level custom field with its value (or `Not set · Add value` opening the editor focused on that row) and `(i)` field-description trigger. The header switcher displays the channel name; the page owns a visually hidden channel-name `h1`.
20. **[RULE-attribute-table]** Edit key–value collections inline as a structured attribute table inside an edit `Drawer` (`docs/ui-guide.md` §12.3): `grip · Name · Description · Value` (or `Asked when · Filled by`) `· row actions`. At rest every cell is one line (ellipsis only when it overflows; no fade, no expand control); clicking or focusing a row puts it in edit mode: it expands to full wrapping content, cells align to the top, and kind + mono key show. Reorder by drag (`RULE-reorder`); row actions follow `RULE-row-actions` (`Duplicate`, soft `Remove` with inline `Undo`). `+ Add field` last row, `Enter`-to-add on the last value cell, changed-row accent edge, preset suggestion chips underneath, stacked rows below `sm`. Reuse this table for editable check rows with `Add check`.
21. **[RULE-explain]** Explain an unclear effect through an effect-naming label, sentence control, `(i)` click/tap/Enter `Popover` for short text or `Drawer` for longer text, and a short success toast. Explain each concept in one place only; no helper paragraphs in page flow and no hover explanation.
22. **[RULE-token-forms]** Status = dot + word pill, category = Phosphor icon + plain dimmed text, actor = `RobotIcon` / `UserIcon` only with an accessible `Agent` / `You` name, gate = one review `Switch` per step, and key = mono `Code` in the expanded editor. Production-plan explanations and legend live together in its info Drawer.
23. **[RULE-hover-colour-only]** Clickables and status pills change only foreground, background or border colour on hover; no hover transition, animation, transform or shadow change. An independently pulsing production dot is unaffected.
24. **[RULE-fade-clamp]** Long text and bounded lists use a shared fade-clamp with click/Enter expansion and `Show all` / `Show less` for lists. An editor drawer scrolls only its body; its header and footer stay visible, the page behind stays fixed, and lists and cells do not scroll independently. Attribute rows rest at one faded line with equal-height, vertically centred cells and expand for full editing.
25. **[RULE-reorder]** Reorder lists only by drag and drop (`@hello-pangea/dnd`, grip `IconAction` handle named `Reorder <name>`, keyboard `Space` + arrows on the handle). Never add `Move up` / `Move down` buttons or menu items (owner 2026-12-04).
26. **[RULE-row-actions]** A row with one or two actions shows them as inline `IconAction`s (e.g. trash `Remove`, copy `Duplicate`, pencil `Edit`); a `Menu` is used only for three or more actions. The drag grip sits apart at the row start and does not count.
27. **[RULE-concise-copy]** Omit unrequested counts; use `Show more` / `Show less`, short gate and empty-state copy, success messages `<Thing> saved`, `<Thing> created`, `<Thing> restored`, `<Thing> deleted`, or `<Thing> updated`, and one failure-toast format `Could not <verb> <object>: <reason>` (reason present whenever there is one, enforced on `errorPrefix` / `reportError` literals by ESLint).
28. **[RULE-shell-pages]** The sidebar contains pages only (`Channels`, `Jobs`); the header uses the brand icon without its text and a searchable `Channel` dropdown on every route. Each page owns its `h1`; channel detail uses a visually hidden channel-name `h1`.
29. **[RULE-icons]** Every icon comes from [Phosphor](https://phosphoricons.com/) via `@phosphor-icons/react` — no Tabler, Lucide, react-icons or hand-drawn SVG (owner 2026-12-05). Import the `Icon`-suffixed names (`PlusIcon`, `TrashIcon`, `DotsSixVerticalIcon`), keep the default `regular` weight, use the `docs/ui-guide.md` §5 rule 5 sizes, and type icon-valued props as `Icon` (`import { type Icon as PhosphorIcon }`). ESLint blocks other icon libraries and the deprecated un-suffixed names.

30. **[RULE-row-rhythm]** Repeated rows in a list have equal height at rest (±1px), one centred line box, and controls that never grow a row. At widths ≥320px, names ellipsize and optional trailing text hides below `sm` before actions wrap. Sibling gaps use equal theme spacing tokens, and row text shares one line-height token. Verify with `expectRowRhythm` across reachable states and viewport/scheme combinations.
31. **[RULE-passive-submit]** A control that saves without a submit button (switch, segmented control, actor toggle, drag/keyboard reorder) is a _passive submit_ (`docs/ui-guide.md` §13): it applies optimistically at once, never disables itself or shows a pending/success toast for its own save, and the feature write hook batches every passive change made within a **250 ms** quiet window (restarted by each new change) into **one** API call carrying the whole intent with its CAS base. A change made while that call is in flight joins the next batch. An explicit write (modal save, add, remove) first flushes the pending batch; deleting the channel discards a waiting batch; leaving the page or hiding the tab flushes at once. A failed batch rolls the view back to the server state and shows one persistent error toast. This amends `RULE-action-toast` and `RULE-single-writer` for passive controls only.
32. **[RULE-dialog-save]** Every editor drawer closes on success, including a successful write whose refresh fails, shows a page toast, and returns focus to its opener or the result. Failure, conflict and partial save preserve the draft and show the specific reason. Preview components in `@aio/video` (`EpisodeComposition`, `MovePreviewComposition`) honour the `data-preview-painted="true"` readiness contract.
33. **[RULE-inside-press-keeps-open]** An open or editing region (edit-mode row, expanded row/disclosure, popover, dropdown, inline editor) closes only on an explicit action: a pointer press outside the region, keyboard focus moving outside the region, `Escape`, or its own close/collapse control. A press anywhere inside it (including read-only text, labels, previews, padding, and non-focusable children) never closes it; decide "inside" by pointer target or `contains`, never `blur`/`relatedTarget` alone.

34. **[RULE-toast-place]** Every toast keeps its appearance and top-left position under the app header, newest on top. At 1024px and above a right drawer does not cover the toast; where a wide drawer reaches that corner, and on phones, the toast occupies a band under the drawer header with its text and close button unobscured. Only `shared/ui/feedback` imports `@mantine/notifications` (ESLint).
35. **[RULE-assistant-layer]** The assistant is one shared layer for every page: opened by the `Ask assistant` icon button in the app header beside the colour-scheme toggle, floating over the page at the right edge (full width below `sm`). It never takes space in the page or moves its content. `AskAssistantButton` and `AssistantPanel` render only in `routes/__root.tsx` (ESLint).
36. **[RULE-choice-select]** A field whose values come from a known set is a `Select` (searchable above about ten options), never a `TextInput`. Language is always `LanguageSelect` (ESLint).
37. **[RULE-entity-list]** Every page that lists entities the owner creates (Channels, Series) uses the same parts: `EntityCard` in an `EntityCardGrid` ending with the dashed `New <entity>` card, `EntityListEmpty` and `EntityListLoading`. A new entity list never invents its own row or card.
38. **[RULE-checklist]** A review checklist renders with `ChecklistRow`: green or red mark, the whole criterion, the whole note. Never truncate a check or hide its note behind a control.
39. **[RULE-human-titles]** Titles, links and timeline entries use words the owner knows (`jobTitle`), never a raw id, an internal prompt key (`series-plan:<uuid>`), an enum value or a graph node path. A short id may sit beside the title as quiet mono text. Status words are never cut.
40. **[RULE-style-order]** `main.tsx` and `.storybook/preview.tsx` import Mantine's stylesheets before anything else, so a component's `*.module.css` wins at equal specificity (ESLint).

41. **[RULE-drawer-motion]** All drawers share edge-matched slide motion: about 240ms ease-out entering and 180ms exiting, with overlay fade; reduced motion makes both instantaneous. Focus, Tab and Escape work from the first entrance frame; rapid close, reopen or double Escape leaves no stuck overlay or lost focus. The non-modal assistant uses the same motion without an overlay or page shift.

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
- **Naming & hygiene**: name tests after the target or behaviour (never `*.roundN.*` / `*.fixN.*`); one target maps to one test file per layer (UT: `<target>.test` + optional `<target>.scenarios.test`; IT: `<target>.pg.test` + optional `.concurrency.pg.test`; one story file per component; one Web e2e spec per owner journey, with UI quality oracles run inside the journeys), enforced by `scripts/test-structure-check.mjs`; a `.test.ts` never touches real Postgres/Redis (that is a `.pg.test.ts`, not `describe.skipIf(!pgReachable)`); every app has tests (no `--passWithNoTests`); test support is shared, never copied between apps, and a support module over ~400 lines is split behind a barrel; titles start with scenario IDs; no stub-only assertions (`toBeTypeOf`, `toBeDefined`, `expect(true)`), no `skip`/`todo`/`only`; no scratch files in the worktree; Backstop output other than baselines is gitignored.

## Commit & Agent Rules

- **Conventional Commits** required (e.g., `feat(contract): add job approval procedure`), ending with a `Refs:` trailer (e.g., `Refs: SKEL` or `Refs: REQ-001`).
- **Never** use `--no-verify`, never force-push, never rewrite git history.
- **Path ownership**: only edit and `git add` files owned by your assigned task. If a change is needed outside your scope, ask the coordinator rather than editing directly.
- **Verification**: both `pnpm verify` and `pnpm verify:e2e` must pass before reporting completion on code tasks (docs-only tasks must pass `pnpm verify` / formatting checks as applicable).
- **Locked tests**: never edit `tests.lock` or any file it lists unless your task explicitly instructs you to.
- **PII rule**: raw prompts and tool outputs stay in Postgres, never in OTel spans or logs (spans carry IDs, sizes, token counts, and hashes).
- **Docker hygiene**: never stop or remove Docker containers outside the `aio-local` compose project.
- **Ignore hygiene**: a new tool or generated-output directory (`.tanstack/`, `reports/`, `playwright-report/`, tool-local dot-folders such as `.freebuff/`, `.claude/settings.local.json`) is added to `.gitignore`, `.prettierignore`, and the `eslint.config.mjs` `ignores` in the same commit, unanchored unless it is truly workspace-specific.
