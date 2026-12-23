# `apps/web/src/shared` — catalog

Read this before writing a helper, hook, component, query key, or toast in `apps/web`. If something here almost fits, **extend it** (add an option) instead of re-implementing it in a feature (`AGENTS.md` → _Reuse Before You Write_). A new shared export updates this file in the same commit.

## `shared/api` — server access

| Export                                                        | Use it for                                                                                                                                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `useApi()` → `{ orpc, client }`                               | The only way a feature reaches the server. Tests and stories inject a fake client through `ApiProvider`.                                                     |
| `orpc.<router>.<proc>.queryOptions({ input })`                | Every read: `useQuery(orpc.channels.get.queryOptions({ input: { channelId } }))`.                                                                            |
| `orpc.<router>.<proc>.mutationOptions()`                      | Every write, wrapped by the entity's write hook (`useChannelWrites` for channels) and `useActionToast`.                                                      |
| `orpc.<router>.<proc>.key({ input })` / `orpc.<router>.key()` | Every invalidation and cache read/write (`queryClient.invalidateQueries({ queryKey: orpc.channels.key() })`). Never a string key such as `['channels', id]`. |
| `client`, `apiClient`, `createApiClient`, `createOrpcUtils`   | Plumbing for `ApiProvider`, tests, and stories only — features and routes never call `client.*` directly (`RULE-orpc-query`).                                |
| `useChannelCache()`                                           | The single owner of channel cache reads, updates, refreshes, and invalidations; channel detail writes call it through `useChannelWrites`.                    |
| `useNewItemDefaults()`                                        | What a New channel / New series window starts with; English and 5 until loaded or when loading fails.                                                        |
| `assistantStreamPort`, `createAssistantStreamPort`            | The single oRPC WebSocket stream port (`assistant.stream`) used by `features/assistant-panel`.                                                               |
| `getApiBaseUrl()`                                             | Reads `VITE_API_URL`; app code never hard-codes a host or port.                                                                                              |

Reference usage: `features/job-detail/page/JobDetailPage/JobDetailPage.tsx`.

Channel cache updates, refreshes, and invalidations are owned by `useChannelCache`; detail page mutations go through `useChannelWrites`.

## `shared/assistant` — active item registry

Item pages (`ChannelDetailPage`, `SeriesDetailPage`, `PlaybookDetailPage`, `EpisodeDetailPage`) publish `{ kind, id, title, request }` through `useAssistantItem` (`shared/assistant/item-registry.ts`); the root layout reads `useCurrentAssistantItem()` to render `AskAssistantButton`, `ProposedBadge`, and the one shared `AssistantPanel` without cross-feature imports.

## `shared/navigation` — route paths

Pure string helpers for channel-scoped, Playbook, Episode, and Settings routes, so no feature writes its own route strings or imports another feature's (a feature never imports a feature): `channelHref`, `seriesListHref`, `seriesDetailHref`, `channelIdOf(pathname)`, `isSeriesRoute(pathname)`, `playbookListHref`, `playbookDetailHref`, `isPlaybookRoute(pathname)`, `episodeDetailHref`, `isEpisodeRoute(pathname)`, `settingsHref`, and `isSettingsRoute(pathname)`. The shell's Channel switcher, the sidebar `Series` / `Playbook` / `Settings` rows, and list cards all read these.

`shared/telemetry` initializes optional browser tracing once from `main.tsx`; the API client propagates each call's trace context over HTTP or WebSocket.
For an exact cache read or write, include `type: 'query'` in the procedure's `.key()` options;
the key without a type is a partial match for invalidation and refetching.

## `shared/ui` — components and hooks

Modules are grouped by role: `primitives/` (reusable controls), `status/` (status badges), `feedback/` (toasts), `overlays/` (editor and entity header), `theme/` (theme and colour scheme), and `lib/` (pure helpers and identities). Each multi-file unit owns its folder and `index.ts`; features import the public `shared/ui` barrel.

The `shared/ui/index.ts` barrel exports these modules:

| Module                             | Export(s)                                                                              | Use it for                                                                                                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme/theme.ts`                   | `theme`, `cssVariablesResolver`                                                        | All tokens, fonts, default props, and `Component.extend` defaults (`RULE-theme-tokens`). Breakpoints come from `theme.breakpoints`.                                             |
| `feedback/useActionToast/`         | `useActionToast()` → `runWithToast(action, messages, options)`, `toastReason(error)`   | Every async mutation (`RULE-action-toast`). Pass `quietError` to dismiss failures handled in place, or `resultError` to settle a resolved domain failure as a persistent error. |
| `feedback/ToastProvider/`          | `ToastProvider`, `useToastContext`, `useToastSlot`, `ToastAction`, `ToastStatus`       | Toast host; features use `useActionToast`, not the context directly.                                                                                                            |
| `feedback/ToastSlot/`              | `ToastSlot`                                                                            | The toast's DOM host inside a dialog or the assistant (used by `EditorModal`); painted in the one toast corner (`RULE-toast-place`).                                            |
| `overlays/EditorModal/`            | `EditorModal`, `EditorModalFooter`                                                     | The one editor dialog frame: title, named close, toast band; a right drawer from `sm`, a bottom sheet below. Never build a bare `Modal` or `Drawer` for an editor.              |
| `overlays/drawerMotion.ts`         | `drawerMotion`                                                                         | Shared edge-specific slide timing (240ms in, 180ms out, ease-out, solid panel) used by `EditorModal`, `InfoTip` drawers, and `AssistantPanel` (`DR5`).                          |
| `overlays/EntityHeader/`           | `EntityHeader`, `EntityHeaderField`, `entityInitials`                                  | Profile header of every entity detail page, with optional bounded profile values (`RULE-entity-header`, `RULE-entity-profile`).                                                 |
| `overlays/useCloseOnOutsidePress/` | `useCloseOnOutsidePress`                                                               | Keeps open/editing regions open on inside presses (including non-focusable children) and closes on outside press, focus leaving, or Escape (`RULE-inside-press-keeps-open`).    |
| `overlays/useReturnToOpener/`      | `useReturnToOpener(opened, editLabel)`                                                 | Focus after an editor closes: the control that opened it, or the header's `Edit <entity>` once that control is gone (an `Add value` link after its save).                       |
| `status/StatusPill/`               | `StatusPill`, `StatusDot`, `STATUS_PILL_PROPS`                                         | The one status-pill form (`RULE-token-forms`): neutral pill, coloured dot, visible word. Both status vocabularies render it.                                                    |
| `status/EntityStatusBadge/`        | `EntityStatusBadge`, `deriveChannelStatus`, `ENTITY_STATUS_LABELS/COLORS/DESCRIPTIONS` | Entity status: dot + word pill, cobalt family (`RULE-token-forms`). The status→colour map lives here only.                                                                      |
| `status/StatusBadge/`              | `StatusBadge`, `JOB_STATUS_LABELS`                                                     | **Job run** status pill (jobs pages only): the job-status vocabulary over `StatusPill`, same dot form. Use `EntityStatusBadge` for entities.                                    |
| `primitives/ChecklistRow/`         | `ChecklistRow`                                                                         | One review check: mark, whole criterion and note, never truncated (`RULE-checklist`).                                                                                           |
| `primitives/ClickableCard/`        | `ClickableCard` (`.Trigger`, `.Layer`)                                                 | Whole-card click target with hover/pressed/focus states (`RULE-hover-feedback`).                                                                                                |
| `primitives/EntityCard/`           | `EntityCard`, `EntityCardGrid`, `EntityListEmpty`, `EntityListLoading`                 | Every entity list page (Channels, Series): card, grid with the dashed create card, empty and loading states (`RULE-entity-list`).                                               |
| `primitives/LanguageSelect/`       | `LanguageSelect`, `LANGUAGES`                                                          | The one language control (`RULE-choice-select`).                                                                                                                                |
| `lib/jobTitle.ts`                  | `jobTitle`, `shortRunId`                                                               | What a run is called on screen, never its raw id or prompt key (`RULE-human-titles`).                                                                                           |
| `primitives/FadeClamp/`            | `FadeClamp`                                                                            | Diminishing-bottom clamp for overflowing text or bounded lists (`Show all` / `Show less`, no inner scrollbar).                                                                  |
| `primitives/BadgeButton/`          | `BadgeButton`                                                                          | A clickable status pill (status only).                                                                                                                                          |
| `primitives/IconAction/`           | `IconAction`                                                                           | Every icon-only button: `ActionIcon` + consequence `Tooltip` (`RULE-explain`).                                                                                                  |
| `primitives/ActorChip/`            | `ActorChip`, `Actor`                                                                   | `You` / `Agent` actor token, optionally a toggle.                                                                                                                               |
| `primitives/CategoryText/`         | `CategoryText`                                                                         | Category = Phosphor icon + dimmed text.                                                                                                                                         |
| `primitives/InfoTip/`              | `InfoTip`                                                                              | `(i)` section/column/field info trigger.                                                                                                                                        |
| `theme/ColorSchemeToggle/`         | `ColorSchemeToggle`                                                                    | The header light/dark toggle (`RULE-color-scheme`).                                                                                                                             |
| `lib/formatTimestamp.ts`           | `formatTimestamp`, `formatTime`, `formatAgo`                                           | Locale-aware timestamp, time and "how long ago" formatting for job displays.                                                                                                    |
| `lib/useFormDefault.ts`            | `useFormDefault(form, initialValues, field)`                                           | Keeps a creation field on a default that loads late, without overriding a picked value.                                                                                         |
| `lib/plural.ts`                    | `plural(count, one, many?)`                                                            | Count copy (`1 field`, `3 fields`).                                                                                                                                             |
| `lib/spellCheck.ts`                | `isProseFieldKey(key)`                                                                 | Distinguishes prose custom-field keys from non-prose keys (tickers, URLs, IDs, numbers) for `spellCheck={false}`.                                                               |
| `lib/test-ids.ts`                  | `UI`, `TID`                                                                            | Every element identity a test locates (mirrors `specs/changes/channel/ui-ids.md`). Never invent one.                                                                            |

## Feature-level shared hooks (not cross-feature)

- **`features/channel-detail/hooks/useChannelWrites.ts`** — the single writer for a channel (`RULE-single-writer`, `REQ-channel-018`): every channel mutation, cache update, and rollback in channel detail goes through it, including output-plan reorder.

## Backend / worker shared conventions

This is the target ownership. Where code still lives elsewhere (ui-pilot round 4 is moving it), follow the table when you touch it and never add a new copy.

| Concern                                                                  | Where it lives                                                                 |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Contract, schemas, server-side rules the web mirrors                     | `@aio/contract` (`packages/contract`)                                          |
| Agent events, queue names, job payload schemas, event-payload extraction | `@aio/agent-events` (`packages/agent-events`)                                  |
| oRPC error mapping                                                       | one `onError` interceptor in `ORPCModule.forRoot` (+ WS `RPCHandler`)          |
| Env config                                                               | `loadConfig()` (Zod) in each app's `src/config.ts`                             |
| Telemetry / logging                                                      | `src/telemetry.ts`, started from `main.ts`; Pino `logger`, never `console.log` |
| Domain rules (CAS equality, merges, review state, slugs)                 | `apps/api/src/domain/`                                                         |
| Table definitions                                                        | `apps/api/src/infrastructure/db/schema.ts` + Drizzle migrations                |
