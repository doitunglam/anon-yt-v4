# Capability: Action Parity (One Action Catalogue)

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-ai-support-004: One action catalogue shared by UI and assistant tools across Channel, Series, Playbook, and Video

- **v3 sources**: `[REQ-ai-parity]`, `[DES-one-action-list]`, `[TASK-assistant-tools-listed]`
- **Description**: Every owner action across Channel, Series, Playbook, and Video is declared once in `ACTION_CATALOGUE` (`ActionCatalogueService`). Assistant tools are generated 1-to-1 from `ACTION_CATALOGUE` (plus read-only inspection tools) and invoke the SAME application services (`ChannelsService`, `SeriesService`, `PlaybookService`, `EpisodesService`, `ProductionSettingsService`) as the UI — never repositories directly. Each tool invocation receives an isolated per-turn request context (`{ threadId, turnId, mode, proposalId?, understoodRequest }`) so concurrent turns never leak mode or proposal context.
- **MUST**:
  - M1. `ACTION_CATALOGUE` registers every owner action across Channel (`channel.create`, `channel.update`, `channel.delete`, `channel.updateOutputPlan`, `channel.setStepReview`, `channel.setFieldDefinitions`, `channel.setFieldValues`), Series (`series.create`, `series.update`, `series.delete`, `series.startPlan`, `series.approvePlan`, `series.reworkPlan`, `series.retryPlanTask`), Playbook (`playbook.createMove`, `playbook.resolveSceneNeed`, `playbook.buildVersion`, `playbook.approveVersion`, `playbook.rejectVersion`, `playbook.reviseMove`, `playbook.retryMoveBuild`), and Video (`episode.produce`, `episode.approveOutput`, `episode.rework`, `episode.retry`, `episode.cancel`, `production.updateSettings`), each with `{ id, label, domain, kind, inputSchema, targetOf }`.
  - M2. Assistant tools are generated 1-to-1 from `ACTION_CATALOGUE`; executing any tool invokes the corresponding domain application service (never Drizzle/repository writes directly), preserving every service guard, base-version check, and `CONFLICT` / `BAD_REQUEST` / `NOT_FOUND` error.
  - M3. Every tool call receives its own per-turn request context (`{ threadId, turnId, mode, proposalId?, understoodRequest }`); concurrent turns on different threads run with completely isolated contexts.
- **MUST NOT**:
  - N1. No assistant tool writes directly to domain repositories bypassing application services, row locks, status guards, or base-version checks.
  - N2. No catalogue entry lacks a generated assistant tool, and no mutable shared context ever leaks between concurrent turns.

#### Scenario REQ-ai-support-004.S1: Action catalogue covers all Channel, Series, Playbook, and Video actions with 1-to-1 tools

Proves: M1, M2, N2
Layers: ut, api-e2e

- **Given** `ActionCatalogueService` initialized with the four domain services
- **When** `listActions()` and `buildAssistantTools(ctx)` are called
- **Then** all 27 owner actions across Channel, Series, Playbook, and Video are present with valid Zod `inputSchema`, `label`, and `kind` (`quick-write` | `workflow`)
- **And** every catalogue entry has a matching generated tool with the same `id`

#### Scenario REQ-ai-support-004.S2: Assistant tool execution calls application services and enforces domain guards and base versions

Proves: M2, N1
Layers: ut

- **Given** a channel `ch_1` (and a held episode `ep_1`) behind `ChannelsService` and `EpisodesService` spies
- **When** an assistant tool executes `channel.update` with a stale `baseUpdatedAt` and `episode.produce` on an already-`held` episode
- **Then** both invocations route through `ChannelsService.update` / `EpisodesService.produce` (zero direct repository calls)
- **And** both receive the domain service's `CONFLICT` error without modifying the stored entities

#### Scenario REQ-ai-support-004.S3: Concurrent turns receive isolated per-turn request contexts without leakage

Proves: M3, N2
Layers: ut

- **Given** turn A in `propose` mode (`proposalId: 'prop_A'`) and turn B in `yolo` mode (`proposalId: null`) running concurrently
- **When** both turns invoke the `channel.update` tool on their respective channels
- **Then** turn A's tool holds its action in `prop_A` with zero domain write, while turn B's tool executes immediately via `ChannelsService.update`
- **And** neither turn sees the other's `mode`, `proposalId`, or `understoodRequest`
