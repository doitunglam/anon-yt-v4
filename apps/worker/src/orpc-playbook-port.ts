import { contract, type AppContract } from '@aio/contract';
import type { PlaybookPort, ResolvedMove } from '@aio/domain-agent';
import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

export type PlaybookApiClient = ContractRouterClient<AppContract>;

/**
 * The worker's real Playbook port (design.md decision 7): every scene need goes through the API's
 * typed oRPC client, so the catalogue, the pull-or-create matcher, and the created move's build
 * all stay in `apps/api` and the Playbook worker, and no matching logic is duplicated here. The
 * graph sees only `PlaybookPort` (REQ-video-015 M1, M2).
 */
export class OrpcPlaybookPort implements PlaybookPort {
  private readonly resolved = new Map<string, ResolvedMove>();

  constructor(
    private readonly client: PlaybookApiClient,
    private readonly options: { materialKinds?: string[] } = {},
  ) {}

  async resolveSceneNeed(input: {
    cutRef: string;
    intent: string;
    feel?: string;
    evidence: string;
    materialKinds?: string[];
    anchors?: Array<{ beat: string; wordIndex: number }>;
  }): Promise<{ outcome: 'pulled' | 'created'; move: ResolvedMove }> {
    const result = await this.client.playbook.resolveSceneNeed({
      cutRef: input.cutRef,
      intent: input.intent,
      feel: input.feel && input.feel.length > 0 ? input.feel : 'confident',
      evidence: input.evidence as never,
      materialKinds: (input.materialKinds ?? this.options.materialKinds ?? ['figure']) as never,
      anchors: (input.anchors ?? []).map((anchor) => anchor.wordIndex),
    });

    const move: ResolvedMove =
      result.outcome === 'pulled'
        ? {
            moveId: result.matchedMove.moveId,
            moveVersionId: result.matchedMove.versionId,
            key: result.matchedMove.key,
            buildStatus: result.matchedMove.buildStatus,
            status: result.matchedMove.status,
            slots: result.matchedMove.slots as never,
            variants: result.matchedMove.variants,
            beats: result.matchedMove.beats as never,
          }
        : {
            moveId: result.move.id,
            moveVersionId: result.version.id,
            key: result.move.key,
            buildStatus: result.version.buildStatus,
            status: result.version.status,
            slots: result.version.slots as never,
            variants: result.version.variants,
            beats: result.version.beats as never,
          };
    this.resolved.set(move.moveVersionId, move);
    return { outcome: result.outcome, move };
  }

  /**
   * The pinned version's renderable spec plus its current build state. A version this port already
   * resolved is re-read from its move so a recheck sees a build that turned `ready`; an unknown
   * version is found by scanning the (small) catalogue by its pinned version id.
   */
  async getMove(versionId: string): Promise<ResolvedMove | null> {
    const known = this.resolved.get(versionId);
    if (known) {
      const detail = await this.client.playbook.getMove({ moveId: known.moveId }).catch(() => null);
      const version = detail?.versions.find((v) => v.id === versionId);
      if (!version) return known;
      const refreshed: ResolvedMove = {
        ...known,
        buildStatus: version.buildStatus,
        status: version.status,
        slots: version.slots as never,
        variants: version.variants,
        beats: version.beats as never,
      };
      this.resolved.set(versionId, refreshed);
      return refreshed;
    }

    const cards = await this.client.playbook.listMoves();
    const card = cards.find((c) => c.versionId === versionId);
    if (!card) return null;
    const move: ResolvedMove = {
      moveId: card.moveId,
      moveVersionId: card.versionId,
      key: card.key,
      buildStatus: card.buildStatus,
      status: card.status,
      slots: card.slots as never,
      variants: card.variants,
      beats: card.beats as never,
    };
    this.resolved.set(versionId, move);
    return move;
  }

  async createMoveUse(input: {
    moveVersionId: string;
    cutRef: string;
    episodeId: string;
    variant: string;
    fills: Array<{ slot: string; kind: string; text: string; refs: string[] }>;
    anchors: Array<{ beat: string; wordIndex: number }>;
  }): Promise<{ id: string }> {
    const use = await this.client.playbook.createMoveUse({
      moveVersionId: input.moveVersionId,
      cutRef: input.cutRef,
      episodeId: input.episodeId,
      variant: input.variant,
      fills: input.fills as never,
      anchors: input.anchors,
    });
    return { id: use.id };
  }
}

/** The typed oRPC client the worker uses against `API_URL` (design.md decision 7). */
export function createPlaybookApiClient(apiUrl: string): PlaybookApiClient {
  const link = new OpenAPILink(contract, { url: apiUrl });
  return createORPCClient<PlaybookApiClient>(link);
}

/** The worker's Playbook port for `API_URL`. */
export function createOrpcPlaybookPort(apiUrl: string): PlaybookPort {
  return new OrpcPlaybookPort(createPlaybookApiClient(apiUrl));
}
