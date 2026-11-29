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
   `fromStep`). Admission runs after Produce / gate release / rework / settings change (API enqueues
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
14. **Owner action always wins.** Owner actions: Produce, approve output, rework, retry, cancel, and
    Stage 2/3 deletes (series rework/delete, channel delete). Every owner action that touches a
    running or paused run **closes it first**: in one transaction it sets `runs.status = 'cancelled'`,
    sets the episode's new state and new `active_run_id` (or `null`), then publishes the Stage 1
    cancel signal for that run. Every worker write goes through `EpisodeProductionStore` as
    compare-and-set: `UPDATE … WHERE episode_id = $1 AND active_run_id = $runId AND status = ANY($expected)`
    (and, for an output row, `AND status = ANY($expectedOutputStatus)`); cut / MoveUse inserts are
    made in a transaction that first locks the episode row `FOR UPDATE` and checks the same
    predicate. **0 rows updated ⇒ `SupersededError`**: the handler stops the graph, emits
    `cancelled` (`reason: 'superseded'`), writes nothing else (no failure, no status, no output),
    and enqueues `episode:admit`. Approved outputs are never overwritten by a job
    (`expectedOutputStatus` never includes `approved`).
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
- `ProductionSettingsSchema { episodesInProduction: int 1..10 }`.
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
| `production.updateSettings` | `PUT /production/settings`                              | `ProductionSettingsSchema`       | `ProductionSettingsSchema`                |

`CancelledEventSchema` gains optional `reason: z.enum(['owner', 'superseded']).optional()` (non-breaking).

---

## Worker & Domain Agent

### `episode-production` graph (`packages/domain-agent/src/episode-production/`)

- `EPISODE_PRODUCTION_GRAPH_VERSION = '1.0.0'`, `thread_id = runId`.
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
- `features/production-settings/ProductionSettingsPage.tsx`: episodes-in-production number input.
- Routes: `routes/episodes/$episodeId.tsx`, `routes/settings/index.tsx`, nav link `Settings` in `__root.tsx`.
