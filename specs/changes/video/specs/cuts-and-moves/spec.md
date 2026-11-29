# Capability: Cuts & Moves

## Requirements

### REQ-video-014: The shot list storyboards cuts timed by the recorded voice

- **v3 sources**: `[REQ-playbook]`, `[DEF-scene-need]`, `[DES-graphic-cuts]`, `[DES-screen-limits]`, `[DES-thought-beats]`, decision 1 of `designs/step-review.md`, `production/writing/issues/cuts-timed-by-written-words.md`
- **Description**: The `shot-list` output (`episode.script.shot-list`) splits every chapter's narration into ordered cuts and saves them to `cuts` (`chapterOrder`, `order`, `wordStart`, `wordEnd`, `startSec`, `endSec` from the voice-over word timings, `narration`, `sceneNeed { intent, feel, evidence, materialKinds, anchors? }`, `status: "planned"`); its content is `{ cutIds }`. `measureShotList` requires: cuts of a chapter cover every word index exactly once, in order, with no gap or overlap; each cut lasts at most 75 s; each `sceneNeed` has non-empty `intent` and a valid `evidence`; `anchors` are word indexes inside the cut. Its default checklist asks that each scene need states what the viewer must take away as a graphic (not a text card) and that turns in the narration are staged as thought beats.

#### Scenario: Cuts cover the narration

- **Given** chapter 1 has 120 narrated words timed by the voice-over
- **When** `episode.script.shot-list` passes
- **Then** chapter 1's cuts have contiguous ranges starting at word 0 and ending at word 119
- **And** each cut's `startSec`/`endSec` equal the timings of its first and last word

#### Scenario: Measure rejects a gap

- **Given** the fake model's round-1 shot list leaves words 40–44 of chapter 2 in no cut
- **When** the draft is measured
- **Then** the measure reports `"Chapter 2 words 40–44 are in no cut"` and the round is not passed

---

### REQ-video-015: Each cut's scene need pulls or creates a Playbook move

- **v3 sources**: `[REQ-playbook]`, `[DES-pull-or-create]`, `[DEF-move-use]`, `[DES-catalogue]`, `[REQ-proposed-approved]`
- **Description**: The `moves` output (`episode.material.moves`) calls `PlaybookPort.resolveSceneNeed({ ...cut.sceneNeed, cutRef: cut.id })` (Stage 3 `playbook.resolveSceneNeed`, via the oRPC client against `API_URL`) for every cut. A **pulled** card is usable when its version's `buildStatus` is `ready` (`approved` or `proposed`). A **created** move is waited for: the node interrupts (`kind: "outside"`), the episode stays `producing`, a `step` event says `"Waiting for playbook moves (n)"`, and a delayed recheck resumes it every `EPISODE_OUTSIDE_POLL_MS`. For every usable version the node records a `MoveUse` through `playbook.createMoveUse` (`moveVersionId`, `cutRef = cut.id`, `episodeId`, `variant` = suggested or first variant, `fills` for every required slot from the cut's narration and facts, `anchors` mapping anchored beats to word indexes in the cut), sets the cut's `moveVersionId`, `moveUseId`, `status: "composed"`, and saves `MovesContent`. A pulled or created version whose `buildStatus` is `failed` or whose status is `rejected` fails `episode.material.moves` with `failedError` naming the move key.

#### Scenario: Pull an existing move

- **Given** the playbook has an approved, ready move `number-lands` matching cut `cut_3`'s scene need
- **When** `episode.material.moves` runs
- **Then** a `MoveUse` exists with `cutRef: "cut_3"`, `episodeId: "ep_1"` pinned to `number-lands`'s approved version
- **And** `cut_3.status` is `"composed"` and no `playbook-move:start` job was enqueued for it

#### Scenario: Create a move and wait for its build

- **Given** no playbook card matches cut `cut_5`'s scene need
- **When** `episode.material.moves` runs
- **Then** a new `proposed` move is created through `playbook.resolveSceneNeed`, `cut_5.status` is `"waiting-move"`, and `ep_1` stays `producing`
- **When** the move build reaches `buildStatus: "ready"` (still `proposed`, awaiting the owner in the Playbook)
- **Then** the next recheck records `cut_5`'s `MoveUse` and step `material` continues

#### Scenario: A rejected move fails the task by name

- **Given** cut `cut_5` waits on created move `margin-squeeze` and the owner rejects its version in the Playbook
- **When** the next recheck runs
- **Then** `ep_1` is `failed` with `failedTask: "episode.material.moves"` and `failedError` containing `"margin-squeeze"`
