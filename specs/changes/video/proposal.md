# Change: Video (Stage 4 Core Rebuild)

Standard: v1

- **Issue**: `doitunglam/anon-yt-v4#4`
- **Branch**: `feature/video` (stacked on `feature/playbook` → `feature/series` → `feature/channel`)
- **v3 Reference**: `/home/lam/anon-yt-v3/specification/` at commit `39047ce` (`playbook-moves`)
- **Scope**: Core functionality only

## Why

Stages 1–3 built everything an episode needs and nothing that makes one: a channel's **output plan**
and **review map** (Stage 1), an approved **series plan** whose episodes sit in `status = 'planned'`
(Stage 2), and the shared **Playbook** of moves with `MoveUse` rows already carrying
`cut_ref` / `episode_id` for cuts that did not exist yet (Stage 3).

`[REQ-steps]` says an episode is made in five steps: topic discovery → investigation (focal point)
→ storyboard & script → audio & visual material → assembly, audit & release. Step 1 is the
series' step (Stage 2). Stage 4 runs steps 2–5 on each episode, driven by the channel's output plan
(`[REQ-output-driven]`), gated by its approvers (`[REQ-output-approver]`, `[REQ-review-map]`),
capped by `[REQ-episode-cap]`, and ending in a Remotion composition the owner plays in the web and a
draft render (`[REQ-video-frameworks]`).

## What Changes

1. **Video pipeline (`video-pipeline`)**
   - New `episode-production` LangGraph (versioned, Postgres checkpointer) that runs steps
     `investigation` → `script` → `material` → `assembly` on one episode. Each step produces exactly
     the output types the channel's output plan lists for it, each through a draft → measure →
     review → revise checklist loop on a deterministic fake model.
   - Agent-approved outputs are approved by the agent; owner-approved outputs stay `proposed` and the
     step **holds** at a durable `interrupt()` gate until the owner approves them. Full vibe runs to
     the end unattended.
   - Episode cap: at most `episodesInProduction` (default 1) episodes run at once; the rest wait in
     order and show their place in line. A held episode gives up its slot.
   - Live steps over resumable SSE; a failure names its exact task; Retry re-runs exactly that task
     from the checkpoint; a sweeper fails items nothing runs (`[REQ-no-dead-items]`).
   - Minimal rework from any started step: later outputs are marked `outdated` and redone.
   - **Owner action always wins**: every job-side write is compare-and-set on the expected state and
     the current run id; a superseded run ends `cancelled` and writes nothing more.
2. **Script & narration (`script-and-narration`)**
   - Script written as a spoken script (chapters, voice measures, spoken-voice checklist items).
   - Voice-over per chapter through a `TtsPort` (deterministic fake adapter; local adapter optional),
     with per-word timings used to time cuts.
3. **Cuts & moves (`cuts-and-moves`)**
   - Shot list = cuts timed by the recorded voice, each carrying a scene need; persisted in a new
     `cuts` table.
   - Moves: each cut's scene need pulls or creates a Playbook move (`playbook.resolveSceneNeed`) and
     records a `MoveUse` (`cut_ref = cut.id`, `episode_id`); the material step waits for created
     moves to finish building.
4. **Assembly & preview (`assembly-and-preview`)**
   - New `packages/video` (`@aio/video`) holds the fixed Remotion compositions: the Stage 3
     `MovePreviewComposition` (moved, unchanged behaviour) and a new `EpisodeComposition` that
     sequences each cut's move on the narration.
   - The web episode page plays `EpisodeComposition` in `@remotion/player` from the same props the
     draft render uses; the draft is rendered behind a `VideoRendererPort` and audited against the
     Video checklist.
   - Episode page, Produce on series episode cards, production settings page, real channel activity.

## Out of Scope

Per issue #4: YouTube publish / release upload, analytics, edit room / version compare / chosen
takes, clippings and real images, provider split, the dispatch screen, AI salvage and the
reuse/revise/redo salvage decision (rework redoes all later work), package / thumbnail / Shorts /
AI-filled `fields` generation (those output types are shown as `skipped`), Manim, Remotion Studio,
assistant Propose/YOLO, planned parallelism, paid LLM or paid TTS providers.
