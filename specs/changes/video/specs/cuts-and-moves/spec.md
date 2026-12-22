# Capability: Cuts & Moves

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-video-014: The shot list storyboards cuts timed by the recorded voice

- **v3 sources**: `[REQ-playbook]`, `[DEF-scene-need]`, `[DES-graphic-cuts]`, `[DES-screen-limits]`, `[DES-thought-beats]`, decision 1 of `designs/step-review.md`
- **Description**: The `shot-list` output (`episode.script.shot-list`) splits every chapter's narration into ordered cuts persisted to `cuts` (`chapterOrder`, `order`, `wordStart`, `wordEnd`, `startSec`, `endSec` from the voice-over word timings, `narration`, `sceneNeed { intent, feel, evidence, materialKinds, anchors? }`, `status: "planned"`), storing `{ cutIds }` as output content. `measureShotList` verifies that cuts of each chapter cover every word index `0..N-1` contiguously with no gap or overlap, each cut lasts `<= 75 s`, each `sceneNeed` has non-empty `intent` and valid `evidence`, and any `anchors` lie inside `[wordStart, wordEnd]`.
- **MUST**:
  - M1. `episode.script.shot-list` persists ordered cuts for every chapter covering every narrated word index contiguously (`0..N-1`), with `startSec` and `endSec` taken directly from the voice-over word timings.
  - M2. `measureShotList` detects and reports gaps, overlaps, cuts exceeding `75 s`, empty `sceneNeed.intent`, and out-of-range `anchors`, preventing the round from passing.
- **MUST NOT**:
  - N1. No chapter word is left uncovered or covered by two cuts in a passed shot list.
  - N2. No cut exceeds `75 s` or carries an anchor outside its `[wordStart, wordEnd]` range.

#### Scenario REQ-video-014.S1: Cuts cover every chapter's narration contiguously with voice-over timings

Proves: M1, N1
Layers: ut

- **Given** chapter 1 has 120 narrated words timed by `episode.script.voice-over`
- **When** `episode.script.shot-list` passes
- **Then** chapter 1's persisted cuts have contiguous `[wordStart, wordEnd]` ranges starting at `0` and ending at `119` with zero gaps or overlaps
- **And** each cut's `startSec` equals `words[wordStart].startSec` and `endSec` equals `words[wordEnd].endSec`

#### Scenario REQ-video-014.S2: measureShotList rejects gaps, overlaps, >75s cuts, and invalid anchors

Proves: M2, N1, N2
Layers: ut

- **Given** a round-1 shot list that leaves words `40–44` of chapter 2 in no cut (and cases with a 76 s cut and an out-of-range anchor)
- **When** `measureShotList` evaluates each draft
- **Then** the gap case reports `"Chapter 2 words 40–44 are in no cut"` and fails the round, and the >75 s and invalid-anchor cases each report their problem and fail the round

---

### REQ-video-015: Each cut's scene need pulls or creates a Playbook move

- **v3 sources**: `[REQ-playbook]`, `[DES-pull-or-create]`, `[DEF-move-use]`, `[DES-catalogue]`, `[REQ-proposed-approved]`
- **Description**: The `moves` output (`episode.material.moves`) calls `PlaybookPort.resolveSceneNeed({ ...cut.sceneNeed, cutRef: cut.id })` for every cut. A pulled move is usable when its version has `buildStatus: "ready"` (`approved` or `proposed`). A created or still-building move triggers `interrupt({ kind: "outside", versionIds })`: the cut becomes `waiting-move`, the episode stays `producing` (keeps its slot), a `step` event says `"Waiting for playbook moves (n)"`, and a delayed `episode:resume` (`{ recheck: true }`, jobId `${runId}-episode-outside-${n}`) rechecks every `EPISODE_OUTSIDE_POLL_MS`. Once ready, the node records a `MoveUse` via `PlaybookPort.createMoveUse` (`moveVersionId`, `cutRef: cut.id`, `episodeId`, `variant`, `fills`, `anchors`), updates the cut to `composed` with `moveVersionId` and `moveUseId`, and saves `MovesContent`. A version that turns `failed` or `rejected` fails `episode.material.moves` naming the move key.
- **MUST**:
  - M1. When `PlaybookPort.resolveSceneNeed` returns `outcome: "pulled"` with a `ready` version (`approved` or `proposed`), `episode.material.moves` creates a `MoveUse` (`cutRef = cut.id`, `episodeId`), updates the cut to `composed` with `moveVersionId` and `moveUseId`, and does not enqueue a move build.
  - M2. When `PlaybookPort.resolveSceneNeed` returns `outcome: "created"` (or a building version), the cut becomes `waiting-move`, the episode stays `producing` (keeps its slot), emits `"Waiting for playbook moves (n)"`, schedules delayed `episode:resume` (`{ recheck: true }`), and once `buildStatus === "ready"` (even if still `proposed`) records `MoveUse` and continues.
  - M3. When a pending or pulled move version has `buildStatus === "failed"` or `status === "rejected"`, `episode.material.moves` fails the episode with `failedTask: "episode.material.moves"` and `failedError` naming the move `key`.
- **MUST NOT**:
  - N1. Pulling an existing ready move never creates a duplicate move or enqueues `playbook-move:start`.
  - N2. Waiting on an _outside need_ never transitions the episode to `held` or releases its production slot.
  - N3. A `rejected` or `failed` move version never gets a `MoveUse` attached to a cut.

#### Scenario REQ-video-015.S1: Pull an existing ready move and record MoveUse without creating a build

Proves: M1, N1
Layers: ut

- **Given** the playbook has an approved, ready move `"number-lands"` matching cut `cut_3`'s scene need
- **When** `episode.material.moves` runs
- **Then** a `MoveUse` is created with `cutRef: "cut_3"`, `episodeId: "ep_1"` pinned to `"number-lands"`'s version
- **And** `cut_3.status` is `"composed"` and zero `playbook-move:start` jobs were enqueued

#### Scenario REQ-video-015.S2: Create a move, wait as an outside need keeping slot, and continue when ready

Proves: M2, N2
Layers: ut

- **Given** no playbook card matches cut `cut_5`'s scene need
- **When** `episode.material.moves` runs
- **Then** a new `proposed` move is created via `PlaybookPort.resolveSceneNeed`, `cut_5.status` is `"waiting-move"`, `ep_1` stays `producing` (never `held`), a `step` event says `"Waiting for playbook moves (1)"`, and a delayed `episode:resume` (`{ recheck: true }`) is scheduled
- **When** the created move version reaches `buildStatus: "ready"` (still `proposed`) and the recheck runs
- **Then** `cut_5`'s `MoveUse` is recorded, `cut_5.status` becomes `"composed"`, and step `material` continues

#### Scenario REQ-video-015.S3: A rejected or failed move version fails episode.material.moves naming the move key

Proves: M3, N3
Layers: ut

- **Given** cut `cut_5` waits on created move `"margin-squeeze"` and its version becomes `status: "rejected"` (or `buildStatus: "failed"`)
- **When** the next recheck runs
- **Then** `ep_1.status` becomes `"failed"`, `failedTask` is `"episode.material.moves"`, `failedError` contains `"margin-squeeze"`, and no `MoveUse` is created for `cut_5`
