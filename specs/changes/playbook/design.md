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
| `thread_id`      | `text`        | `NULL`                                                     | Stable LangGraph `thread_id` holding the version's checkpoints; set once on the version's first build run and never changed (migration `0008`). |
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

---

## Definitions

Every rule in the playbook specs that depends on one of these terms means exactly this:

- **Move version editorial status** (`status`): `proposed` (draft/under review/awaiting owner approval), `approved` (permanently locked after owner approval), or `rejected` (discarded by owner; excluded from active move cards and new move uses).
- **Build status** (`buildStatus`): `idle` (no build running or version was rejected), `building` (a build, retry, or approve-resume job is queued or running on `activeRunId`), `ready` (checklist passed; waiting for owner approval if `proposed`, or locked if `approved`), `failed` (the active run ended with a task error or checklist exhaustion).
- **Approving (intermediate state)**: `status = 'proposed'` and `buildStatus = 'building'` after `approveVersion` committed on a paused version (`activeRunId !== null`), until `playbook.move.finalize` commits `status = 'approved'`, `buildStatus = 'ready'` (or fails with `failedTask = 'playbook.move.finalize'`, or the owner calls `rejectVersion`). The UI never shows `Approved` while approving.
- **Active move card**: for each move `key`, the highest `versionNumber` with `status === 'approved'`, else the highest `versionNumber` with `status === 'proposed'`. Moves with only `rejected` versions produce no active card.
- **General move name**: a Title Case string (1–120 chars) containing **no digits** (`/\d/` forbidden) and no episode/company-specific identifiers.
- **Duplicate move key**: two `createMove` calls targeting the same `key` (exact string equality on unique index `playbook_moves_key_uidx`).
- **Checklist-exhausted failure**: `status = 'proposed'`, `buildStatus = 'failed'`, `failedTask = 'playbook.move.review'`, `reviewRun !== null`, `reviewRun.passed === false`, and `reviewRun.rounds.length > 0`. Cannot be blindly retried; the owner must `reviseMove` with notes.
- **Task failure**: `status = 'proposed'`, `buildStatus = 'failed'`, with a non-null `activeRunId` and `failedTask`, that is NOT a _checklist-exhausted failure_ (e.g. transient node error or failed enqueue).
- **Terminal run status / terminal event**: `runs.status` in `completed | failed | cancelled`, and the `run_events` row that set it. A run has at most one terminal event and it is its last event.
- **Superseded**: a worker job is superseded when its compare-and-set version write updates 0 rows (`WHERE id = $v AND active_run_id = $r AND status = 'proposed' AND build_status = 'building'`) or its event append is refused because the run is terminal or missing. A superseded job stops quietly without running further nodes, without writing anything more, without appending any event (including in `catch` / abort paths), and resolves its BullMQ job without error.
- **Job version write**: any `UPDATE playbook_move_versions` issued by the worker (`saveDraft`, `markReadyForApproval`, `markApproved`, `markFailed`).
- **Event append**: `RunEventStore.emit` / `appendRunEvent` — inserts into `run_events` and updates `runs.status` under the `runs` row lock only when the run is not terminal.
- **Held at its lock** (tests): write A runs until it is about to send its first write or locking statement (`INSERT` / `UPDATE` / `DELETE` / `SELECT … FOR UPDATE|SHARE`) and is paused by `WriteGate`; write B runs and commits; then A resumes.
- **Version thread** (`playbook_move_versions.thread_id`): the LangGraph `thread_id` holding the version's `PostgresSaver` checkpoints. Every fresh build (`createMove` with `startBuild`, `resolveSceneNeed` create, `buildVersion` on an `idle` or `failed` version, `reviseMove`) starts a new checkpoint thread and sets `thread_id = runId` in the same transaction; only `retryMoveBuild` keeps the existing `thread_id` across retries of that build attempt. Both `playbook-move:resume` and `playbook-move:retry` job payloads carry the version's current `threadId`, and the worker uses `threadId ?? runId`.

---

## State × action tables

Each cell holds the resulting state or error (`CONFLICT`, `BAD_REQUEST`, `NOT_FOUND`) followed by the scenario id(s) that prove it. `n/a` states why the action does not apply in that state.

### MoveVersion (`playbook_move_versions`)

| State (`status` + `buildStatus`) | `buildVersion` | `approveVersion` | `rejectVersion` | `reviseMove` (on parent move) | `retryMoveBuild` | `createMoveUse` | job: `saveDraft` | job: `markReadyForApproval` | job: `markApproved` (`finalize`) | job: task fails (`markFailed`) | job: checklist exhausted | late write of superseded run | enqueue fails after commit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `proposed` + `idle` | `proposed` + `building` REQ-playbook-003.S5, REQ-playbook-017.S5, REQ-playbook-017.S9 | `CONFLICT` REQ-playbook-003.S4 | `rejected` + `idle` REQ-playbook-003.S4 | creates `v(n+1)` `building` REQ-playbook-003.S1 | `CONFLICT` REQ-playbook-011.S3 | `MoveUse` persisted REQ-playbook-004.S1 | n/a: no active run | n/a: no active run | n/a: no active run | n/a: no active run | n/a: no active run | 0 rows, unchanged REQ-playbook-016.S6 | n/a: nothing enqueued in idle |
| `proposed` + `building` (start / retry) | `CONFLICT` REQ-playbook-003.S3 | `CONFLICT` REQ-playbook-003.S4 | `rejected` + `idle`, run `cancelled` REQ-playbook-017.S8, REQ-playbook-018.S2, REQ-playbook-019.S2 | `CONFLICT` (version building) REQ-playbook-003.S3 | `CONFLICT` REQ-playbook-011.S3 | `MoveUse` persisted REQ-playbook-004.S1 | draft stored REQ-playbook-007.S1 | `proposed` + `ready`, run `awaiting_approval` REQ-playbook-008.S3, REQ-playbook-018.S1 | n/a: finalize runs only after approve | `proposed` + `failed` (exact `failedTask`, also on stall or checkpointer read error) REQ-playbook-011.S1, REQ-playbook-018.S1, REQ-playbook-020.S3, REQ-playbook-020.S4 | `proposed` + `failed` (`playbook.move.review`) REQ-playbook-008.S1 | 0 rows, unchanged REQ-playbook-016.S1, REQ-playbook-020.S1 | `proposed` + `failed`, run `failed` (published) REQ-playbook-017.S7, REQ-playbook-019.S2 |
| `proposed` + `building` (approving) | `CONFLICT` REQ-playbook-003.S3 | `CONFLICT` REQ-playbook-017.S3 | `rejected` + `idle`, run `cancelled` REQ-playbook-017.S4, REQ-playbook-016.S3 | `CONFLICT` (version building) REQ-playbook-003.S3 | `CONFLICT` REQ-playbook-011.S3 | `MoveUse` persisted REQ-playbook-004.S1 | n/a: resume runs only finalize | n/a: already passed review | `approved` + `ready`, run `completed` REQ-playbook-009.S2, REQ-playbook-012.S1, REQ-playbook-018.S1, REQ-playbook-020.S6, REQ-playbook-020.S8 | `proposed` + `failed` (`failedTask = playbook.move.finalize`, also on stall) REQ-playbook-009.S3, REQ-playbook-020.S4 | n/a: review already passed | 0 rows, unchanged REQ-playbook-016.S3 | reverted to `proposed` + `ready` REQ-playbook-017.S7 |
| `proposed` + `ready` (paused) | `CONFLICT` REQ-playbook-003.S3 | approving (`proposed` + `building`, on stored `threadId`) REQ-playbook-009.S1, REQ-playbook-020.S6, REQ-playbook-020.S8; seeded (`activeRunId: null`) → `approved` REQ-playbook-009.S4 | `rejected` + `idle`, paused run `cancelled` REQ-playbook-003.S2, REQ-playbook-018.S2 | creates `v(n+1)` `building` REQ-playbook-003.S1 | `CONFLICT` REQ-playbook-011.S3 | `MoveUse` persisted REQ-playbook-004.S1 | n/a: run is paused | n/a: run is paused | n/a: run is paused | n/a: run is paused | n/a: run is paused | 0 rows, unchanged REQ-playbook-016.S2 | n/a: nothing enqueued while paused |
| `proposed` + `failed` (task failure) | `proposed` + `building` (fresh run, new `thread_id = runId`, `startInput` stored) REQ-playbook-003.S5, REQ-playbook-019.S1, REQ-playbook-020.S9, REQ-playbook-020.S10 | `CONFLICT` REQ-playbook-008.S2 | `rejected` + `idle` REQ-playbook-003.S4 | creates `v(n+1)` `building` REQ-playbook-003.S1 | `proposed` + `building` (resumes stored `threadId`; after `finalize` failure resumes with durable Approve) REQ-playbook-011.S2, REQ-playbook-017.S5, REQ-playbook-020.S2, REQ-playbook-020.S7, REQ-playbook-020.S10 | `MoveUse` persisted REQ-playbook-004.S1 | n/a: run is terminal | n/a: run is terminal | n/a: run is terminal | n/a: run is terminal | n/a: run is terminal | 0 rows, unchanged REQ-playbook-016.S7 | n/a: nothing enqueued while failed |
| `proposed` + `failed` (checklist exhausted) | `proposed` + `building` (fresh run, new `thread_id = runId`) REQ-playbook-003.S5, REQ-playbook-020.S9 | `CONFLICT` REQ-playbook-008.S2 | `rejected` + `idle` REQ-playbook-003.S4 | creates `v(n+1)` `building` REQ-playbook-003.S1 | `CONFLICT` (use Revise) REQ-playbook-011.S2, REQ-playbook-011.S3 | `MoveUse` persisted REQ-playbook-004.S1 | n/a: run is terminal | n/a: run is terminal | n/a: run is terminal | n/a: run is terminal | n/a: run is terminal | 0 rows, unchanged REQ-playbook-016.S7 | n/a: nothing enqueued while failed |
| `approved` + `ready` | `CONFLICT` REQ-playbook-003.S1 | `CONFLICT` REQ-playbook-003.S1 | `CONFLICT` REQ-playbook-003.S1 | creates `v(n+1)` `building`, `v1` untouched REQ-playbook-003.S1, REQ-playbook-017.S2 | `CONFLICT` REQ-playbook-011.S3 | `MoveUse` persisted REQ-playbook-004.S1 | n/a: immutable | n/a: immutable | n/a: immutable | n/a: immutable | n/a: immutable | 0 rows, unchanged REQ-playbook-012.S4 | n/a: immutable |
| `rejected` + `idle` | `CONFLICT` REQ-playbook-003.S3 | `CONFLICT` REQ-playbook-003.S4 | `CONFLICT` REQ-playbook-003.S3 | creates `v(n+1)` `building` REQ-playbook-003.S1 | `CONFLICT` REQ-playbook-011.S3 | `CONFLICT` REQ-playbook-004.S2, REQ-playbook-017.S6 | 0 rows, stays `rejected` REQ-playbook-016.S1 | 0 rows, stays `rejected` REQ-playbook-016.S2 | 0 rows, stays `rejected` REQ-playbook-016.S3 | 0 rows, stays `rejected` REQ-playbook-016.S4 | 0 rows, stays `rejected` REQ-playbook-016.S4 | 0 rows, stays `rejected` REQ-playbook-016.S7 | n/a: rejected |
| deleted / missing | `NOT_FOUND` REQ-playbook-001.S4 | `NOT_FOUND` REQ-playbook-001.S4 | `NOT_FOUND` REQ-playbook-001.S4 | `NOT_FOUND` REQ-playbook-001.S4 | `NOT_FOUND` REQ-playbook-001.S4 | `NOT_FOUND` REQ-playbook-001.S4 | 0 rows, job stops REQ-playbook-016.S8 | 0 rows, job stops REQ-playbook-016.S8 | 0 rows, job stops REQ-playbook-016.S8 | 0 rows, job stops REQ-playbook-016.S8 | 0 rows, job stops REQ-playbook-016.S8 | 0 rows, job stops REQ-playbook-016.S8 | n/a: missing |

### Playbook run (`runs` row)

| State | worker pickup | node step | pause at `approval_gate` | approve (`resume` job) | node error / checklist exhausted / enqueue fails | finalize completes | owner `rejectVersion` | event append after terminal | redelivered job |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `queued` | `running` REQ-playbook-008.S3 | n/a: follows pickup | n/a: follows pickup | n/a: needs `awaiting_approval` | `failed` (enqueue failed) REQ-playbook-017.S7 | n/a: follows pickup | `cancelled` REQ-playbook-017.S8 | n/a: not terminal | first delivery: `running` REQ-playbook-008.S3 |
| `running` | n/a: deterministic jobId | `running`, `step` event REQ-playbook-010.S1 | `awaiting_approval` REQ-playbook-008.S3, REQ-playbook-018.S1 | n/a: needs `awaiting_approval` | `failed` REQ-playbook-008.S1, REQ-playbook-011.S1, REQ-playbook-009.S3 | `completed` REQ-playbook-009.S2, REQ-playbook-018.S1 | `cancelled`, job stops REQ-playbook-016.S1, REQ-playbook-016.S5, REQ-playbook-017.S8 | n/a: not terminal | no-op REQ-playbook-012.S4, REQ-playbook-020.S1, REQ-playbook-020.S5 |
| `awaiting_approval` | n/a: paused | n/a: paused | n/a: already paused | `running` (`resumed`) → `completed` REQ-playbook-009.S2, REQ-playbook-012.S1 | `failed` (`playbook.move.finalize`) if resume fails REQ-playbook-009.S3 | n/a: via resume | `cancelled` REQ-playbook-003.S2, REQ-playbook-018.S2 | n/a: not terminal | n/a: paused |
| `completed` | nothing REQ-playbook-012.S4 | n/a: terminal | n/a: terminal | `CONFLICT` REQ-playbook-003.S1 | n/a: terminal | n/a: terminal | `CONFLICT` (version approved) REQ-playbook-003.S1 | refused REQ-playbook-012.S4 | nothing REQ-playbook-012.S4 |
| `failed` | nothing REQ-playbook-016.S7 | n/a: terminal | n/a: terminal | `CONFLICT` REQ-playbook-008.S2 | n/a: terminal | n/a: terminal | unchanged REQ-playbook-003.S4 | refused REQ-playbook-016.S4 | nothing REQ-playbook-016.S7 |
| `cancelled` | nothing REQ-playbook-016.S6 | n/a: terminal | n/a: terminal | `CONFLICT` REQ-playbook-017.S4 | n/a: terminal | n/a: terminal | `CONFLICT` (already rejected) REQ-playbook-003.S3 | refused REQ-playbook-016.S2, REQ-playbook-016.S5 | nothing REQ-playbook-016.S6 |

### MoveUse (`playbook_move_uses`)

| Version state | `createMoveUse` (valid) | `createMoveUse` (invalid variant / slot / anchor) | `reviseMove` to `v(n+1)` |
| --- | --- | --- | --- |
| `proposed` | persisted pinned to version REQ-playbook-004.S1 | `BAD_REQUEST`, no row REQ-playbook-004.S2 | existing uses stay pinned to `v(n)` REQ-playbook-004.S1 |
| `approved` | persisted pinned to version REQ-playbook-004.S1 | `BAD_REQUEST`, no row REQ-playbook-004.S2 | existing uses stay pinned to `v(n)` REQ-playbook-004.S1 |
| `rejected` | `CONFLICT`, no row REQ-playbook-004.S2, REQ-playbook-017.S6 | `CONFLICT`, no row REQ-playbook-004.S2 | n/a: rejected version has no new uses |

### Playbook Detail Page (web)

| Version state | Build Version | Approve | Reject | Retry | Revise Move | Live SSE stream |
| --- | --- | --- | --- | --- | --- | --- |
| `proposed` + `idle` | shown REQ-playbook-014.S1 | hidden REQ-playbook-014.S1 | shown REQ-playbook-014.S1 | hidden REQ-playbook-014.S1 | shown REQ-playbook-014.S1 | none; cleared on version switch REQ-playbook-014.S4 |
| `proposed` + `building` (or approving) | hidden REQ-playbook-014.S1 | hidden REQ-playbook-014.S1 | shown REQ-playbook-014.S1 | hidden REQ-playbook-014.S1 | disabled REQ-playbook-014.S1 | active run; reconnects from `afterSeq`, ignores other-run events and re-reads REQ-playbook-014.S1, REQ-playbook-014.S5 |
| `proposed` + `ready` (`reviewRun.passed`) | hidden REQ-playbook-014.S1 | shown REQ-playbook-014.S1 | shown REQ-playbook-014.S1 | hidden REQ-playbook-014.S1 | shown REQ-playbook-014.S1 | none REQ-playbook-014.S1 |
| `proposed` + `failed` (task failure) | hidden REQ-playbook-014.S2 | hidden REQ-playbook-014.S2 | shown REQ-playbook-014.S2 | shown (names `failedTask`) REQ-playbook-014.S2 | shown REQ-playbook-014.S2 | none REQ-playbook-014.S2 |
| `proposed` + `failed` (checklist exhausted) | hidden REQ-playbook-014.S2 | hidden REQ-playbook-014.S2 | shown REQ-playbook-014.S2 | hidden, guides to Revise REQ-playbook-014.S2 | shown REQ-playbook-014.S2 | none REQ-playbook-014.S2 |
| `approved` + `ready` | hidden REQ-playbook-014.S1 | hidden REQ-playbook-014.S1 | hidden REQ-playbook-014.S1 | hidden REQ-playbook-014.S1 | shown REQ-playbook-014.S1 | none REQ-playbook-014.S1 |
| `rejected` + `idle` | hidden REQ-playbook-014.S4 | hidden REQ-playbook-014.S4 | hidden REQ-playbook-014.S4 | hidden REQ-playbook-014.S4 | shown REQ-playbook-014.S4 | none REQ-playbook-014.S4 |
| any state, action pending | disabled REQ-playbook-014.S4 | disabled REQ-playbook-014.S4 | disabled REQ-playbook-014.S4 | disabled REQ-playbook-014.S4 | disabled REQ-playbook-014.S4 | unchanged REQ-playbook-014.S4 |
| any state, action errors (`CONFLICT`) | re-reads move detail REQ-playbook-014.S4 | re-reads move detail REQ-playbook-014.S4 | re-reads move detail REQ-playbook-014.S4 | re-reads move detail REQ-playbook-014.S4 | re-reads move detail REQ-playbook-014.S4 | follows refreshed server state REQ-playbook-014.S4 |

---

## Repository port (`apps/api/src/domain/ports.ts`, `REQ-playbook-019`)

Every write method on `PlaybookRepository` is **required** (no optional methods, no `updateVersion` full-row fallback), implemented identically by `DrizzlePlaybookRepository` and the in-memory test double. Each write is one DB transaction that takes the required row lock (`SELECT … FOR UPDATE`) and decides solely from the locked row:

| Method | Intent | Under the lock | Returns |
| --- | --- | --- | --- |
| `createMoveWithVersion(move, version, run?)` | new move + `v1` (optionally `startBuild`) | inserts move + `v1` (+ run & seq-1 `queued` event carrying `startInput`, sets `thread_id = runId` when `startBuild`); maps `23505` on `playbook_moves_key_uidx` to `PlaybookConflictError` | `{ move, version, startInput?, queuedEvent? }` |
| `beginBuildVersion(versionId, { runId, traceId, notes? }, now)` | build `idle`/`failed` version | locks parent move `FOR UPDATE` before checking for another `building` version, then locks version `FOR UPDATE`; asserts `proposed` + `idle|failed` and no other version `building`; inserts run + seq-1 `queued` event carrying `startInput`; sets `building` and sets `thread_id = runId` (new checkpoint thread for this fresh build) | `{ move, version, startInput, queuedEvent }` |
| `beginReviseMove(moveId, { versionId, runId, traceId, notes }, now)` | create `v(n+1)` and build | locks parent move `FOR UPDATE`; asserts no version `building`; inserts `v(n+1)` `building` with `thread_id = runId` + run + seq-1 `queued` event carrying `startInput` | `{ move, version, startInput, queuedEvent }` |
| `approveVersion(versionId, now)` | approve `ready` version | locks version; asserts `proposed` + `ready` + `reviewRun.passed`; if `activeRunId` is set, asserts run `awaiting_approval` and sets `building` (_approving_), returning stored `threadId` (`thread_id ?? activeRunId`); else sets `approved` directly | `{ version, runId, threadId }` |
| `rejectVersion(versionId, { note? }, now)` | reject `proposed` version | locks version; asserts `proposed`; cancels any non-terminal active run (`runs.status = 'cancelled'` + terminal `cancelled` event); sets `status = 'rejected'`, `buildStatus = 'idle'` | `{ version, cancelledEvent \| null }` |
| `beginRetryMoveBuild(versionId, { runId, traceId }, now)` | retry transient failure | locks parent move `FOR UPDATE` before checking for another `building` version, then locks version `FOR UPDATE`; asserts `proposed` + task failure (not checklist-exhausted); creates a new run on the version's stored `threadId` (never overwriting `thread_id`), increments `retryCount`, inherits `startInput` in seq-1 `queued` event, sets `building` | `{ version, failedTask, threadId, retryCount, startInput, queuedEvent }` |
| `failQueuedRun(versionId, runId, failedTask, failedError, now)` | enqueue failed | compare-and-set on `active_run_id = runId` and `building`: marks run `failed` + terminal `failed` event, version `failed` | `{ failedEvent \| null }` |
| `revertApprove(versionId, runId, now)` | resume enqueue failed | compare-and-set on `active_run_id = runId` and `building`: restores `build_status = 'ready'` | — |
| `createMoveUse(use)` | record cut use | locks target version `FOR SHARE`; asserts not `rejected` and validates variant/slots/anchors; inserts `playbook_move_uses` | `PlaybookMoveUse` |

---

## Concurrency

**Baseline (binding): the owner's action always wins.** Every worker write is compare-and-set on `(id = $versionId, active_run_id = $runId, status = 'proposed', build_status = 'building')`. If 0 rows are updated (or the run's event append is refused because the run is terminal), the job is _superseded_: it stops quietly without writing anything more and resolves without error.

1. **Row-locked owner decisions (`REQ-playbook-017` M1)**: Every owner mutation runs inside one DB transaction that locks the target row (`playbook_moves` for `reviseMove`, `playbook_move_versions` for `buildVersion`/`approveVersion`/`rejectVersion`/`retryMoveBuild`/`createMoveUse`) before validating and writing. `createMove` translates Postgres unique-key violations (`23505` on `playbook_moves_key_uidx`) to `PlaybookConflictError` (`CONFLICT`).
2. **Owner reject closes the run atomically (`REQ-playbook-003` M5, `REQ-playbook-017` M2)**: `rejectVersion` sets `status = 'rejected'`, `build_status = 'idle'`, AND updates any non-terminal active run (`queued`, `running`, `awaiting_approval`) to `runs.status = 'cancelled'` with a terminal `cancelled` event in `run_events` inside the SAME DB transaction. Redis `cancel` control and `cancelled` event publish happen after commit.
3. **Compare-and-set job writes (`REQ-playbook-016` M1–M2)**: `saveDraft`, `markReadyForApproval`, `markApproved`, and `markFailed` all guard on `WHERE id = $v AND active_run_id = $r AND status = 'proposed' AND build_status = 'building'`. `clearFailure` is removed (the worker never writes `build_status = 'building'`). Pause (`markReadyForApproval` + `awaiting_approval`), finalize (`markApproved` + `completed`), and failure (`markFailed` + `failed`) commit version and run updates in ONE transaction (`REQ-playbook-018` M2).
4. **Superseded jobs stop quietly (`REQ-playbook-016` M3–M4)**: On 0 rows updated or `RunSupersededError`, the worker runs no further node, appends no event (including in `catch` / abort paths), never records `failed`, and resolves its BullMQ job without error.
5. **Enqueue failures never leave a version `building` (`REQ-playbook-017` M3)**: Failed enqueue after commit calls `failQueuedRun` (marks run + version `failed` with `"Could not queue the job: <reason>"`) for start/build/revise/retry, or `revertApprove` (restores `build_status = 'ready'`) for `approveVersion`.
6. **Accurate resume failure attribution (`REQ-playbook-009` M4)**: Any failure during `playbook-move:resume` (even before `playbook.move.finalize` starts) records `failedTask = 'playbook.move.finalize'`, never `'playbook.move.draft'`.

### Repository port (`apps/api/src/domain/ports.ts`, `REQ-playbook-019`)

Every write method on `PlaybookRepository` is **required** (no optional methods, no `updateVersion` full-row fallback), implemented identically by `DrizzlePlaybookRepository` and the in-memory test double. Each write is one DB transaction that takes the required row lock (`SELECT … FOR UPDATE`) and decides solely from the locked row:

| Method | Intent | Under the lock | Returns |
| --- | --- | --- | --- |
| `createMoveWithVersion(move, version, run?)` | new move + `v1` (optionally `startBuild`) | inserts move + `v1` (+ run & seq-1 `queued` event carrying `startInput`, sets `thread_id = runId` when `startBuild`); maps `23505` on `playbook_moves_key_uidx` to `PlaybookConflictError` | `{ move, version, startInput?, queuedEvent? }` |
| `beginBuildVersion(versionId, { runId, traceId, notes? }, now)` | build `idle`/`failed` version | locks parent move `FOR UPDATE` before checking for another `building` version, then locks version `FOR UPDATE`; asserts `proposed` + `idle|failed` and no other version `building`; inserts run + seq-1 `queued` event carrying `startInput`; sets `building` and sets `thread_id = runId` (new checkpoint thread for this fresh build) | `{ move, version, startInput, queuedEvent }` |
| `beginReviseMove(moveId, { versionId, runId, traceId, notes }, now)` | create `v(n+1)` and build | locks parent move `FOR UPDATE`; asserts no version `building`; inserts `v(n+1)` `building` with `thread_id = runId` + run + seq-1 `queued` event carrying `startInput` | `{ move, version, startInput, queuedEvent }` |
| `approveVersion(versionId, now)` | approve `ready` version | locks version; asserts `proposed` + `ready` + `reviewRun.passed`; if `activeRunId` is set, asserts run `awaiting_approval` and sets `building` (_approving_), returning stored `threadId` (`thread_id ?? activeRunId`); else sets `approved` directly | `{ version, runId, threadId }` |
| `rejectVersion(versionId, { note? }, now)` | reject `proposed` version | locks version; asserts `proposed`; cancels any non-terminal active run (`runs.status = 'cancelled'` + terminal `cancelled` event); sets `status = 'rejected'`, `buildStatus = 'idle'` | `{ version, cancelledEvent \| null }` |
| `beginRetryMoveBuild(versionId, { runId, traceId }, now)` | retry transient failure | locks parent move `FOR UPDATE` before checking for another `building` version, then locks version `FOR UPDATE`; asserts `proposed` + task failure (not checklist-exhausted); creates a new run on the version's stored `threadId` (never overwriting `thread_id`), increments `retryCount`, inherits `startInput` in seq-1 `queued` event, sets `building` | `{ version, failedTask, threadId, retryCount, startInput, queuedEvent }` |
| `failQueuedRun(versionId, runId, failedTask, failedError, now)` | enqueue failed | compare-and-set on `active_run_id = runId` and `building`: marks run `failed` + terminal `failed` event, version `failed` | `{ failedEvent \| null }` |
| `revertApprove(versionId, runId, now)` | resume enqueue failed | compare-and-set on `active_run_id = runId` and `building`: restores `build_status = 'ready'` | — |
| `createMoveUse(use)` | record cut use | locks target version `FOR SHARE`; asserts not `rejected` and validates variant/slots/anchors; inserts `playbook_move_uses` | `PlaybookMoveUse` |

---

## Concurrency matrix

Key races tested against real Postgres with controlled `WriteGate` interleaving:

| Held write A ↓ \ Committing write B → | `createMove` (same key) | `reviseMove` (same move) | `approveVersion` | `rejectVersion` | `buildVersion` / `retryMoveBuild` |
| --- | --- | --- | --- | --- | --- |
| `createMove` | A → `CONFLICT` REQ-playbook-017.S1 | n/a | n/a | n/a | n/a |
| `reviseMove` | n/a | A → `CONFLICT` REQ-playbook-017.S2 | safe (different versions) | safe (different versions) | A → `CONFLICT` if B sets `building` REQ-playbook-003.S3 |
| `approveVersion` | n/a | safe (different versions) | A → `CONFLICT` REQ-playbook-017.S3 | A → `CONFLICT` REQ-playbook-017.S4 | n/a |
| `rejectVersion` | n/a | safe (different versions) | B succeeds, then A supersedes and cancels run REQ-playbook-017.S4 | A → `CONFLICT` REQ-playbook-003.S3 | B succeeds, then A supersedes and cancels run REQ-playbook-017.S8 |
| `buildVersion` / `retryMoveBuild` | n/a | safe (different versions) | n/a | A → `CONFLICT` REQ-playbook-003.S3 | A → `CONFLICT` REQ-playbook-017.S5, REQ-playbook-017.S9 |
| `createMoveUse` | n/a | safe (pinned to v1) REQ-playbook-004.S1 | safe | A → `CONFLICT`, no row REQ-playbook-017.S6 | safe |
| worker `saveDraft` / `markReadyForApproval` / `markApproved` / `markFailed` | n/a | safe (different versions) | n/a | 0 rows, A superseded REQ-playbook-016.S1, REQ-playbook-016.S2, REQ-playbook-016.S3, REQ-playbook-016.S4 | n/a |

---

## Cross-cutting v3 requirements

| v3 Requirement / Standard Check | Satisfied by (Playbook Stage 3) |
| --- | --- |
| `[REQ-no-lost-work]` | `REQ-playbook-003` (approved immutability, non-destructive revise), `REQ-playbook-004` (pinned MoveUse), `REQ-playbook-012` (durable PostgresSaver checkpoints), `REQ-playbook-016` (compare-and-set worker writes, owner always wins), `REQ-playbook-017` (row-locked owner actions) |
| `[REQ-proposed-approved]` | `REQ-playbook-003` (proposed → approved / rejected lifecycle), `REQ-playbook-008` (always pauses at `approval_gate`, never auto-approves), `REQ-playbook-009` (approving intermediate state → finalize → approved) |
| `[RULE-steps-shown]` / `[REQ-no-dead-items]` | `REQ-playbook-009` (resume failure names `playbook.move.finalize`), `REQ-playbook-010` (resumable SSE), `REQ-playbook-011` (exact `failedTask` + targeted Retry from checkpoint), `REQ-playbook-017` (reject closes paused/running runs; failed enqueue closed), `REQ-playbook-018` (version/run state invariant) |
| `[REQ-action-feedback]` | `REQ-playbook-013` & `REQ-playbook-014` (`useActionToast` on all mutations, disabled controls while pending) |
| `[REQ-easy-ui]` ("what it shows is always true") | `REQ-playbook-014` (never shows Approved before server confirms, re-reads on error, clears stale live events on version switch), `REQ-playbook-018` (DB version and run always agree) |
| `[RULE-checklist-gate]` | `REQ-playbook-007` (drafter/measure/review/revise loop), `REQ-playbook-008` (exhausted checklist stops `failed` and blocks approval), `REQ-playbook-011` (blocks blind retry on checklist exhaustion), `REQ-playbook-014` (hides Retry on checklist exhaustion) |
| Migrations check (`docs/spec-standard.md` §5) | `apps/api/drizzle/0007_playbook_tables.sql` (creates `playbook_moves`, `playbook_move_versions`, `playbook_move_uses`), recorded in `scripts/migrations.lock.json` and verified by `pnpm migrations:check` |
