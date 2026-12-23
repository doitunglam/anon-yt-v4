# Design: Video (Stage 4 Core Rebuild)

## Architectural Alignment & Layer Rules

| Package / App           | Layer            | Responsibilities in Stage 4                                                                                                                                                                                                                                                   | Forbidden Imports                                                    |
| ----------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `packages/contract`     | Contract         | `episode-schemas.ts` (episode production, outputs, steps, cuts, composition props, settings), `contract.episodes.*` + `contract.production.*`, `EpisodeStatusSchema` extended, regenerated `openapi.json`.                                                                    | Anything except `zod` and `@orpc/*`.                                 |
| `packages/agent-events` | Events           | `episode:admit`, `episode:start`, `episode:resume`, `episode:retry`, `episode:sweep` job payload schemas + constants (reusing `AGENT_JOBS_QUEUE`).                                                                                                                            | `apps/*`.                                                            |
| `packages/video` (new)  | Video            | `@aio/video`: fixed Remotion compositions `MovePreviewComposition` (moved from `apps/web/src/features/playbook-detail`), `EpisodeComposition`, `computeBeatTimeline`, `buildEpisodeCompositionProps`, `remotion-entry.tsx` (`registerRoot`) for the renderer.                 | `apps/*`; imports only `react`, `remotion`, `@aio/contract` (types). |
| `packages/domain-agent` | Domain Agent     | Versioned `episode-production` graph, ports (`EpisodeWriterModelPort`, `TtsPort`, `PlaybookPort`, `VideoRendererPort`, `EpisodeProductionPersistencePort`), fakes, measures, default checklists, pure `selectAdmissions`.                                                     | `apps/*`; nodes call only ports.                                     |
| `apps/api`              | `domain`         | `episode.ts`: status/step guards (`assertCanProduce`, `assertCanApproveOutput`, `assertCanRework`, `assertCanRetry`, `assertCanCancel`), line position, errors, `EpisodeRepository` + `EpisodeJobQueue` ports.                                                                | NestJS, Drizzle, BullMQ, LangChain.                                  |
| `apps/api`              | `application`    | `EpisodesService` (produce, approveOutput, rework, retry, cancel, get, composition, SSE), `ProductionSettingsService`; `ChannelsService` activity counts from episodes.                                                                                                       | NestJS decorators, Drizzle SQL.                                      |
| `apps/api`              | `infrastructure` | Drizzle tables + migration, `DrizzleEpisodeRepository`, `BullMqJobQueue` episode methods (deterministic `jobId`s), static `/media/*` serving of `MEDIA_DIR`.                                                                                                                  | —                                                                    |
| `apps/api`              | `interface`      | `EpisodesController`, `ProductionController` (`@orpc/nest`), error mapping, tokens/module wiring.                                                                                                                                                                             | Direct DB access.                                                    |
| `apps/worker`           | Worker           | `episode-production-handler.ts` (start/resume/retry), `episode-admission.ts` (admit under advisory lock), `episode-sweeper.ts`, `episode-production-store.ts` (CAS writes), adapters: `FakeTts`, `OrpcPlaybookPort` (oRPC client → API), `RemotionRenderer` / `FakeRenderer`. | Importing `apps/api` or `apps/web`.                                  |
| `apps/web`              | `shared`         | `shared/api` unchanged (picks up new procedures); `shared/ui` reused.                                                                                                                                                                                                         | Feature modules.                                                     |
| `apps/web`              | `features`       | `features/episode-detail` (episode page + `EpisodePlayer`), `features/production-settings`; `features/series-detail` gains Produce / status / line position on episode cards; `features/playbook-detail` imports `MovePreviewComposition` from `@aio/video`.                  | Cross-feature imports; oRPC client outside `shared/api`.             |
| `apps/web`              | `routes`         | `routes/episodes/$episodeId.tsx`, `routes/settings/index.tsx`, nav link "Settings".                                                                                                                                                                                           | Business logic.                                                      |

---

## Key Design Decisions & Ambiguity Resolutions

1. **Steps 2–5 only; step 1 is shown, not run.** `[DES-steps]`: topic discovery is the series' step.
   The episode page shows step 1 as the approved series plan (read-only); the graph starts at
   `investigation`.
2. **Output-driven graph with a fixed topology.** LangGraph nodes must be static, but outputs come
   from the channel plan. Each step has one node per **output kind** in a fixed order; a node
   produces every output type of that kind in that step (plan order) and is a no-op when the plan
   has none. Order (follows `needs` in `OUTPUT_KINDS`):
   - `investigation`: `fact-sheet` → `clippings`(skip) → `document` → `fields`(skip) → `gate`
   - `script`: `script` → `voice-over` → `shot-list` → `document` → `fields`(skip) → `gate`
   - `material`: `moves` → `cut-renders` → `document` → `gate`
   - `assembly`: `video` → `package`/`thumbnail`/`shorts`(skip) → `document` → `gate` → `finish`
     Task name = `episode.<step>.<kind>` (e.g. `episode.script.voice-over`), gates `episode.<step>.gate`.
     The checklist loop (draft → measure → review → revise, `maxRounds = 3`) runs **inside** the kind
     node; Retry granularity is therefore one output kind of one step, which is the "exact task".
3. **Out-of-scope kinds are visible, not silent.** `clippings`, `package`, `thumbnail`, `shorts`,
   `fields` get an `episode_outputs` row with `status = 'skipped'` and `note = 'Not built in Stage 4'`.
   A skipped output satisfies `needs` with empty input (e.g. `shot-list` needs `clippings`). This
   keeps the finance preset usable and keeps the UI truthful (`[REQ-easy-ui]`).
4. **Approver & gate (`[DEF-output-gate]`).** The approver is snapshotted on the output row when the
   step starts. After the checklist passes: `approver = 'agent'` → `status = 'approved'`,
   `approved_by = 'agent'`; `approver = 'owner'` → `status = 'proposed'`. The step's `gate` node calls
   `interrupt({ kind: 'gate', step })` iff any of its outputs is `proposed` with approver `owner`.
   The episode becomes `held` and gives up its slot (`[DES-production-slots]`: an idle episode gives
   up its slot). When the owner approves the last owner output of the held step, the API sets the
   episode `waiting` with `pending_action = { kind: 'resume' }` and enqueues `episode:admit`.
   Later steps consume `proposed` and `approved` outputs alike (`[REQ-proposed-approved]`).
5. **Episode cap & admission (`[REQ-episode-cap]`).** Single row `production_settings.episodes_in_production`
   (default 1, 1–10). Admission lives **only in the worker** (`episode:admit` handler, one
   transaction under `pg_advisory_xact_lock(hashtext('episode-admission'))`): running =
   `count(status = 'producing')`; admit the earliest `waiting` episodes by `requested_at` (first
   Produce time, kept across gates so an episode approved after a gate precedes later askers) while
   running < cap; each admitted episode goes `producing` and its `pending_action` is enqueued
   (`start` → `episode:start`, `resume` → `episode:resume`, `rework` → `episode:start` with
   `fromStep`, `retry` → `episode:retry` with `failedTask` and `retryCount` — enqueued after commit). Admission runs after Produce / gate release / rework / settings change (API enqueues
   it) and whenever a run releases its slot (held, done, failed, cancelled — worker enqueues it).
   Pure selection is `selectAdmissions(waiting, runningCount, cap)` in `packages/domain-agent`.
6. **Waiting for created moves (`[DES-catalogue]`: step 4's outside needs).** The `moves` node resolves
   each cut through `PlaybookPort`. If any created move version is not yet `buildStatus = 'ready'`
   it calls `interrupt({ kind: 'outside', versionIds })`; the episode stays `producing` (keeps its
   slot — the build is its work), the step stays `running`, and a `step` event says
   `Waiting for playbook moves (n)`. The worker schedules a delayed `episode:resume`
   (`{ recheck: true }`, delay `EPISODE_OUTSIDE_POLL_MS`, default 5000) with jobId
   `${runId}-episode-outside-${n}`. A pending version that turns `failed`, or `rejected`, fails
   `episode.material.moves` naming the move key. Polling was chosen over cross-handler wake-ups so
   Stage 3 code and the API's `rejectVersion` stay untouched.
7. **Worker reaches the Playbook through the API contract.** `matchMoveCards` / create-and-enqueue
   live in `apps/api` (Stage 3) and apps never import apps. The worker's `OrpcPlaybookPort`
   implements `PlaybookPort` with the typed oRPC client of `@aio/contract` against `API_URL`
   (`playbook.resolveSceneNeed`, `playbook.getMove`, `playbook.createMoveUse`). Graph nodes see only
   the port; tests use an in-memory fake. No logic is duplicated.
8. **Narration via `TtsPort`.** `synthesize({ chapterId, spokenText, voice })` →
   `{ audioRef: string | null, durationSec, words: { text, startSec, endSec }[] }`. `FakeTts`
   (default, deterministic) times words at 0.4 s each (150 wpm) plus 0.3 s after `.`/`?`/`!`, and
   writes a silent WAV of that length to `MEDIA_DIR/episodes/<episodeId>/chapter-<n>.wav`
   (`audioRef = '/media/episodes/<episodeId>/chapter-<n>.wav'`). `TTS_ADAPTER=fake` is the only
   adapter required in Stage 4; a local engine may be added behind the same port later.
9. **Spoken text (`[DEF-spoken-text]`).** The script stores what is shown (`text`) and what is said
   (`spokenText`, numbers/symbols/tickers spelled out). The voice-over speaks `spokenText` only.
10. **Fixed compositions in a package (`[DES-remotion-assembly]`, `[DES-remotion-edit-props]`).** The
    web feature rule forbids `episode-detail` importing `playbook-detail`, and the worker cannot
    import `apps/web`. `MovePreviewComposition` + `computeBeatTimeline` move to `packages/video`
    unchanged; `playbook-detail` re-imports them from `@aio/video` (Stage 3 tests keep passing).
    `EpisodeComposition` renders each cut as `<Sequence from={cut.startFrame} durationInFrames={cut.durationFrames}>`
    with `MovePreviewComposition` driven by the cut's pinned version spec + `MoveUse`, beats
    anchored to narration word frames, and `<Audio>` per chapter when `audioRef` is set. One pure
    function `buildEpisodeCompositionProps` builds the props for both the Player and the render, so
    what the owner plays is what renders (`[DES-remotion-player]`). No agent-written code exists or
    runs anywhere in Stage 4.
11. **Draft render (`[DES-remotion-assembly-host]`).** `VideoRendererPort.renderDraft(props, outPath)`.
    `RemotionRenderer` bundles `@aio/video/remotion-entry` and renders `EpisodeComposition` with
    `@remotion/renderer` at 640×360, 30 fps, to `MEDIA_DIR/episodes/<episodeId>/draft.mp4`.
    `FakeRenderer` (tests, `VIDEO_RENDERER=fake`) writes a placeholder file and returns the computed
    duration. Remotion stays at the version `apps/web` already pins (4.x, Free License).
12. **Audit (`[DEF-audit]`).** The `video` output's measure checks the render against the props
    (duration within 1 frame of narration, every cut has a move use, no gap/overlap between cuts);
    the reviewer then checks the channel's Video checklist (`VIDEO_CORE_CHECKLIST` fallback). Release
    = owner approval of step 5 outputs → episode `done`; nothing is uploaded (decision 4 of
    `designs/step-review.md`: "ends at proposed files until uploading is built").
13. **Minimal rework (`[REQ-review-anytime]`, `[DES-one-chain]`).** `episodes.rework({ step, notes })`
    on a step that has started (`done` or `held` or `failed`), with the episode not `producing`:
    closes the current run (cancelled), marks every output of later steps `outdated`, later steps
    `outdated`, the reworked step `waiting`, deletes the episode's cuts (+ their `MoveUse`s) when
    the step is `investigation` or `script`, deletes the episode's `MoveUse`s when it is `material`,
    creates a new run, and queues `pending_action = { kind: 'rework', fromStep, notes }`. The graph
    starts at `fromStep` (conditional entry), loads earlier outputs from the DB, passes `notes` to
    that step's drafters, and redoes every later step. Refused while `producing` (`busy`), for a
    `waiting`/not-started step (`not started`), and for `topic` (rework the series plan instead).
    No salvage choice in Stage 4.
14. **Owner action always wins.** Owner actions: Produce, approve output, rework, retry, cancel,
    production settings update, and Stage 2/3 deletes (series rework/delete, channel delete). Every
    owner action that touches a running or paused run **closes it first**: in one transaction it sets
    `runs.status = 'cancelled'` with a terminal `cancelled` event in `run_events`, sets the episode's
    new state and new `active_run_id` (or keeps/clears it), then publishes the `cancelled` event and
    the Stage 1 Redis `cancel` control signal after commit. Every worker write goes through
    `EpisodeProductionStore` as compare-and-set: `UPDATE … WHERE episode_id = $1 AND active_run_id = $runId AND status = ANY($expected)`
    (and, for an output row, `AND status = ANY($expectedOutputStatus)`); cut / MoveUse inserts run
    in a transaction that first locks the episode row `FOR UPDATE` and checks the same predicate.
    **0 rows updated (or terminal-run event refusal) ⇒ `SupersededError`**: the handler stops the
    graph quietly, writes nothing more (no status, output, cut, move use, failure, render, or event
    after the terminal event), resolves its BullMQ job without error, and enqueues `episode:admit`.
    Approved outputs are never overwritten by a job (`expectedOutputStatus` never includes `approved`).
15. **Deterministic jobIds & transitions at enqueue time** (Stage 2/3 lessons): API sets the new
    status before returning; `${runId}-episode-start`, `${runId}-episode-resume-${step}`,
    `${runId}-episode-outside-${n}`, `${runId}-episode-retry-${retryCount}`. Duplicate clicks get
    `CONFLICT` from the status guards.
16. **No dead items (`[REQ-no-dead-items]`).** Repeatable `episode:sweep` every
    `EPISODE_SWEEP_INTERVAL_MS` (default 60000): an episode `producing` whose run has no BullMQ job in
    `waiting|active|delayed` and whose last `run_events` row is older than `EPISODE_DEAD_AFTER_MS`
    (default 600000) is CAS-set `failed` with `failed_task` = the last `step` event's task and
    `failed_error = 'No worker was running <task>'`, then admission runs. Retry works as for any
    failure.

---

## Data Model (Drizzle / Postgres)

One new migration under `apps/api/drizzle/` (expand only).

### `episodes` (altered — Stage 2 table)

| Column                | SQL Type      | Constraints                                   | Notes                                                                                       |
| --------------------- | ------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `status`              | `text`        | existing                                      | Now `'planned' \| 'waiting' \| 'producing' \| 'held' \| 'failed' \| 'cancelled' \| 'done'`. |
| `requested_at`        | `timestamptz` | `NULL`                                        | First Produce time; admission order. Kept across gates; reset on Produce after cancel.      |
| `pending_action`      | `jsonb`       | `NULL`                                        | `{kind:'start'} \| {kind:'resume'} \| {kind:'rework', fromStep, notes}` while `waiting`.    |
| `current_step`        | `text`        | `NULL`                                        | Head step of the chain (`investigation`…`assembly`).                                        |
| `active_run_id`       | `text`        | `NULL REFERENCES runs(id) ON DELETE SET NULL` | CAS key for every job write.                                                                |
| `thread_id`           | `text`        | `NULL`                                        | LangGraph `thread_id` (set on `produce`/`rework`, preserved across `retry` so checkpoints resume while failed runs stay immutable). |
| `retry_count`         | `integer`     | `NOT NULL DEFAULT 0`                          | For retry jobIds.                                                                           |
| `failed_task`         | `text`        | `NULL`                                        | Canonical task when `failed`.                                                               |
| `failed_error`        | `text`        | `NULL`                                        | Reason when `failed`.                                                                       |
| `checklist_exhausted` | `boolean`     | `NOT NULL DEFAULT false`                      | `true` when the failure is a checklist-exhausted stop (blind Retry refused).                |

Index `episodes_status_requested_idx` on `(status, requested_at)`.

### `episode_steps`

| Column                                    | SQL Type      | Constraints                                          | Notes                                                                       |
| ----------------------------------------- | ------------- | ---------------------------------------------------- | --------------------------------------------------------------------------- |
| `episode_id`                              | `text`        | `NOT NULL REFERENCES episodes(id) ON DELETE CASCADE` | —                                                                           |
| `step`                                    | `text`        | `NOT NULL`                                           | `investigation \| script \| material \| assembly`. PK `(episode_id, step)`. |
| `state`                                   | `text`        | `NOT NULL DEFAULT 'waiting'`                         | `waiting \| running \| held \| done \| failed \| outdated`.                 |
| `round`                                   | `integer`     | `NOT NULL DEFAULT 0`                                 | +1 on each rework.                                                          |
| `started_at`, `finished_at`, `updated_at` | `timestamptz` | nullable / `NOT NULL DEFAULT now()`                  | —                                                                           |

### `episode_outputs`

| Column                     | SQL Type      | Constraints                                          | Notes                                                                                                                                                               |
| -------------------------- | ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                       | `text`        | `PRIMARY KEY`                                        | —                                                                                                                                                                   |
| `episode_id`               | `text`        | `NOT NULL REFERENCES episodes(id) ON DELETE CASCADE` | —                                                                                                                                                                   |
| `output_type_id`           | `text`        | `NOT NULL`                                           | Channel `OutputType.id`. Unique `(episode_id, output_type_id)`.                                                                                                     |
| `step`, `kind`, `name`     | `text`        | `NOT NULL`                                           | Snapshot from the plan.                                                                                                                                             |
| `approver`                 | `text`        | `NOT NULL`                                           | `agent \| owner`, snapshotted when the step starts.                                                                                                                 |
| `status`                   | `text`        | `NOT NULL DEFAULT 'drafting'`                        | `drafting \| proposed \| approved \| outdated \| skipped \| failed`.                                                                                                |
| `approved_by`              | `text`        | `NULL`                                               | `agent \| owner`.                                                                                                                                                   |
| `content`                  | `jsonb`       | `NULL`                                               | Kind-specific (`FactSheetContent`, `ScriptContent`, `VoiceOverContent`, `ShotListContent`, `MovesContent`, `CutRendersContent`, `VideoContent`, `DocumentContent`). |
| `review_run`               | `jsonb`       | `NULL`                                               | `{ passed, rounds: ReviewRound[] }` (Stage 2 schema).                                                                                                               |
| `checklist`                | `jsonb`       | `NOT NULL DEFAULT '[]'`                              | Items used (channel's or kind default).                                                                                                                             |
| `note`                     | `text`        | `NULL`                                               | Owner approval note / skip reason.                                                                                                                                  |
| `created_at`, `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()`                             | —                                                                                                                                                                   |

### `cuts`

| Column                     | SQL Type      | Constraints                                                     | Notes                                                |
| -------------------------- | ------------- | --------------------------------------------------------------- | ---------------------------------------------------- |
| `id`                       | `text`        | `PRIMARY KEY`                                                   | Used as `playbook_move_uses.cut_ref`.                |
| `episode_id`               | `text`        | `NOT NULL REFERENCES episodes(id) ON DELETE CASCADE`            | —                                                    |
| `chapter_order`, `order`   | `integer`     | `NOT NULL`                                                      | Unique `(episode_id, chapter_order, order)`.         |
| `word_start`, `word_end`   | `integer`     | `NOT NULL`                                                      | Inclusive word indexes into the chapter's narration. |
| `start_sec`, `end_sec`     | `real`        | `NOT NULL`                                                      | From the voice-over word timings.                    |
| `narration`                | `text`        | `NOT NULL`                                                      | Spoken words of the cut.                             |
| `scene_need`               | `jsonb`       | `NOT NULL`                                                      | `SceneNeedInput` minus `cutRef` (Stage 3 schema).    |
| `move_version_id`          | `text`        | `NULL REFERENCES playbook_move_versions(id) ON DELETE SET NULL` | Pinned version once resolved.                        |
| `move_use_id`              | `text`        | `NULL REFERENCES playbook_move_uses(id) ON DELETE SET NULL`     | —                                                    |
| `status`                   | `text`        | `NOT NULL DEFAULT 'planned'`                                    | `planned \| waiting-move \| composed`.               |
| `created_at`, `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()`                                        | —                                                    |

### `production_settings`

`id text PRIMARY KEY DEFAULT 'default'`, `episodes_in_production integer NOT NULL DEFAULT 1`
(`CHECK 1..10`), `updated_at`. Seeded by the migration.

---

## Contract (`packages/contract`)

`episode-schemas.ts` (re-exported). Main schemas:

- `EPISODE_STATUSES` extended (`EpisodeStatusSchema`), `EpisodeStepIdSchema` (`investigation|script|material|assembly`),
  `EpisodeStepStateSchema`, `EpisodeOutputStatusSchema`, `EpisodeTaskNameSchema` (regex `^episode\.(investigation|script|material|assembly)\.[a-z-]+$`).
- Content: `ChapterSchema { order, title, text, spokenText }`, `ScriptContentSchema { chapters }`,
  `NarrationSchema { chapterOrder, audioRef|null, durationSec, words: {text,startSec,endSec}[] }`,
  `VoiceOverContentSchema { chapters: NarrationSchema[] }`, `FactSheetContentSchema { focalPoint, facts: {claim, source}[] }`,
  `ShotListContentSchema { cutIds }`, `MovesContentSchema { cuts: {cutId, outcome: 'pulled'|'created', moveId, moveVersionId, moveUseId|null}[] }`,
  `CutRendersContentSchema { cuts: {cutId, startFrame, durationFrames}[] }`,
  `VideoContentSchema { draft: { path, durationSec, renderedAt } }`, `DocumentContentSchema { text }`.
- `EpisodeOutputSchema`, `EpisodeStepViewSchema { step, state, round, outputs: EpisodeOutputSchema[] }`,
  `CutSchema`, `EpisodeDetailSchema { id, seriesId, channelId, order, title, question, pitch, status, linePosition|null, currentStep, activeRunId, failedTask, failedError, checklistExhausted, topic: { seriesPlanStatus }, steps: EpisodeStepViewSchema[], cuts: CutSchema[], createdAt, updatedAt }`.
- `EpisodeCompositionPropsSchema { fps: 30, width, height, durationInFrames, chapters: { order, audioRef|null, startFrame, words: {text, startFrame}[] }[], cuts: { cutId, startFrame, durationFrames, version: MoveVersionDetail-subset (slots, variants, beats), use: { variant, fills, anchors } }[] }`.
- `ProductionSettingsSchema { episodesInProduction: int 1..10, seriesPlanReviewRounds, playbookMoveReviewRounds, episodeReviewRounds: int 1..5 (default 3) }`.
- `PlannedEpisodeSchema` gains `linePosition: number | null`.

| Procedure                   | Method & Path                                           | Input                            | Output                                    |
| --------------------------- | ------------------------------------------------------- | -------------------------------- | ----------------------------------------- |
| `episodes.get`              | `GET /episodes/{episodeId}`                             | `{ episodeId }`                  | `EpisodeDetailSchema`                     |
| `episodes.produce`          | `POST /episodes/{episodeId}/produce`                    | `{ episodeId }`                  | `{ runId, episode: EpisodeDetailSchema }` |
| `episodes.approveOutput`    | `POST /episodes/{episodeId}/outputs/{outputId}/approve` | `{ episodeId, outputId, note? }` | `{ ok, episode: EpisodeDetailSchema }`    |
| `episodes.rework`           | `POST /episodes/{episodeId}/steps/{step}/rework`        | `{ episodeId, step, notes }`     | `{ runId, episode: EpisodeDetailSchema }` |
| `episodes.retry`            | `POST /episodes/{episodeId}/retry`                      | `{ episodeId }`                  | `{ runId, failedTask }`                   |
| `episodes.cancel`           | `POST /episodes/{episodeId}/cancel`                     | `{ episodeId }`                  | `{ ok, episode: EpisodeDetailSchema }`    |
| `episodes.events`           | `GET /episodes/{episodeId}/events`                      | `{ episodeId, afterSeq? }`       | `eventIterator(AgentEventSchema)`         |
| `episodes.composition`      | `GET /episodes/{episodeId}/composition`                 | `{ episodeId }`                  | `EpisodeCompositionPropsSchema \| null`   |
| `production.getSettings`    | `GET /production/settings`                              | —                                | `ProductionSettingsSchema`                |
| `production.updateSettings` | `PUT /production/settings`                              | partial `ProductionSettingsSchema`       | `ProductionSettingsSchema`                |

`CancelledEventSchema` gains optional `reason: z.enum(['owner', 'superseded']).optional()` (non-breaking).

---

## Worker & Domain Agent

### `episode-production` graph (`packages/domain-agent/src/episode-production/`)

- `EPISODE_PRODUCTION_GRAPH_VERSION = '1.0.0'`, `thread_id = episodes.thread_id` (set to the initial `runId` on `produce`/`rework`, preserved across `retry` so each retry gets a fresh `runId` while resuming the same PostgresSaver thread).
- Inputs: `episodeId`, `channelId`, `seriesId`, `fromStep` (default `investigation`), `notes`,
  `outputPlan` (snapshot), `channelBrief`, `episodeIdea` (title/question/pitch), `maxRounds = 3`.
- Entry: conditional from `START` to the first kind node of `fromStep`.
- Kind nodes per decision 2; each: CAS-mark step `running` (first node of a step) → for each output
  type of that kind: create/CAS row `drafting` → draft → measure → review → revise loop →
  `proposed`/`approved` or checklist-exhausted failure.
- Gate nodes `interrupt({ kind: 'gate', step })` when an owner output is `proposed`; `finish`
  CAS-sets the episode `done`.
- Ports: `EpisodeWriterModelPort` (`draftOutput`, `reviewOutput`, `reviseOutput` per kind) with
  deterministic `FakeEpisodeWriterModel` (round-1 gap then pass, like Stage 2; directives for
  transient failure and unfixable checklist), `TtsPort` + `FakeTts`, `PlaybookPort` + `InMemoryPlaybookPort`,
  `VideoRendererPort` + `FakeRenderer`, `EpisodeProductionPersistencePort` (CAS; throws `SupersededError`).
- Measures (pure): `measureScript` (`[DES-voice-measures]`), `measureShotList`, `measureCutRenders`,
  `measureVideo`. Default checklists: `SCRIPT_DEFAULT_CHECKLIST`, `SHOT_LIST_DEFAULT_CHECKLIST`,
  `FACT_SHEET_DEFAULT_CHECKLIST`, `MOVES_DEFAULT_CHECKLIST`, `CUT_RENDERS_DEFAULT_CHECKLIST`; Stage 1
  `VOICE_OVER_CORE_CHECKLIST` / `VIDEO_CORE_CHECKLIST` are used through the channel plan.

### Worker (`apps/worker/src/`)

- Handlers on `AGENT_JOBS_QUEUE`: `episode:admit`, `episode:start`, `episode:resume`,
  `episode:retry`, `episode:sweep` (repeatable). `PostgresSaver` (`langgraph` schema).
- Interrupt handling: `gate` → CAS episode `held`, step `held`, emit `awaiting_approval`, enqueue
  admit; `outside` → schedule delayed recheck resume.
- Owner-cancel signal (Stage 1 control channel) aborts the in-flight node; CAS guarantees nothing
  is written after it.
- OTel spans: `aio.run_id`, `aio.episode_id`, `aio.channel_id`, `aio.task_name`, `aio.round` only.
- Config (env, no hard-coded ports): `API_URL`, `MEDIA_DIR`, `TTS_ADAPTER` (`fake`),
  `VIDEO_RENDERER` (`remotion|fake`), `EPISODE_OUTSIDE_POLL_MS`, `EPISODE_SWEEP_INTERVAL_MS`,
  `EPISODE_DEAD_AFTER_MS`; `WORKER_STEP_DELAY_MS` paces steps as in Stage 3.

---

## Frontend (`apps/web`)

- `features/series-detail`: each planned-episode card shows its status badge (`Planned`, `Waiting · 2nd in line`,
  `Producing`, `Waiting for review`, `Failed`, `Cancelled`, `Done`), a **Produce** button only for
  `planned`/`cancelled`, and a link to `/episodes/$episodeId`.
- `features/episode-detail/EpisodeDetailPage.tsx`: header (title, status, line position, Cancel);
  live SSE banner (current task, failure naming the task + **Retry**, hidden when
  `checklistExhausted`); five step sections (step 1 = series plan approved, read-only), each with
  state badge, outputs (name, kind, `Proposed`/`Approved`/`Outdated`/`Skipped` badge, approver,
  content summary, its own checklist results only, **Approve** on a proposed owner output), and a
  **Rework** form (notes) on started steps; **Cuts** table (time range, narration, scene need, move
  link to `/playbook/$moveId`, status); `EpisodePlayer` (`@remotion/player` + `EpisodeComposition`
  from `episodes.composition`), and a draft download link when rendered. Every mutation via `useActionToast`.
- `features/production-settings`: the Settings page and its `Production` section (cap and review rounds).
- Routes: `routes/episodes/$episodeId.tsx`, `routes/settings/index.tsx`, nav link `Settings` in `__root.tsx`.


---

## Definitions

Every rule in the video specs that depends on one of these terms means exactly this:

- **Episode status** (`episodes.status`): `planned` (from Stage 2 series plan, not yet produced), `waiting` (queued for a production slot with `pending_action` set), `producing` (holding a production slot; actively running or waiting on an _outside need_), `held` (paused at a step's owner-approval gate; slot released), `failed` (stopped by a _task failure_ or _checklist-exhausted failure_; slot released), `cancelled` (stopped by owner `cancel`; slot released, producible again), `done` (completed step `assembly` and approved; slot released).
- **Step state** (`episode_steps.state`): `waiting` (not started or queued for rework), `running` (active in the current run), `held` (paused at the step's owner gate), `done` (passed its gate), `failed` (a task in this step failed), `outdated` (invalidated by reworking an earlier step).
- **Output status** (`episode_outputs.status`): `drafting` (in-flight checklist loop), `proposed` (checklist passed, `approver = 'owner'`, awaiting owner approval), `approved` (locked by `agent` or `owner`), `outdated` (invalidated by rework of an earlier step), `skipped` (out-of-scope kind in Stage 4 with `note = 'Not built in Stage 4'`), `failed` (exhausted checklist rounds).
- **Cut status** (`cuts.status`): `planned` (persisted by `shot-list`, no move attached yet), `waiting-move` (awaiting a created Playbook move build), `composed` (pinned to a ready `move_version_id` and `move_use_id`).
- **Approver snapshot**: `episode_outputs.approver` (`agent | owner`), copied from the channel's output plan when the output's step starts; later channel edits do not retroactively alter an already-started step's outputs.
- **Full vibe**: a channel whose output plan assigns `approver: 'agent'` to every output in every step (all steps `auto`), so an episode runs to `done` without pausing at any gate.
- **Checklist-exhausted failure**: `episodes.status = 'failed'` with `checklist_exhausted = true` after `maxRounds = 3` rounds with unticked checklist items. Blind `episodes.retry` is refused with `CONFLICT`; the owner must use `episodes.rework`.
- **Task failure**: `episodes.status = 'failed'` with `checklist_exhausted = false`, non-null `active_run_id`, and canonical `failed_task` (e.g. transient TTS/model/renderer error, stalled job, dead-item sweep, or failed enqueue). Retryable via `episodes.retry`.
- **Admission order & line position**: `waiting` episodes are ordered by `requested_at ASC, id ASC`. `linePosition` is the 1-based rank among all `waiting` episodes (`null` for non-waiting episodes). Re-entering `waiting` from `held` preserves `requested_at`; producing after `cancelled` resets `requested_at = now()`.
- **Spoken text** (`spokenText`): chapter narration text with numbers, `%`, `$`, tickers, and acronyms spelled out in words (no digits `0-9`, `%`, or `$`), distinct from displayed `text`.
- **Sentence**: for `measureScript`, a non-empty text span terminated by `.`, `?`, `!`, or end of chapter.
- **Outside need**: one or more newly created or building Playbook move versions (`buildStatus !== 'ready'`) waited on during `episode.material.moves` via `interrupt({ kind: 'outside', versionIds })`; the episode stays `producing` (keeps its slot) and polls via delayed `episode:resume` (`{ recheck: true }`).
- **Terminal run status / terminal event**: `runs.status` in `completed | failed | cancelled`, and the `run_events` row that transitioned it. A run has at most one terminal event and it is always its last event.
- **Superseded**: a worker job is superseded when its compare-and-set write updates 0 rows (`WHERE id = $episodeId AND active_run_id = $runId AND status = ANY($expected)`) or its event append is refused because the run is terminal or missing. A superseded job stops quietly without running further nodes, without writing anything more, without appending any event after the terminal event (including in `catch`/abort paths), resolves its BullMQ job without error, and enqueues `episode:admit`.
- **Job write**: any worker DB write through `EpisodeProductionStore` (`markStepRunning`, `saveOutput`, `saveCuts`, `updateCutMove`, `markHeld`, `markDone`, `markFailed`, `admitWaiting`, `sweepDead`, `failAbandonedRun`).
- **Held at its lock** (tests): write A runs on `gatedDb` until it is about to send its first `INSERT`/`UPDATE`/`DELETE`/`SELECT … FOR UPDATE|SHARE` and is paused by `WriteGate`; write B runs on `db` and commits; then A resumes.

---

## State × action tables

Each cell holds the resulting state or error (`CONFLICT`, `BAD_REQUEST`, `NOT_FOUND`) followed by the scenario id(s) that prove it. `n/a` states why the action does not apply in that state.

### Episode (`episodes` table)

| State | `produce` | `approveOutput` | `rework` | `retry` | `cancel` | `series.delete` / `channel.delete` | `episode:admit` | job: `saveOutput` / `saveCuts` | job: `markHeld` (gate) | job: `markDone` (`finish`) | job: task fails / stall / checkpointer error | job: checklist exhausted | `episode:sweep` | late write of superseded run | enqueue fails after commit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `planned` | `waiting` (`start`) REQ-video-001.S1; invalid plan → `BAD_REQUEST` / unapproved series → `CONFLICT` REQ-video-001.S2 | `CONFLICT` REQ-video-006.S2 | `CONFLICT` (`not started`) REQ-video-010.S3 | `CONFLICT` REQ-video-008.S2 | `CONFLICT` REQ-video-019.S5 | deleted (cascade) REQ-video-011.S6 | n/a: not waiting | n/a: no active run | n/a: no active run | n/a: no active run | n/a: no active run | n/a: no active run | n/a: not producing | 0 rows, unchanged REQ-video-011.S5 | `failed` (`failQueuedRun`) REQ-video-019.S7 |
| `waiting` (`start` / `resume` / `rework` / `retry`) | `CONFLICT` REQ-video-001.S3, REQ-video-019.S1 | earlier-step proposed → output `approved` REQ-video-006.S2; else `CONFLICT` REQ-video-006.S2 | `CONFLICT` (`busy`) REQ-video-010.S3 | `CONFLICT` REQ-video-008.S2 | `cancelled`, run `cancelled` REQ-video-019.S3, REQ-video-019.S5 | deleted (cascade) REQ-video-011.S6 | `producing` if `running < cap` REQ-video-002.S1, REQ-video-002.S3, REQ-video-019.S6 | n/a: not producing | n/a: not producing | n/a: not producing | n/a: not producing | n/a: not producing | n/a: not producing (CAS 0 rows) REQ-video-011.S7 | 0 rows, unchanged REQ-video-011.S2, REQ-video-011.S5 | `failed` (`failQueuedRun`) or `held` (`revertApprove`) REQ-video-019.S7, REQ-video-020.S3 |
| `producing` (running) | `CONFLICT` REQ-video-001.S3 | earlier-step proposed → output `approved` REQ-video-006.S2; else `CONFLICT` REQ-video-006.S2 | `CONFLICT` (`busy`) REQ-video-010.S3 | `CONFLICT` REQ-video-008.S2 | `cancelled`, run `cancelled` REQ-video-011.S1, REQ-video-011.S8, REQ-video-019.S5 | deleted, job stops quietly REQ-video-011.S6 | n/a: already producing | output/cuts saved REQ-video-003.S1, REQ-video-014.S1 | `held`, run `awaiting_approval`, slot freed REQ-video-002.S2, REQ-video-005.S1, REQ-video-020.S1 | `done`, run `completed`, slot freed REQ-video-005.S2, REQ-video-017.S2, REQ-video-020.S1 | `failed` (`checklistExhausted: false`), slot freed REQ-video-008.S1, REQ-video-021.S2, REQ-video-021.S4 | `failed` (`checklistExhausted: true`), slot freed REQ-video-004.S2 | `failed` if orphaned REQ-video-009.S1 | 0 rows, job stops REQ-video-011.S1, REQ-video-011.S3, REQ-video-021.S1 | n/a: already running |
| `producing` (waiting outside move) | `CONFLICT` REQ-video-001.S3 | `CONFLICT` REQ-video-006.S2 | `CONFLICT` (`busy`) REQ-video-010.S3 | `CONFLICT` REQ-video-008.S2 | `cancelled`, run `cancelled` REQ-video-011.S5 | deleted, job stops quietly REQ-video-011.S6 | n/a: keeps slot | `MoveUse` saved when move ready REQ-video-015.S2 | n/a: after material finishes | n/a: after assembly | `failed` (`episode.material.moves`) if move rejected/failed REQ-video-015.S3 | n/a: outside wait | untouched (delayed job present) REQ-video-009.S2 | 0 rows, job stops REQ-video-011.S5 | n/a: delayed recheck |
| `held` | `CONFLICT` REQ-video-001.S3 | output `approved`; if last owner output → `waiting` (`resume`) REQ-video-006.S1, REQ-video-019.S2 | `waiting` (`rework`, new run), old run `cancelled` REQ-video-010.S1, REQ-video-019.S3 | `CONFLICT` REQ-video-008.S2 | `cancelled`, paused run `cancelled` REQ-video-019.S3, REQ-video-019.S5 | deleted (cascade) REQ-video-011.S6 | n/a: not waiting | n/a: run paused | n/a: already held | n/a: run paused | n/a: run paused | n/a: run paused | n/a: not producing | 0 rows, unchanged REQ-video-011.S2, REQ-video-021.S1 | `revertApprove` restores `held` REQ-video-019.S7 |
| `failed` (task failure) | `CONFLICT` REQ-video-001.S3 | `CONFLICT` REQ-video-006.S2 | `waiting` (`rework`, new run) REQ-video-010.S1, REQ-video-019.S4 | `waiting` (`retry`, new run on same `threadId`) REQ-video-008.S1, REQ-video-019.S4, REQ-video-021.S3, REQ-video-021.S5 | `CONFLICT` REQ-video-019.S5 | deleted (cascade) REQ-video-011.S6 | n/a: not waiting | n/a: run terminal | n/a: run terminal | n/a: run terminal | n/a: run terminal | n/a: run terminal | n/a: not producing | 0 rows, unchanged REQ-video-011.S4 | `failed` (`failQueuedRun`) REQ-video-019.S7, REQ-video-019.S8 |
| `failed` (checklist exhausted) | `CONFLICT` REQ-video-001.S3 | `CONFLICT` REQ-video-006.S2 | `waiting` (`rework`, new run) REQ-video-010.S1 | `CONFLICT` (use Rework) REQ-video-008.S2 | `CONFLICT` REQ-video-019.S5 | deleted (cascade) REQ-video-011.S6 | n/a: not waiting | n/a: run terminal | n/a: run terminal | n/a: run terminal | n/a: run terminal | n/a: run terminal | n/a: not producing | 0 rows, unchanged REQ-video-011.S4 | n/a: nothing enqueued |
| `cancelled` | `waiting` (`start`, new `requestedAt`) REQ-video-001.S1, REQ-video-011.S5 | `CONFLICT` REQ-video-006.S2 | `CONFLICT` REQ-video-010.S3 | `CONFLICT` REQ-video-008.S2 | `CONFLICT` REQ-video-019.S5 | deleted (cascade) REQ-video-011.S6 | n/a: not waiting | 0 rows, stays `cancelled` REQ-video-011.S1 | 0 rows, stays `cancelled` REQ-video-011.S4 | 0 rows, stays `cancelled` REQ-video-011.S4 | 0 rows, stays `cancelled` REQ-video-011.S4 | 0 rows, stays `cancelled` REQ-video-011.S4 | 0 rows, stays `cancelled` REQ-video-011.S7 | 0 rows, stays `cancelled` REQ-video-011.S4, REQ-video-011.S5 | n/a: cancelled |
| `done` | `CONFLICT` REQ-video-001.S3 | earlier-step proposed → output `approved` REQ-video-006.S2 | `waiting` (`rework`, new run) REQ-video-010.S2 | `CONFLICT` REQ-video-008.S2 | `CONFLICT` REQ-video-019.S5 | deleted (cascade) REQ-video-011.S6 | n/a: not waiting | n/a: terminal | n/a: terminal | n/a: terminal | n/a: terminal | n/a: terminal | n/a: not producing | 0 rows, unchanged REQ-video-021.S1 | n/a: done |
| deleted / missing | `NOT_FOUND` REQ-video-001.S3 | `NOT_FOUND` REQ-video-022.S2 | `NOT_FOUND` REQ-video-022.S2 | `NOT_FOUND` REQ-video-022.S2 | `NOT_FOUND` REQ-video-022.S2 | n/a: missing | n/a: missing | 0 rows, job stops REQ-video-011.S6 | 0 rows, job stops REQ-video-011.S6 | 0 rows, job stops REQ-video-011.S6 | 0 rows, job stops REQ-video-011.S6 | 0 rows, job stops REQ-video-011.S6 | 0 rows, skipped REQ-video-011.S6 | 0 rows, job stops REQ-video-011.S6 | n/a: missing |

### EpisodeStep (`episode_steps` table)

| State | step starts | gate holds | gate passes / owner approves last | task fails / checklist exhausted | `rework` (this step) | `rework` (earlier step) | `retry` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `waiting` | `running` REQ-video-003.S1 | n/a: not running | n/a: not running | n/a: not running | `CONFLICT` (`not started`) REQ-video-010.S3 | stays `outdated`/`waiting` REQ-video-010.S1 | n/a: not failed |
| `running` | n/a: already running | `held` REQ-video-005.S1 | `done` REQ-video-003.S1, REQ-video-005.S2 | `failed` REQ-video-004.S2, REQ-video-008.S1 | `CONFLICT` (`busy`) REQ-video-010.S3 | `CONFLICT` (`busy`) REQ-video-010.S3 | n/a: not failed |
| `held` | n/a: paused | n/a: already held | `done` (on resume) REQ-video-006.S1, REQ-video-017.S2 | n/a: paused | `waiting` (`round + 1`) REQ-video-010.S1 | `outdated` REQ-video-010.S1 | n/a: not failed |
| `done` | n/a: completed | n/a: completed | n/a: completed | n/a: completed | `waiting` (`round + 1`) REQ-video-010.S2 | `outdated` REQ-video-010.S1 | n/a: not failed |
| `failed` | n/a: failed | n/a: failed | n/a: failed | n/a: already failed | `waiting` (`round + 1`) REQ-video-010.S1 | `outdated` REQ-video-010.S1 | `running` (on retry) REQ-video-008.S1 |
| `outdated` | `running` (when new run reaches step) REQ-video-010.S1 | n/a: outdated | n/a: outdated | n/a: outdated | `CONFLICT` (`not started`) REQ-video-010.S3 | stays `outdated` REQ-video-010.S1 | n/a: outdated |

### EpisodeOutput (`episode_outputs` table)

| State | `approveOutput` | job: checklist passes (`agent` / `owner`) | job: checklist exhausted | `rework` (this/earlier step) | late worker write |
| --- | --- | --- | --- | --- | --- |
| `drafting` | `CONFLICT` REQ-video-006.S2 | `approved` (`agent`) / `proposed` (`owner`) REQ-video-005.S1, REQ-video-005.S2 | `failed` REQ-video-004.S2 | `outdated` REQ-video-010.S1 | 0 rows, unchanged REQ-video-011.S1 |
| `proposed` (owner) | `approved` (`approvedBy: owner`) REQ-video-006.S1, REQ-video-006.S2 | n/a: already passed | n/a: already passed | `outdated` REQ-video-010.S1 | 0 rows, unchanged REQ-video-011.S2 |
| `approved` (agent / owner) | `CONFLICT` REQ-video-006.S2 | n/a: immutable to jobs | n/a: immutable to jobs | `outdated` REQ-video-010.S1 | 0 rows, never overwritten REQ-video-011.S3 |
| `outdated` | `CONFLICT` REQ-video-006.S2 | `drafting` → `proposed`/`approved` (new run) REQ-video-010.S1 | `failed` REQ-video-004.S2 | stays `outdated` REQ-video-010.S1 | 0 rows, unchanged REQ-video-011.S2 |
| `skipped` | `CONFLICT` REQ-video-006.S2 | n/a: out of scope | n/a: out of scope | `outdated` REQ-video-010.S1 | 0 rows, unchanged REQ-video-011.S1 |
| `failed` | `CONFLICT` REQ-video-006.S2 | n/a: needs rework/retry | n/a: already failed | `outdated` REQ-video-010.S1 | 0 rows, unchanged REQ-video-011.S4 |

### EpisodeRun (`runs` row)

| State | worker pickup | node step | pause at gate | approve resume | node error / stall / checkpointer error / enqueue fails | `finish` completes | owner `cancel` / `rework` / delete | event append after terminal | redelivered job |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `queued` | `running` REQ-video-003.S1 | n/a: follows pickup | n/a: follows pickup | n/a: needs `awaiting_approval` | `failed` (enqueue failed) REQ-video-019.S7, REQ-video-020.S3 | n/a: follows pickup | `cancelled` REQ-video-019.S5 | n/a: not terminal | first delivery: `running` REQ-video-003.S1 |
| `running` | n/a: deterministic jobId | `running`, `step` event REQ-video-007.S1 | `awaiting_approval` REQ-video-005.S1, REQ-video-020.S1 | n/a: needs `awaiting_approval` | `failed` REQ-video-004.S2, REQ-video-008.S1, REQ-video-009.S1, REQ-video-021.S2, REQ-video-021.S4 | `completed` REQ-video-005.S2, REQ-video-017.S2, REQ-video-020.S1 | `cancelled`, job stops REQ-video-011.S1, REQ-video-011.S8 | n/a: not terminal | no-op REQ-video-021.S1 |
| `awaiting_approval` | n/a: paused | n/a: paused | n/a: already paused | `running` → next step / `completed` REQ-video-006.S1, REQ-video-021.S3 | `failed` if resume fails REQ-video-021.S3, REQ-video-021.S4 | n/a: via resume | `cancelled` REQ-video-010.S1, REQ-video-019.S3 | n/a: not terminal | no-op REQ-video-021.S1 |
| `completed` | nothing REQ-video-021.S1 | n/a: terminal | n/a: terminal | `CONFLICT` REQ-video-006.S2 | n/a: terminal | n/a: terminal | `CONFLICT` REQ-video-019.S5 | refused REQ-video-021.S1 | no-op REQ-video-021.S1 |
| `failed` | nothing REQ-video-011.S4 | n/a: terminal | n/a: terminal | `CONFLICT` REQ-video-006.S2 | n/a: terminal | n/a: terminal | `rework` starts new run REQ-video-010.S1 | refused REQ-video-011.S4 | no-op REQ-video-011.S4 |
| `cancelled` | nothing REQ-video-011.S4 | n/a: terminal | n/a: terminal | `CONFLICT` REQ-video-019.S3 | n/a: terminal | n/a: terminal | `CONFLICT` REQ-video-019.S5 | refused REQ-video-011.S1, REQ-video-011.S8 | no-op REQ-video-011.S5 |

### EpisodeDetailPage & Series Episode Card (web)

| Episode state | Produce (series card) | Cancel | Approve output | Retry | Rework | Live SSE stream | Player / Draft |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `planned` | shown REQ-video-018.S3 | hidden REQ-video-018.S3 | hidden REQ-video-018.S1 | hidden REQ-video-018.S2 | hidden REQ-video-018.S1 | none REQ-video-018.S6 | none (`null` composition) REQ-video-016.S1 |
| `waiting` | hidden (`Waiting · Nth in line`) REQ-video-018.S3 | shown REQ-video-018.S5 | hidden REQ-video-018.S1 | hidden REQ-video-018.S2 | hidden REQ-video-018.S1 | none REQ-video-018.S6 | hidden before `cut-renders` REQ-video-016.S1 |
| `producing` | hidden REQ-video-018.S3 | shown REQ-video-018.S5 | hidden REQ-video-018.S1 | hidden REQ-video-018.S2 | hidden REQ-video-018.S1 | active run; reconnects from `afterSeq` with backoff (incl. empty close / failed reconnect), ignores other-run and pre-approve `awaiting_approval` events REQ-video-018.S6, REQ-video-018.S7 | shown once `cut-renders` exists REQ-video-016.S2 |
| `held` | hidden REQ-video-018.S3 | shown REQ-video-018.S5 | shown on `proposed` owner outputs only REQ-video-018.S1 | hidden REQ-video-018.S2 | shown on started steps REQ-video-018.S1 | none REQ-video-018.S6 | shown once `cut-renders` exists REQ-video-016.S2 |
| `failed` (task failure) | hidden REQ-video-018.S3 | hidden REQ-video-018.S2 | hidden REQ-video-018.S1 | shown (names `failedTask`) REQ-video-018.S2 | shown on started steps REQ-video-018.S2 | none REQ-video-018.S6 | shown if `cut-renders` exists REQ-video-016.S2 |
| `failed` (checklist exhausted) | hidden REQ-video-018.S3 | hidden REQ-video-018.S2 | hidden REQ-video-018.S1 | hidden, guides to Rework REQ-video-018.S2 | shown on started steps REQ-video-018.S2 | none REQ-video-018.S6 | shown if `cut-renders` exists REQ-video-016.S2 |
| `cancelled` | shown REQ-video-018.S3 | hidden REQ-video-018.S5 | hidden REQ-video-018.S1 | hidden REQ-video-018.S2 | hidden REQ-video-018.S5 | none REQ-video-018.S6 | hidden REQ-video-016.S1 |
| `done` | hidden REQ-video-018.S3 | hidden REQ-video-018.S1 | hidden REQ-video-018.S1 | hidden REQ-video-018.S2 | shown on started steps REQ-video-018.S1 | none REQ-video-018.S6 | player + draft link shown REQ-video-016.S2, REQ-video-017.S1 |
| any state, action pending | disabled REQ-video-018.S5 | disabled REQ-video-018.S5 | disabled REQ-video-018.S5 | disabled REQ-video-018.S5 | disabled REQ-video-018.S5 | unchanged REQ-video-018.S6 | unchanged REQ-video-018.S5 |
| any state, action errors (`CONFLICT` / enqueue fail) | re-reads server state; reports refresh failure if re-read fails REQ-video-018.S5, REQ-video-018.S7 | re-reads `episodes.get`; reports refresh failure if re-read fails REQ-video-018.S5, REQ-video-018.S7 | re-reads `episodes.get`; reports refresh failure if re-read fails REQ-video-018.S5, REQ-video-018.S7 | re-reads `episodes.get`; reports refresh failure if re-read fails REQ-video-018.S5, REQ-video-018.S7 | re-reads `episodes.get`; reports refresh failure if re-read fails REQ-video-018.S5, REQ-video-018.S7 | follows refreshed server state REQ-video-018.S5, REQ-video-018.S7 | follows refreshed server state REQ-video-018.S5, REQ-video-018.S7 |

---

## Repository port (`apps/api/src/domain/ports.ts`, `REQ-video-022`)

Every write method on `EpisodeRepository` and `ProductionSettingsRepository` is **required** (no optional methods, no pre-lock read passed back to a full-row `updateEpisode`). `DrizzleEpisodeRepository` and `InMemoryEpisodeRepository` (`apps/api/src/test/in-memory-episodes.ts`) implement identical semantics. Each write is one DB transaction that takes the required row lock (`SELECT … FOR UPDATE`) and decides solely from the locked row:

| Method | Intent | Under the lock | Returns |
| --- | --- | --- | --- |
| `getDetail(episodeId)` | read detail + steps + outputs + cuts + `linePosition` | read-only | `EpisodeDetail \| null` |
| `getCompositionProps(episodeId)` | build composition props from cuts, versions, MoveUses, narration | read-only | `EpisodeCompositionProps \| null` |
| `beginProduce(episodeId, { runId, traceId }, now)` | start production of `planned`/`cancelled` episode | locks episode + series + channel; validates `planned\|cancelled`, series `approved`, channel `planValidation.valid`; creates run + seq-1 `queued` event with `startInput`; sets `waiting`, `activeRunId = runId`, `threadId = runId`, `requestedAt = now`, `pendingAction = { kind: 'start' }`, 4 `episode_steps` (`waiting`) | `{ episode, runId, startInput, queuedEvent }` |
| `approveOutput(episodeId, outputId, { note? }, now)` | approve `proposed` output | locks episode + output; asserts episode not `planned\|failed\|cancelled` and output `proposed`; sets `approved`, `approvedBy = 'owner'`, `note`; if episode `held` and no `proposed` owner outputs remain in held step, sets episode `waiting`, `pendingAction = { kind: 'resume' }` (keeping `requestedAt`) | `{ episode, releasedGate: boolean }` |
| `beginRework(episodeId, { step, notes, runId, traceId }, now)` | rework from started step | locks episode + steps; refuses `producing\|waiting` (`"busy"`), `waiting\|outdated` step (`"not started"`), or `topic`; cancels any non-terminal active run (`cancelled` + terminal `cancelled` event); increments `step.round`, sets `step` `waiting`, later steps/outputs `outdated`, deletes cuts/MoveUses per step; creates new run + seq-1 `queued` event with `startInput`; sets `waiting`, `activeRunId = runId`, `threadId = runId`, `pendingAction = { kind: 'rework', fromStep: step, notes }` | `{ episode, runId, startInput, queuedEvent, cancelledEvent \| null }` |
| `beginRetry(episodeId, { runId, traceId }, now)` | retry transient task failure | locks episode; asserts `status === 'failed' && !checklistExhausted && activeRunId !== null && failedTask !== null`; reads `startInput` from previous run's seq-1 `queued` event; creates new `runId` (`queued`) + seq-1 `queued` event copying `startInput`; keeps `threadId` unchanged; increments `retryCount`, clears `failedTask`/`failedError`, sets `activeRunId = runId`, `status = 'waiting'`, `pendingAction = { kind: 'retry', failedTask }` | `{ episode, runId, threadId, failedTask, retryCount, startInput, queuedEvent }` |
| `cancelEpisode(episodeId, now)` | cancel `waiting`/`producing`/`held` episode | locks episode; asserts `waiting\|producing\|held`; cancels any non-terminal active run (`cancelled` + terminal `cancelled` event); sets `status = 'cancelled'`, `pendingAction = null` | `{ episode, cancelledEvent \| null }` |
| `failQueuedRun(episodeId, runId, failedTask, failedError, now)` | enqueue failed after commit | CAS on `active_run_id = runId` and `status = 'waiting'`: marks run `failed` + terminal `failed` event, episode `failed` (`checklistExhausted: false`) | `{ failedEvent \| null }` |
| `revertApprove(episodeId, runId, now)` | admit enqueue failed after gate release | CAS on `active_run_id = runId` and `status = 'waiting'` with `pendingAction.kind === 'resume'`: restores episode `held`, `pendingAction = null` | `void` |
| `getSettings()` | read `production_settings` | read-only | `ProductionSettings` |
| `updateSettings(input, now)` | update the sent settings | locks `production_settings` row; merges and validates the ranges; updates row | `ProductionSettings` |

---

## Concurrency

**Baseline (binding): the owner's action always wins.** Every worker write is compare-and-set on `episodes.active_run_id = $runId` and expected episode/step/output status (never including `approved` outputs), with cut/`MoveUse` inserts verifying the predicate under `episodes FOR UPDATE`. If 0 rows are updated or an event append is refused because the run is terminal/missing, the job is _superseded_: it stops quietly without writing anything more or appending any event after the terminal event, resolves without error, and enqueues `episode:admit`.

1. **Intent-only row-locked owner decisions (`REQ-video-019`, `REQ-video-022`)**: Every owner action locks its target row (`SELECT … FOR UPDATE`) inside one transaction before deciding; `EpisodesService` never passes a pre-lock read to a write method.
2. **Atomic run closure (`REQ-video-019` M2, `REQ-video-020` M1)**: `cancel` and `rework` transition any non-terminal active run to `cancelled` with a terminal `cancelled` event inside the SAME DB transaction as the episode update, then publish the `cancelled` event and Redis `cancel` control after commit.
3. **Serialized admission (`REQ-video-019` M3)**: `episode:admit` runs under `pg_advisory_xact_lock(hashtext('episode-admission'))`, guaranteeing `count(status = 'producing') <= episodes_in_production` across concurrent admissions and settings updates.
4. **Atomic pause / completion / failure (`REQ-video-020` M1)**: `markHeld` + `awaiting_approval`, `markDone` + `completed`, `markFailed` + `failed`, `sweepDead` + `failed`, and `failAbandonedRun` + `failed` each commit episode/step and run state in ONE transaction and publish terminal events to `eventBus`.
5. **At-least-once safety (`REQ-video-021`)**: Redelivered jobs whose run is past its claim are no-ops; stalled jobs (`maxStalledCount: 0`, validated `WORKER_LOCK_DURATION_MS >= 10000` with `lockRenewTime <= lockDuration/2`) go to `failAbandonedRun`; Retry creates a new `runId` on the same `threadId`, resumes durable approval decisions without re-holding, starts fresh from `startInput` when no checkpoint exists yet (after failed enqueue), and never records `episode.investigation.fact-sheet` when a resume job fails before the next step starts; checkpointer read errors (`getTuple` throwing) fail on `failedTask` and never restart from `investigation`; non-superseded claim DB errors reject so `failAbandonedRun` closes the run.

### Concurrency matrix

Every ordered pair of Video writes tested against real Postgres with controlled `WriteGate` (`interleave`) ordering:

| Held write A ↓ \ Committing write B → | `produce` | `approveOutput` | `rework` | `retry` | `cancel` | `updateSettings` | `series.delete` | `episode:admit` | job: `saveOutput` / `saveCuts` | job: `markHeld` / `markDone` / `markFailed` | job: `resume` / `retry` / redelivery | `episode:sweep` | `failQueuedRun` / `revertApprove` / `failAbandonedRun` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `produce` | A → `CONFLICT` REQ-video-019.S1 | n/a | n/a | n/a | B → `CONFLICT` on `planned`/`cancelled`, then A succeeds REQ-video-019.S5 | safe REQ-video-019.S6 | A → `NOT_FOUND` REQ-video-011.S6 | B sees committed `waiting` REQ-video-019.S6 | n/a | n/a | stale `run_1` ignored REQ-video-011.S5 | n/a | B CAS 0 rows (no-op) REQ-video-019.S9 |
| `approveOutput` | n/a | A → `CONFLICT` REQ-video-019.S2 | A → `CONFLICT` REQ-video-019.S3 | n/a | A → `CONFLICT` REQ-video-019.S3 | safe | A → `NOT_FOUND` REQ-video-011.S6 | B sees committed `waiting` REQ-video-019.S6 | B superseded (0 rows) REQ-video-011.S3 | earlier-step `approveOutput` + `markHeld`/`markDone` both succeed; `markFailed` → A `CONFLICT` REQ-video-011.S3 | B superseded REQ-video-011.S2 | B superseded (0 rows) REQ-video-011.S7 | B CAS 0 rows REQ-video-019.S9 |
| `rework` | n/a | A → `CONFLICT` (`busy`) if B released gate REQ-video-019.S3 | A → `CONFLICT` REQ-video-019.S4 | A → `CONFLICT` (`busy`) REQ-video-019.S4 | A → `CONFLICT` REQ-video-019.S3 | safe | A → `NOT_FOUND` REQ-video-011.S6 | B sees committed `waiting` REQ-video-019.S6 | n/a | n/a | B superseded (0 rows) REQ-video-011.S2 | B superseded (0 rows) REQ-video-011.S7 | B CAS 0 rows REQ-video-019.S9 |
| `retry` | n/a | n/a | A → `CONFLICT` REQ-video-019.S4 | A → `CONFLICT` REQ-video-019.S4 | A → `CONFLICT` REQ-video-019.S4 | safe | A → `NOT_FOUND` REQ-video-011.S6 | B sees committed `waiting` REQ-video-019.S6 | n/a | n/a | B superseded REQ-video-011.S4 | n/a | B CAS 0 rows REQ-video-019.S9 |
| `cancel` | B wins `waiting`, then A cancels it REQ-video-019.S5 | B releases gate, then A cancels it REQ-video-019.S3 | B creates `run_2`, then A cancels `run_2` REQ-video-019.S4 | B retries (`run_2`), then A cancels `run_2` REQ-video-019.S4 | A → `CONFLICT` REQ-video-019.S5 | safe | A → `NOT_FOUND` REQ-video-011.S6 | B admits, then A cancels REQ-video-019.S5 | B superseded (0 rows) REQ-video-011.S1 | B superseded (0 rows) REQ-video-011.S4 | B superseded (0 rows) REQ-video-011.S4 | B superseded (0 rows) REQ-video-011.S7 | B CAS 0 rows REQ-video-019.S9 |
| `updateSettings` | safe | safe | safe | safe | safe | last commit wins REQ-video-002.S3 | safe | serialized under cap REQ-video-019.S6 | safe | safe | safe | safe | safe |
| `series.delete` | B commits, then A deletes all rows REQ-video-019.S9 | B commits, then A deletes all rows REQ-video-019.S9 | B commits, then A deletes all rows REQ-video-019.S9 | B commits, then A deletes all rows REQ-video-019.S9 | B commits, then A deletes all rows REQ-video-019.S9 | safe | A → `NOT_FOUND` REQ-video-019.S9 | B admits, then A deletes all rows REQ-video-011.S6 | B writes, then A cascades REQ-video-011.S6 | B writes, then A cascades REQ-video-011.S6 | B writes, then A cascades REQ-video-011.S6 | B sweeps, then A cascades REQ-video-011.S6 | B cleans up, then A cascades REQ-video-019.S9 |
| `episode:admit` | B adds waiting, A admits ≤ cap REQ-video-019.S6 | B adds waiting, A admits ≤ cap REQ-video-019.S6 | B adds waiting, A admits ≤ cap REQ-video-019.S6 | B adds waiting, A admits ≤ cap REQ-video-019.S6 | A skips cancelled REQ-video-019.S5 | A respects new cap REQ-video-019.S6 | A skips deleted REQ-video-011.S6 | serialized by advisory lock REQ-video-019.S6 | safe | B frees slot, A admits next REQ-video-002.S2 | safe | B frees slot, A admits next REQ-video-009.S1 | B fails/reverts, A skips REQ-video-019.S9 |
| job: `saveOutput` / `saveCuts` | 0 rows, A superseded REQ-video-011.S5 | 0 rows, A superseded REQ-video-011.S3 | 0 rows, A superseded REQ-video-011.S2 | n/a | 0 rows, A superseded REQ-video-011.S1 | safe | 0 rows, A stops quietly REQ-video-011.S6 | safe | serial per run | n/a | redelivery no-op REQ-video-021.S1 | 0 rows if swept REQ-video-009.S1 | 0 rows if abandoned REQ-video-021.S2 |
| job: `markHeld` / `markDone` / `markFailed` | 0 rows, A superseded REQ-video-011.S5 | earlier-step `approveOutput` kept REQ-video-011.S3 | 0 rows, A superseded REQ-video-011.S2 | n/a | 0 rows, A superseded REQ-video-011.S4 | safe | 0 rows, A stops quietly REQ-video-011.S6 | safe | n/a | atomic 1-tx REQ-video-020.S1 | redelivery no-op REQ-video-021.S1 | 0 rows if swept REQ-video-009.S1 | 0 rows if abandoned REQ-video-021.S2 |
| job: `resume` / `retry` / redelivery | 0 rows, A superseded REQ-video-011.S5 | n/a | 0 rows, A superseded REQ-video-011.S2 | n/a | 0 rows, A superseded REQ-video-011.S4 | safe | 0 rows, A stops quietly REQ-video-011.S6 | safe | redelivery no-op REQ-video-021.S1 | redelivery no-op REQ-video-021.S1 | redelivery no-op REQ-video-021.S1 | 0 rows if swept REQ-video-009.S1 | 0 rows if abandoned REQ-video-021.S2 |
| `episode:sweep` | 0 rows, unchanged REQ-video-011.S7 | 0 rows, unchanged REQ-video-011.S7 | 0 rows, unchanged REQ-video-011.S7 | 0 rows, unchanged REQ-video-011.S7 | 0 rows, unchanged REQ-video-011.S7 | safe | 0 rows, skipped REQ-video-011.S6 | safe | 0 rows if moved on REQ-video-011.S7 | 0 rows if moved on REQ-video-011.S7 | skips delayed recheck REQ-video-009.S2 | idempotent CAS REQ-video-009.S1 | 0 rows if already failed REQ-video-021.S2 |
| `failQueuedRun` / `revertApprove` / `failAbandonedRun` | 0 rows, no-op REQ-video-019.S9 | 0 rows, no-op REQ-video-019.S9 | 0 rows, no-op REQ-video-019.S9 | 0 rows, no-op REQ-video-019.S9 | 0 rows, no-op REQ-video-019.S9 | safe | 0 rows, no-op REQ-video-019.S9 | 0 rows if admitted REQ-video-019.S9 | 0 rows if completed/held REQ-video-021.S2 | 0 rows if completed/held REQ-video-021.S2 | 0 rows if already terminal REQ-video-021.S2 | 0 rows if swept REQ-video-021.S2 | idempotent CAS REQ-video-019.S8 |

---

## Cross-cutting v3 requirements

| v3 Requirement / Standard Check | Satisfied by (Video Stage 4) |
| --- | --- |
| `[REQ-no-lost-work]` | `REQ-video-005` (durable PostgresSaver gates surviving worker restart), `REQ-video-008` (checkpointed Retry without re-running completed tasks), `REQ-video-011` (CAS worker writes; owner always wins), `REQ-video-019` (row-locked owner actions & failed-enqueue cleanup), `REQ-video-021` (at-least-once idempotency, stalled-job recovery, durable approval retry, strict checkpointer read errors) |
| `[REQ-proposed-approved]` | `REQ-video-005` (owner outputs stay `proposed` and hold at gate; agent outputs `approved`; later steps consume both), `REQ-video-006` (owner approval releases gate), `REQ-video-011` (approved outputs never overwritten by jobs), `REQ-video-017` (release ends at approval) |
| `[RULE-steps-shown]` / `[REQ-no-dead-items]` | `REQ-video-007` (resumable SSE with canonical task names + channel activity), `REQ-video-008` (exact `failedTask` + targeted Retry), `REQ-video-009` (`episode:sweep` clears orphaned runs), `REQ-video-019` (closed runs on cancel/rework and failed enqueue), `REQ-video-020` (atomic entity+run transitions, published terminal events), `REQ-video-021` (`failAbandonedRun` on stalled jobs) |
| `[REQ-action-feedback]` | `REQ-video-001` (immediate `waiting` state before return), `REQ-video-018` (`useActionToast` on all mutations, disabled controls while pending) |
| `[REQ-easy-ui]` ("what it shows is always true") | `REQ-video-002` (accurate `linePosition`), `REQ-video-003` (visible `skipped` rows for out-of-scope kinds), `REQ-video-016` (one shared `buildEpisodeCompositionProps` for Player and render), `REQ-video-018` (server state re-read on error, SSE reconnect with `afterSeq` and other-run isolation), `REQ-video-020` (entity and run state always agree) |
| `[RULE-checklist-gate]` | `REQ-video-004` (every built output passes checklist up to `maxRounds = 3`; exhaustion stops episode with `checklistExhausted: true`), `REQ-video-008` (blind Retry refused on exhaustion), `REQ-video-012` (`SCRIPT_DEFAULT_CHECKLIST` + `measureScript`), `REQ-video-014` (`measureShotList`), `REQ-video-017` (`VIDEO_CORE_CHECKLIST` + `measureVideo`), `REQ-video-018` (Retry hidden on exhaustion) |
| Migrations check (`docs/spec-standard.md` §5) | Stage 4 green adds `apps/api/drizzle/0009_video_tables.sql` (journal `idx: 9`, `tag: "0009_video_tables"`, `when: 1795970340503` — strictly greater than `0008_playbook_version_thread`'s `1795970310503` and in the past; the file was renumbered from `0008` when Playbook's `0008` landed, keeping its SQL byte-identical — altering `episodes` to add `requested_at`, `pending_action`, `current_step`, `active_run_id`, `thread_id`, `retry_count`, `failed_task`, `failed_error`, `checklist_exhausted` and creating `episode_steps`, `episode_outputs`, `cuts`, `production_settings`), recorded in `scripts/migrations.lock.json` via `node scripts/migrations-check.mjs --record` and verified by `pnpm migrations:check`. |
