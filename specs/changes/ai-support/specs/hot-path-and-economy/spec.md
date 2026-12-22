# Capability: Minimal Hot Path & Call Economy

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-ai-support-009: Minimal hot path with shared work context, revision check, and cold-path fallback

- **v3 sources**: `[REQ-hot-path]`, `[DES-work-context]`, `[DES-agent-session]`, `[DES-ask-agent]`
- **Description**: Each item chain (`{ itemKind, itemId }`) persists a `work_contexts` record holding ordered stage outputs and rationales tagged with `outputRevision`. When an agent starts on an item, it takes the _hot path_ if `work_contexts.outputRevision` matches Postgres's current revision, avoiding full lineage rebuild. If missing or stale (after an owner edit or rework), it falls back transparently to the _cold path_ (rebuilding from Postgres) and updates `work_contexts` after DB commit. A later stage agent can query an earlier stage's resumable session via `AgentSessionPort.askAgent` without holding idle leases.
- **MUST**:
  - M1. `WorkContextService.loadForItem(itemKind, itemId)` returns `{ path: 'hot', entries }` without invoking the cold-path lineage loader when `work_contexts.outputRevision` matches the DB's current revision.
  - M2. When `work_contexts` is missing or its `outputRevision` is behind Postgres (due to an owner edit or rework), `loadForItem` falls back to `{ path: 'cold', entries }` from Postgres and refreshes `work_contexts`.
  - M3. `AgentSessionPort.askAgent({ itemKind, itemId, targetStage, question })` resumes the earlier stage's persisted thread on demand, returns its answer, records a span/event on the asking run, and holds zero idle leases/processes between calls.
  - M4. If reading the DB's current revision or reading `work_contexts` fails with a transient error, `loadForItem` propagates the error instead of swallowing it into a default.
- **MUST NOT**:
  - N1. A stale `work_contexts` row never hides or overrides an owner edit or rework committed in Postgres.
  - N2. Idle stage sessions never hold open worker leases, sockets, or background processes.
  - N3. A read error on revision lookup or `work_contexts` is never swallowed into a default that returns stale hot-path entries or overwrites `work_contexts`.

#### Scenario REQ-ai-support-009.S1: Hot path loads earlier agents' work and rationale when revisions match

Proves: M1
Layers: ut, api-e2e

- **Given** episode `ep_1` at DB revision `rev_2` with `work_contexts` persisted at `outputRevision: 'rev_2'` containing investigation + script rationales
- **When** the next stage agent calls `loadForItem('episode', 'ep_1')`
- **Then** it returns `{ path: 'hot', entries }` with both earlier rationales and calls the cold-path lineage loader 0 times

#### Scenario REQ-ai-support-009.S2: Owner edit or rework bumps revision and triggers cold-path fallback

Proves: M2, N1
Layers: ut, api-e2e

- **Given** episode `ep_1` whose `work_contexts` is at `outputRevision: 'rev_2'`
- **When** the owner edits or reworks `ep_1` in Postgres (bumping DB revision to `rev_3`) and an agent calls `loadForItem('episode', 'ep_1')`
- **Then** `loadForItem` detects the mismatch, invokes the cold-path loader, returns `{ path: 'cold', entries }` reflecting `rev_3`, and updates `work_contexts.outputRevision` to `'rev_3'`

#### Scenario REQ-ai-support-009.S3: askAgent resumes an earlier stage session on demand without holding idle leases

Proves: M3, N2
Layers: ut

- **Given** an episode chain where `script` stage saved a resumable session checkpoint and is now idle (`activeLeases === 0`)
- **When** the `material` stage agent calls `askAgent({ itemKind: 'episode', itemId: 'ep_1', targetStage: 'script', question: 'Why open with the repo chart?' })`
- **Then** the `script` session resumes for one call, returns an answer, records a Q&A event on the asking run, and `activeLeases` returns to `0` immediately after

#### Scenario REQ-ai-support-009.S4: Read error on revision lookup or work_contexts propagates without returning stale hot context

Proves: M4, N3
Layers: ut

- **Given** episode `ep_1` with a persisted `work_contexts` row at `outputRevision: 'rev_2'` and a `getCurrentRevision` (or `getWorkContext`) call that throws `"DB read timeout"`
- **When** `loadForItem('episode', 'ep_1')` runs
- **Then** `loadForItem` rejects with `"DB read timeout"`, never returns stale hot-path entries, and never overwrites `work_contexts`

---

### REQ-ai-support-010: Model provider behind a port with deterministic fake model and role-scoped call economy

- **v3 sources**: `[REQ-call-economy]`, `[DES-system-prefix]`, `[DES-version-declared]`, `[DES-animator-steps]`, `AGENTS.md` (LLM rule)
- **Description**: All assistant and agent model calls go through `AssistantModelPort` with a deterministic `FakeAssistantModel` in dev and tests (zero paid LLM calls). `CallBuilder` composes each call from a declared `(role, contractVersion)` manifest: stable and entity tiers sit in `systemPrefix` (byte-for-byte stable across revise rounds for prefix caching), turn blocks sit in `userMessage`, blocks outside `allowedBlocks` are excluded, and an undeclared `contractVersion` fails explicitly naming the role and version. Tool loops enforce `maxSteps` and record PII-free `call_manifests`.
- **MUST**:
  - M1. `FakeAssistantModel` implements `AssistantModelPort` deterministically in dev and tests with zero external network or paid LLM SDK calls.
  - M2. `CallBuilder.compose(contract, blocks)` places `stable` and `entity` tiers in `systemPrefix` (byte-identical across repeated/revise calls), places `turn` blocks in `userMessage`, excludes any block not in `contract.allowedBlocks`, and throws `AssistantValidationError` naming `role` and `contractVersion` if the version is undeclared.
  - M3. The assistant turn graph enforces `maxSteps` (default 8), stops tool calling and produces a final answer when the cap is reached, and persists a PII-free `call_manifests` row (`role`, `contractVersion`, block names, `systemChars`, `userChars`, `stepsUsed`).
- **MUST NOT**:
  - N1. No paid LLM provider SDK or outbound network call is ever invoked in dev or tests.
  - N2. `CallBuilder` never passes undeclared blocks, never falls back to a raw context dump on an undeclared `contractVersion`, and never writes raw prompt text into `call_manifests`.

#### Scenario REQ-ai-support-010.S1: FakeAssistantModel runs deterministically behind AssistantModelPort with zero network calls

Proves: M1, N1
Layers: ut

- **Given** `FakeAssistantModel` wired behind `AssistantModelPort` with `fetch` spied/blocked
- **When** the assistant turn graph runs a multi-step tool turn
- **Then** it produces deterministic `understoodRequest`, tool calls, and reply deltas with zero network calls

#### Scenario REQ-ai-support-010.S2: CallBuilder puts stable/entity tiers in systemPrefix, strips extra blocks, and rejects undeclared versions

Proves: M2, N2
Layers: ut

- **Given** a role contract `{ role: 'assistant', contractVersion: 'v1', allowedBlocks: ['instructions', 'channel', 'screen', 'turn'] }` and an input containing an extra `'raw_transcript'` block
- **When** `CallBuilder.compose` runs across two revise rounds (and once with undeclared `contractVersion: 'v99'`)
- **Then** `systemPrefix` is byte-identical across both rounds, `'raw_transcript'` is excluded from both `systemPrefix` and `userMessage`, and `'v99'` throws `AssistantValidationError` naming `'assistant'` and `'v99'`

#### Scenario REQ-ai-support-010.S3: maxSteps cap ends tool loop cleanly and persists a PII-free call_manifest

Proves: M3, N2
Layers: ut

- **Given** an assistant turn configured with `maxSteps: 2` and a fake model that keeps requesting tools
- **When** the turn runs
- **Then** the graph executes at most 2 tool steps, forces a final non-tool answer, and persists a `call_manifests` row with `stepsUsed: 2`, block names, and char counts (containing zero raw prompt text)
