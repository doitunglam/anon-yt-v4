import type { AssistantItemKind } from '@aio/contract';
import type {
  WorkContextEntry,
  WorkContextRecord,
  WorkContextRepository,
} from '../domain/assistant.js';

/**
 * Minimal hot path (REQ-ai-support-009, design.md → Key Design Decisions #7).
 *
 * `loadForItem` takes the hot path when `work_contexts.outputRevision` matches the DB's current
 * revision for the item; a mismatch (an owner edit or rework) falls back to the cold-path loader
 * and refreshes `work_contexts`. A read error on either side propagates: it is never swallowed into
 * a default that would serve stale hot entries (REQ-ai-support-009 M4).
 */

export interface ColdPathResult {
  outputRevision: string;
  entries: WorkContextEntry[];
}

export interface WorkContextServiceDeps {
  workContextRepository: WorkContextRepository;
  /** Reads the item's current output revision from Postgres (the hot-path check). */
  getCurrentRevision(itemKind: AssistantItemKind, itemId: string): Promise<string>;
  /** Rebuilds the work context from Postgres lineage when the hot path is stale/missing. */
  coldLoader(itemKind: AssistantItemKind, itemId: string): Promise<ColdPathResult>;
  clock: { now(): Date };
}

export interface LoadedWorkContext {
  path: 'hot' | 'cold';
  entries: WorkContextEntry[];
  outputRevision: string;
}

export class WorkContextService {
  constructor(private readonly deps: WorkContextServiceDeps) {}

  async loadForItem(itemKind: AssistantItemKind, itemId: string): Promise<LoadedWorkContext> {
    // A read error here is a real error: propagate, never fall back to a default revision.
    const currentRevision = await this.deps.getCurrentRevision(itemKind, itemId);
    const stored = await this.deps.workContextRepository.getWorkContext(itemKind, itemId);

    if (stored && stored.outputRevision === currentRevision) {
      return { path: 'hot', entries: stored.entries, outputRevision: stored.outputRevision };
    }

    const rebuilt = await this.deps.coldLoader(itemKind, itemId);
    const saved = await this.deps.workContextRepository.upsertWorkContext(
      {
        itemKind,
        itemId,
        outputRevision: rebuilt.outputRevision,
        entries: rebuilt.entries,
      },
      this.deps.clock.now(),
    );
    return { path: 'cold', entries: saved.entries, outputRevision: saved.outputRevision };
  }

  /** Persists a refreshed work context after a DB commit (cold-path refresh / stage completion). */
  async refresh(
    itemKind: AssistantItemKind,
    itemId: string,
    outputRevision: string,
    entries: WorkContextEntry[],
  ): Promise<WorkContextRecord> {
    return this.deps.workContextRepository.upsertWorkContext(
      { itemKind, itemId, outputRevision, entries },
      this.deps.clock.now(),
    );
  }
}
