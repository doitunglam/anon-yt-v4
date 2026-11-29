# Design: Playbook (Stage 3 Core Rebuild)

## Architectural Alignment & Layer Rules

This change adheres strictly to the monorepo layer boundaries in `AGENTS.md` and `docs/architecture-design.md`:

| Package / App           | Layer            | Responsibilities in Stage 3                                                                                                                                                                                                                                                                  | Forbidden Imports                                                                   |
| ----------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `packages/contract`     | Contract         | Zod schemas for Move, MoveVersion, MoveSlot, MoveBeat, MoveSample, MoveUse, SceneNeed, MoveCard, MoveReviewRun, and oRPC `contract.playbook.*` procedures (including `moveEvents` SSE `eventIterator`), plus regenerated `openapi.json`.                                                     | Anything except `zod` and `@orpc/*`.                                                |
| `packages/agent-events` | Events           | Add `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` BullMQ job payload schemas and constants (reusing `AGENT_JOBS_QUEUE` and `AgentEvent` union).                                                                                                                   | `apps/*`.                                                                           |
| `packages/domain-agent` | Domain Agent     | Versioned `playbook-move` LangGraph `StateGraph` (`PLAYBOOK_MOVE_GRAPH_VERSION = '1.0.0'`), `MoveBuilderModelPort`, `PlaybookMovePersistencePort`, deterministic `FakeMoveBuilderModel`, and `MOVE_DEFAULT_CHECKLIST`.                                                                       | `apps/*`, direct DB/HTTP clients inside graph nodes (nodes call only domain ports). |
| `apps/api`              | `domain`         | Pure `PlaybookMove`, `MoveVersion`, `MoveUse` domain types, `PLAYBOOK_DEFAULTS`, `moveCards`, `matchMoveCards`, `validateMoveUse`, status transition & retry guards, domain errors, and `PlaybookRepository` + `PlaybookJobQueue` ports.                                                     | NestJS, Drizzle, DB, BullMQ, LangChain.                                             |
| `apps/api`              | `application`    | `PlaybookService` orchestrating move/version CRUD, `resolveSceneNeed` (pull or create), `buildVersion`, `approveVersion`, `rejectVersion`, `reviseMove`, `retryMoveBuild`, `createMoveUse`/`listMoveUses`, and retry-resilient SSE `streamMoveEvents`.                                       | NestJS decorators, Drizzle SQL.                                                     |
| `apps/api`              | `infrastructure` | Drizzle schema (`playbook_moves`, `playbook_move_versions`, `playbook_move_uses`), migration SQL, `DrizzlePlaybookRepository`, and `BullMqJobQueue` extensions with deterministic `jobId`s for `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry`.                     | —                                                                                   |
| `apps/api`              | `interface`      | `PlaybookController` implementing `contract.playbook.*` via `@orpc/nest`, error mapping in `errors.ts`, wired in `tokens.ts` and `app.module.ts`.                                                                                                                                            | Direct DB access.                                                                   |
| `apps/worker`           | Worker           | Dispatches `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` on `AGENT_JOBS_QUEUE`, compiles `playbook-move` with `PostgresSaver` (`langgraph` schema), persists drafted versions & approvals via `PlaybookMoveStore`, and emits `AgentEvent`s + PII-safe OTel spans. | Direct API imports.                                                                 |
| `apps/web`              | `shared`         | Reuses `shared/api` (oRPC client picks up `contract.playbook.*`) and `shared/ui` (`ToastProvider`, `useActionToast`).                                                                                                                                                                        | Feature modules.                                                                    |
| `apps/web`              | `features`       | `features/playbook-list` (`PlaybookListPage`: move cards + Scene Need Pull-or-Create tester) and `features/playbook-detail` (`PlaybookDetailPage`: versions, spec, scoped checklist, live SSE, Approve/Reject/Revise/Retry, Move Uses, and `@remotion/player` `MovePreviewPlayer`).          | Direct oRPC client import outside `shared/api`, cross-feature imports.              |
| `apps/web`              | `routes`         | Adds top-level `Playbook` nav link in `__root.tsx`; adds thin routes `routes/playbook/index.tsx` and `routes/playbook/$moveId.tsx`.                                                                                                                                                          | Business logic.                                                                     |

---

## Key Design Decisions & Ambiguity Resolutions

1. **Global Shared Library vs. Per-Channel Scope (`[DES-playbook-shared]`)**
   - Neither `playbook_moves` nor `playbook_move_versions` carries a `channel_id`. Every channel draws from the same shared library. The Playbook page sits at top-level `/playbook` beside `/channels`.

2. **Data-Driven Remotion Preview in Browser (`[REQ-video-frameworks]`, `[DES-remotion-player]`)**
   - In v3, agents wrote arbitrary TSX components executed inside a bubblewrap/headless-Chrome animation worker. In v4 Stage 3 (core scope, no bubblewrap render worker), untrusted agent code must never run in the browser.
   - **Resolution**: A `MoveVersion` stores declarative presentation data (`slots`, `variants`, `beats`, and a `sample` with `narrationText`, `variant`, `fills`, and `anchors`). `apps/web` adds `remotion` and `@remotion/player` (4.x, Free License) and renders a fixed, data-driven `MovePreviewComposition` inside `<Player>` directly from the `MoveVersion` (or any selected `MoveUse`). Beat start frames are computed deterministically at 30 fps from `PLAYBOOK_DEFAULTS.timing` (`fast: 0.3s`, `moderate: 0.6s`, `slow: 1.2s`) and `holdSec`, and each beat renders an element marked `data-beat="<name>"`.

3. **Move Version Lifecycle & Status Transitions at Enqueue Time (`[DES-move-approval]`, Series review lessons)**
   - A `MoveVersion` separates editorial approval status (`status: 'proposed' | 'approved' | 'rejected'`) from build/review execution status (`buildStatus: 'idle' | 'building' | 'ready' | 'failed'`).
   - Whenever an API procedure enqueues a worker job (`resolveSceneNeed` create path, `buildVersion`, `reviseMove`, `approveVersion` resuming a paused run, or `retryMoveBuild`), the API updates `buildStatus = 'building'` (and clears `reviewRun` on new build runs, or clears `failedTask`/`failedError` on retry) **before** returning. Concurrent or duplicate clicks immediately receive `CONFLICT`.
   - Every BullMQ enqueue passes a deterministic `jobId`:
     - Start: `${runId}-playbook-move-start`
     - Resume: `${runId}-playbook-move-resume`
     - Retry: `${runId}-playbook-move-retry-${retryAttempt}` (using a monotonic `retryCount` column or timestamp/attempt counter stored on the version, or `${runId}-playbook-move-retry-${failedTask}-${retryCount}`) so double-clicks on the same failure never enqueue duplicate retries while subsequent failures on the same run remain retryable.

4. **Move Versions Always Require Owner Approval (`[DES-move-approval]`)**
   - Unlike `series-plan` (which respects a channel's `approver: 'owner' | 'agent'` setting), playbook moves belong to no channel and every new move version **always** waits for the owner's Approve after passing `MOVE_DEFAULT_CHECKLIST`.
   - When the checklist passes, `playbook-move` persists `buildStatus: 'ready'`, `status: 'proposed'`, `sample`, and `reviewRun`, then pauses at `approval_gate` (`interrupt()`).
   - Calling `playbook.approveVersion` enqueues `playbook-move:resume` (`Command({ resume: { approved: true, note } })`), runs `playbook.move.finalize`, and sets `status: 'approved'`, `buildStatus: 'ready'`. (If a ready, checklist-passed version has `activeRunId === null`, e.g. seeded directly, `approveVersion` approves it directly.)
   - Calling `playbook.rejectVersion` is allowed only on `proposed` versions (never `approved`), cancels any paused run, and immediately sets `status: 'rejected'`, `buildStatus: 'idle'`.

5. **Targeted Task Retry vs. Checklist-Exhausted Failure (`[RULE-steps-shown]`, Series review lessons)**
   - Each LangGraph node has a canonical task name: `playbook.move.draft`, `playbook.move.measure`, `playbook.move.review`, `playbook.move.revise`, `playbook.move.finalize`.
   - Transient node errors set `buildStatus = 'failed'`, `failedTask`, `failedError`; `playbook.retryMoveBuild` resumes `thread_id: runId` from the Postgres checkpoint so earlier succeeded nodes are not re-executed.
   - Checklist-exhausted stops (`maxRounds` reached with unticked items) set `buildStatus = 'failed'`, `failedTask = 'playbook.move.review'`, `reviewRun.passed = false`. `assertCanRetryMoveBuild` rejects blind retry on a checklist-exhausted failure with `CONFLICT` (and the UI hides the Retry button, prompting the owner to **Revise** with notes).
   - `playbook.moveEvents` (SSE) replays `run_events` after `afterSeq` and does **not** close the stream on a historical `failed` event while `version.buildStatus === 'building'` so live retry events stream uninterrupted.

6. **Move Use Forward Compatibility Without Stage 4 `cuts` Table (`[DEF-move-use]`)**
   - Stage 4 (`cuts`) does not exist yet. `playbook_move_uses` stores `cut_ref` (`text NOT NULL`) plus optional `episode_id` (`REFERENCES episodes(id) ON DELETE SET NULL`) so Stage 3 can create, validate, query, and preview `MoveUse` records as pure data without blocking on Stage 4.

7. **Core `MOVE_DEFAULT_CHECKLIST` (Scoped to Stage 3 Core Functionality)**
   - Adapted from v3 `tasks/move-build.md` with out-of-scope craft/contact-sheet items trimmed to core behavioral checks:
     1. `"Move name, intent, and slots are general and contain no episode, company, or specific number"`
     2. `"Intent and evidence types align with the scene need and define clear useWhen / avoidWhen guidance"`
     3. `"All required slots declare valid material kinds and character limits where text is shown"`
     4. `"Every beat uses a valid timing token (fast, moderate, or slow) and positive hold duration"`
     5. `"Sample fills every required slot with matching material and anchors every anchored beat to a valid narration word"`

8. **Scene Need Matching Heuristics (`[DES-pull-or-create]`)**
   - Pure deterministic matching in `apps/api/src/domain/playbook.ts`:
     - Builds active cards via `moveCards(movesWithVersions)`: one card per move `key` — highest `versionNumber` with `status === 'approved'`, else highest `versionNumber` with `status === 'proposed'`; `rejected` versions are excluded.
     - Filters cards where `card.evidenceTypes.includes(need.evidence)` AND every `slot` with `slot.required === true` has `need.materialKinds.includes(slot.material)` (if `need.materialKinds.length > 0`).
     - Ranks matching cards by: `status === 'approved'` first, then token overlap between `need.intent` and `card.name + ' ' + card.intent + ' ' + card.useWhen`, then alphabetically by `name`.
     - If at least one card matches → returns `outcome: 'pulled'` with the top card, `matchedVersionId`, `suggestedVariant: card.variants[0]`, and `candidates`.
     - If no card matches → creates a general move + `v1` proposed version and enqueues `playbook-move:start`.

---

## Data Model (Drizzle / Postgres)

Added to `apps/api/src/infrastructure/db/schema.ts` and generated as a new Drizzle migration under `apps/api/drizzle/`:

### `playbook_moves`

| Column       | SQL Type      | Constraints              | Notes                                               |
| ------------ | ------------- | ------------------------ | --------------------------------------------------- |
| `id`         | `text`        | `PRIMARY KEY`            | Generated via `EntityIdGenerator`.                  |
| `key`        | `text`        | `NOT NULL UNIQUE`        | Kebab-case unique identifier (e.g. `number-lands`). |
| `name`       | `text`        | `NOT NULL`               | Title Case, general name (1–120 chars, no digits).  |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | —                                                   |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Updated on every write.                             |

- **Unique Index**: `playbook_moves_key_uidx` on `(key)`.

### `playbook_move_versions`

| Column           | SQL Type      | Constraints                                                | Notes                                                                |
| ---------------- | ------------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| `id`             | `text`        | `PRIMARY KEY`                                              | Generated via `EntityIdGenerator`.                                   |
| `move_id`        | `text`        | `NOT NULL REFERENCES playbook_moves(id) ON DELETE CASCADE` | Owning move.                                                         |
| `version_number` | `integer`     | `NOT NULL`                                                 | 1-based monotonic version (`1, 2, ...`).                             |
| `status`         | `text`        | `NOT NULL DEFAULT 'proposed'`                              | `'proposed' \| 'approved' \| 'rejected'`.                            |
| `build_status`   | `text`        | `NOT NULL DEFAULT 'idle'`                                  | `'idle' \| 'building' \| 'ready' \| 'failed'`.                       |
| `intent`         | `text`        | `NOT NULL`                                                 | One-sentence viewer takeaway.                                        |
| `evidence_types` | `jsonb`       | `NOT NULL`                                                 | `EvidenceType[]` (non-empty).                                        |
| `use_when`       | `text`        | `NOT NULL DEFAULT ''`                                      | Guidance for when this move fits.                                    |
| `avoid_when`     | `text`        | `NOT NULL DEFAULT ''`                                      | Guidance for when to avoid this move.                                |
| `carries`        | `text`        | `NOT NULL DEFAULT 'graphic'`                               | `'graphic' \| 'text'`.                                               |
| `family`         | `text`        | `NOT NULL DEFAULT 'document'`                              | `'document' \| 'illustration'`.                                      |
| `slots`          | `jsonb`       | `NOT NULL DEFAULT '[]'`                                    | `MoveSlot[]` (`{ name, material, maxChars, required }`).             |
| `variants`       | `jsonb`       | `NOT NULL DEFAULT '["default"]'`                           | `string[]` (non-empty).                                              |
| `beats`          | `jsonb`       | `NOT NULL DEFAULT '[]'`                                    | `MoveBeat[]` (`{ name, anchor, timing, holdSec }`).                  |
| `sample`         | `jsonb`       | `NULL`                                                     | `MoveSample \| null` (`{ narrationText, variant, fills, anchors }`). |
| `review_run`     | `jsonb`       | `NULL`                                                     | `MoveReviewRun \| null` (`{ passed, rounds: ReviewRound[] }`).       |
| `notes`          | `text`        | `NULL`                                                     | Revision notes or scene-need provenance.                             |
| `active_run_id`  | `text`        | `NULL REFERENCES runs(id) ON DELETE SET NULL`              | Latest `runs.id` for SSE, approve resume, and retry.                 |
| `retry_count`    | `integer`     | `NOT NULL DEFAULT 0`                                       | Incremented per targeted retry for deterministic retry `jobId`s.     |
| `failed_task`    | `text`        | `NULL`                                                     | Canonical task name when `build_status = 'failed'`.                  |
| `failed_error`   | `text`        | `NULL`                                                     | Human-readable failure reason when `build_status = 'failed'`.        |
| `created_at`     | `timestamptz` | `NOT NULL DEFAULT now()`                                   | —                                                                    |
| `updated_at`     | `timestamptz` | `NOT NULL DEFAULT now()`                                   | Updated on every write.                                              |

- **Unique Index**: `playbook_move_versions_move_id_version_uidx` on `(move_id, version_number)`.
- **Index**: `playbook_move_versions_status_idx` on `(status)`.

### `playbook_move_uses`

| Column            | SQL Type      | Constraints                                                        | Notes                                                      |
| ----------------- | ------------- | ------------------------------------------------------------------ | ---------------------------------------------------------- |
| `id`              | `text`        | `PRIMARY KEY`                                                      | Generated via `EntityIdGenerator`.                         |
| `move_version_id` | `text`        | `NOT NULL REFERENCES playbook_move_versions(id) ON DELETE CASCADE` | Pinned move version (`[DEF-move-use]`).                    |
| `cut_ref`         | `text`        | `NOT NULL`                                                         | Cut identifier (forward-compatible with Stage 4 `cuts`).   |
| `episode_id`      | `text`        | `NULL REFERENCES episodes(id) ON DELETE SET NULL`                  | Optional Stage 2 episode reference.                        |
| `variant`         | `text`        | `NOT NULL`                                                         | Chosen variant from the pinned version's `variants`.       |
| `fills`           | `jsonb`       | `NOT NULL DEFAULT '[]'`                                            | `MoveSlotFill[]` (`{ slot, kind, text, refs: string[] }`). |
| `anchors`         | `jsonb`       | `NOT NULL DEFAULT '[]'`                                            | `BeatAnchor[]` (`{ beat, wordIndex: number }`).            |
| `created_at`      | `timestamptz` | `NOT NULL DEFAULT now()`                                           | —                                                          |
| `updated_at`      | `timestamptz` | `NOT NULL DEFAULT now()`                                           | —                                                          |

- **Indexes**: `playbook_move_uses_version_idx` on `(move_version_id)`, `playbook_move_uses_cut_ref_idx` on `(cut_ref)`.

---

## Contract (`packages/contract`)

Add `packages/contract/src/playbook-schemas.ts` (re-exported from `index.ts`), add `contract.playbook` in `packages/contract/src/contract.ts`, and regenerate `packages/contract/openapi.json`.

### Shared Enums & Value Schemas

- `EvidenceTypeSchema`: `z.enum(['source-proof', 'mechanism', 'magnitude', 'consequence', 'context'])`
- `MoveCarriesSchema`: `z.enum(['graphic', 'text'])`
- `MoveFamilySchema`: `z.enum(['document', 'illustration'])`
- `MaterialKindSchema`: `z.enum(['filing-excerpt', 'figure', 'series', 'headline', 'phrase'])` (core Stage 3 kinds; gated real-image kinds `photo`/`map`/`character` are out of scope)
- `BeatAnchorKindSchema`: `z.enum(['subject-word', 'number-spoken', 'clause-start', 'none'])`
- `TimingTokenSchema`: `z.enum(['fast', 'moderate', 'slow'])`
- `MoveVersionStatusSchema`: `z.enum(['proposed', 'approved', 'rejected'])`
- `MoveBuildStatusSchema`: `z.enum(['idle', 'building', 'ready', 'failed'])`
- `PlaybookMoveTaskNameSchema`: `z.enum(['playbook.move.draft', 'playbook.move.measure', 'playbook.move.review', 'playbook.move.revise', 'playbook.move.finalize'])`
- `MoveSlotSchema`: `{ name, material: MaterialKindSchema, maxChars: z.number().int().positive().nullable(), required: z.boolean() }`
- `MoveBeatSchema`: `{ name, anchor: BeatAnchorKindSchema, timing: TimingTokenSchema, holdSec: z.number().positive().max(30) }`
- `MoveSlotFillSchema`: `{ slot: string, kind: MaterialKindSchema, text: string, refs: string[] }`
- `BeatAnchorSchema`: `{ beat: string, wordIndex: z.number().int().nonnegative() }`
- `MoveSampleSchema`: `{ narrationText: string, variant: string, fills: MoveSlotFillSchema[], anchors: BeatAnchorSchema[] }`
- `MoveReviewRunSchema`: `{ passed: boolean, rounds: ReviewRoundSchema[] }`
- `MoveVersionSummarySchema` / `MoveVersionDetailSchema`
- `MoveCardSchema`: `{ moveId, versionId, key, name, versionNumber, status, buildStatus, intent, evidenceTypes, useWhen, avoidWhen, carries, family, slots, variants, beats, failedTask }`
- `MoveDetailSchema`: `{ id, key, name, activeVersionId, versions: MoveVersionDetailSchema[], createdAt, updatedAt }`
- `SceneNeedInputSchema`: `{ intent, feel, evidence: EvidenceTypeSchema, materialKinds: MaterialKindSchema[], anchors?: number[], cutRef?: string }`
- `ResolveSceneNeedOutputSchema`: discriminated union on `outcome`:
  - `{ outcome: 'pulled', matchedMove: MoveCardSchema, matchedVersionId: string, suggestedVariant: string, candidates: MoveCardSchema[] }`
  - `{ outcome: 'created', runId: string, move: MoveDetailSchema, version: MoveVersionDetailSchema }`
- `MoveUseSchema`: `{ id, moveVersionId, cutRef, episodeId, variant, fills, anchors, createdAt, updatedAt }`

### oRPC Procedures (`contract.playbook`)

| Procedure                   | Method & Path                                 | Input                                                                                                                | Output                                                                    | Purpose                                                                          |
| --------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `playbook.listMoves`        | `GET /playbook/moves`                         | —                                                                                                                    | `MoveCardSchema[]`                                                        | List shared playbook move cards (one per move key, sorted by name).              |
| `playbook.createMove`       | `POST /playbook/moves`                        | `{ key, name, intent, evidenceTypes, useWhen?, avoidWhen?, carries?, family?, slots, variants, beats, startBuild? }` | `{ move: MoveDetailSchema, runId: string \| null }`                       | Create a new shared move with `v1` `proposed` version (optionally start build).  |
| `playbook.getMove`          | `GET /playbook/moves/{moveId}`                | `{ moveId }`                                                                                                         | `MoveDetailSchema`                                                        | Get move detail with all versions (newest first) and their review runs/samples.  |
| `playbook.resolveSceneNeed` | `POST /playbook/resolve-scene-need`           | `SceneNeedInputSchema`                                                                                               | `ResolveSceneNeedOutputSchema`                                            | Pull a matching existing move or create a new proposed move and enqueue build.   |
| `playbook.buildVersion`     | `POST /playbook/versions/{versionId}/build`   | `{ versionId, notes? }`                                                                                              | `{ runId: string, version: MoveVersionDetailSchema }`                     | Enqueue `playbook-move:start` for an `idle` or `failed` proposed version.        |
| `playbook.approveVersion`   | `POST /playbook/versions/{versionId}/approve` | `{ versionId, note? }`                                                                                               | `{ ok: boolean, runId: string \| null, status: MoveVersionStatusSchema }` | Approve a `proposed` & `ready` checklist-passed version (resumes paused run).    |
| `playbook.rejectVersion`    | `POST /playbook/versions/{versionId}/reject`  | `{ versionId, note? }`                                                                                               | `{ ok: boolean, version: MoveVersionDetailSchema }`                       | Reject a `proposed` version (never an `approved` version).                       |
| `playbook.reviseMove`       | `POST /playbook/moves/{moveId}/revise`        | `{ moveId, notes }`                                                                                                  | `{ runId: string, version: MoveVersionDetailSchema }`                     | Create `v(n+1)` `proposed` version from latest spec and enqueue build.           |
| `playbook.retryMoveBuild`   | `POST /playbook/versions/{versionId}/retry`   | `{ versionId }`                                                                                                      | `{ runId: string, failedTask: string }`                                   | Targeted retry of `failedTask` from Postgres checkpoint (guards exhausted loop). |
| `playbook.moveEvents`       | `GET /playbook/versions/{versionId}/events`   | `{ versionId, afterSeq? }`                                                                                           | `eventIterator(AgentEventSchema)`                                         | Resumable SSE stream of move-build events (survives retries on same `runId`).    |
| `playbook.createMoveUse`    | `POST /playbook/uses`                         | `{ moveVersionId, cutRef, episodeId?, variant, fills, anchors }`                                                     | `MoveUseSchema`                                                           | Validate and persist a cut's use of a pinned move version as data.               |
| `playbook.listMoveUses`     | `GET /playbook/versions/{versionId}/uses`     | `{ versionId }`                                                                                                      | `MoveUseSchema[]`                                                         | List all recorded cut `MoveUse`s pinned to a move version.                       |

---

## Worker & Domain Agent (`packages/domain-agent`, `apps/worker`)

### LangGraph `playbook-move` Graph (`packages/domain-agent/src/playbook-move/`)

- **Version**: `PLAYBOOK_MOVE_GRAPH_VERSION = '1.0.0'`
- **State (`PlaybookMoveGraphState`)**:
  - Inputs: `moveId`, `versionId`, `key`, `name`, `versionNumber`, `mode` (`'create' | 'revise'`), `sceneNeed`, `initialSpec`, `ownerNotes`, `checklist`, `maxRounds` (default `3`).
  - Working state: `draft` (`MoveVersionDraft | null`: spec + `sample`), `measureProblems` (`string[]`), `round` (`number`), `reviewRounds` (`ReviewRound[]`), `checklistPassed` (`boolean`), `approvalDecision` (`{ approved: boolean; note?: string } | null`), `outcome` (`'pending' | 'approved' | 'unapproved' | 'rejected'`).
- **Nodes & Canonical Task Names**:
  1. `draft` (`playbook.move.draft`): Calls `MoveBuilderModelPort.draftMove(...)` to generate/refine the general move spec and `sample` (narration sentence, fills for all required slots, beat anchors).
  2. `measure` (`playbook.move.measure`): Deterministic code checks: no digits in `name`/`intent`, non-empty `evidenceTypes`/`variants`/`beats`, valid `timing` tokens & positive `holdSec`, `sample` fills every required slot with matching `material` kind within `maxChars`, and every anchored beat maps to a valid word index in `sample.narrationText`.
  3. `review` (`playbook.move.review`): Calls `MoveBuilderModelPort.reviewMove(...)` against `MOVE_DEFAULT_CHECKLIST` + `measureProblems`. Appends `ReviewRound`.
  4. `revise` (`playbook.move.revise`): Calls `MoveBuilderModelPort.reviseMove(...)` with failed criteria and reviewer notes; increments `round` and loops back to `measure`.
  5. `approval_gate` (`playbook.move.approval_gate`): Reached only when `checklistPassed === true`. Persists `buildStatus: 'ready'`, `status: 'proposed'`, updated spec/`sample`/`reviewRun`, then calls `interrupt(...)` (`awaiting_approval`).
  6. `finalize` (`playbook.move.finalize`): Reached only when owner resumes with `{ approved: true }`. Persists `status: 'approved'`, `buildStatus: 'ready'`.
- **Routing**:
  - `START` → `draft` → `measure` → `review`
  - After `review`:
    - If `allPassed` → `approval_gate`
    - If `!allPassed && round < maxRounds` → `revise` → `measure`
    - If `!allPassed && round >= maxRounds` → `END` (`outcome: 'unapproved'`; worker persists `buildStatus: 'failed'`, `failedTask: 'playbook.move.review'`, `reviewRun.passed: false`)
  - After `approval_gate`:
    - If `approvalDecision.approved` → `finalize` → `END`
    - Else → `END` (`outcome: 'rejected'`)

### BullMQ Dispatch (`apps/worker/src/`)

- Adds `playbook-move-store.ts` and `playbook-move-handler.ts`, registered in `worker.ts` alongside `series-plan` and skeleton `jobs`.
- Handles `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` on `AGENT_JOBS_QUEUE` using `PostgresSaver` (`thread_id: runId`).
- Wraps each node in a PII-safe OTel span carrying only `aio.run_id`, `aio.move_id`, `aio.move_version_id`, `aio.task_name`, `aio.round`.

---

## Frontend (`apps/web`)

### Dependencies

- Add `remotion` and `@remotion/player` (pinned 4.x Free License) to `apps/web/package.json`.

### Routes (`apps/web/src/routes/`)

- `routes/__root.tsx`: add `<Link to="/playbook" className="app-nav__link">Playbook</Link>` in primary navigation.
- `routes/playbook/index.tsx`: renders `<PlaybookListPage />`.
- `routes/playbook/$moveId.tsx`: renders `<PlaybookDetailPage moveId={moveId} />`.

### Features (`apps/web/src/features/`)

- `features/playbook-list/PlaybookListPage.tsx`:
  - Queries `playbook.listMoves()`.
  - Renders header, "Test Scene Need (Pull or Create)" form (`intent`, `feel`, `evidence`, `materialKinds`) calling `playbook.resolveSceneNeed` with `useActionToast` (showing pulled match link or navigating/linking to newly created move), and responsive grid of move cards (or `"No moves yet"` empty state).
- `features/playbook-detail/`:
  - `MovePreviewComposition.tsx`: fixed Remotion composition rendering `<AbsoluteFill>` paper canvas, variant header, slot fills (formatted by `material` kind), and animated beats timed by `PLAYBOOK_DEFAULTS.timing` (`fast: 0.3s`, `moderate: 0.6s`, `slow: 1.2s`) and `holdSec` at 30 fps with `data-beat="<name>"` attributes.
  - `MovePreviewPlayer.tsx`: wraps `@remotion/player` `<Player>` with variant selector and optional `MoveUse` source selector (previewing either the version's `sample` or any recorded `MoveUse`).
  - `PlaybookDetailPage.tsx`: queries `playbook.getMove({ moveId })` and `playbook.listMoveUses({ versionId })`, subscribes to `playbook.moveEvents({ versionId })` over SSE whenever `buildStatus === 'building'`, renders version switcher, Remotion preview player, slots/variants/beats spec, scoped **Move Checklist** card, live SSE progress / exact-task failure + **Retry** banner (hiding Retry on checklist-exhausted failures), **Approve** / **Reject** / **Revise** controls (`useActionToast`), and **Move Uses** list + create form.
