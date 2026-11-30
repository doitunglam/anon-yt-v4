import type { PlaybookPort, ResolvedMove } from './ports.js';

/**
 * A deterministic Playbook stand-in for the graph: a catalogue of ready moves plus moves it
 * "creates" for unmatched scene needs. Building moves transition to `ready` on the next recheck so
 * a test can drive the outside-need path without a worker.
 */
export class InMemoryPlaybookPort implements PlaybookPort {
  private readonly versions = new Map<string, ResolvedMove>();
  private readonly uses: Array<{
    id: string;
    moveVersionId: string;
    cutRef: string;
    episodeId: string;
    variant: string;
  }> = [];
  private seq = 0;

  constructor(
    catalogue: Array<{
      key: string;
      moveId?: string;
      versionId?: string;
      buildStatus?: ResolvedMove['buildStatus'];
      status?: ResolvedMove['status'];
    }> = [],
  ) {
    for (const entry of catalogue) {
      const versionId = entry.versionId ?? `mv_${entry.key}`;
      this.versions.set(versionId, {
        moveId: entry.moveId ?? `mv_${entry.key}`,
        moveVersionId: versionId,
        key: entry.key,
        buildStatus: entry.buildStatus ?? 'ready',
        status: entry.status ?? 'approved',
      });
    }
  }

  /** Marks a version building/failed/rejected to drive the outside-need scenarios. */
  setVersion(versionId: string, patch: Partial<ResolvedMove>): void {
    const existing = this.versions.get(versionId);
    if (existing) this.versions.set(versionId, { ...existing, ...patch });
  }

  listUses(): Array<{ id: string; moveVersionId: string; cutRef: string; episodeId: string }> {
    return [...this.uses];
  }

  async resolveSceneNeed(input: {
    cutRef: string;
    intent: string;
    feel?: string;
    evidence: string;
    materialKinds?: string[];
    anchors?: Array<{ beat: string; wordIndex: number }>;
  }): Promise<{ outcome: 'pulled' | 'created'; move: ResolvedMove }> {
    for (const version of this.versions.values()) {
      if (
        version.key === input.intent &&
        version.buildStatus === 'ready' &&
        version.status !== 'rejected'
      ) {
        return { outcome: 'pulled', move: version };
      }
    }
    this.seq += 1;
    const key = input.intent.replace(/\s+/gu, '-').toLowerCase();
    const move: ResolvedMove = {
      moveId: `mv_created_${this.seq}`,
      moveVersionId: `mv_created_${this.seq}_v1`,
      key,
      buildStatus: 'building',
      status: 'proposed',
    };
    this.versions.set(move.moveVersionId, move);
    return { outcome: 'created', move };
  }

  async getVersion(versionId: string): Promise<ResolvedMove | null> {
    return this.versions.get(versionId) ?? null;
  }

  async createMoveUse(input: {
    moveVersionId: string;
    cutRef: string;
    episodeId: string;
    variant: string;
    fills: Array<{ slot: string; kind: string; text: string; refs: string[] }>;
    anchors: Array<{ beat: string; wordIndex: number }>;
  }): Promise<{ id: string }> {
    this.seq += 1;
    const use = {
      id: `mu_${this.seq}`,
      moveVersionId: input.moveVersionId,
      cutRef: input.cutRef,
      episodeId: input.episodeId,
      variant: input.variant,
    };
    this.uses.push(use);
    return { id: use.id };
  }
}
