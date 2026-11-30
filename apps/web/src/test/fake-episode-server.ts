import type { AgentEvent } from '@aio/contract';
import type { ComponentType } from 'react';

export interface FakeEpisodeOutput {
  id: string;
  episodeId: string;
  outputTypeId: string;
  step: 'investigation' | 'script' | 'material' | 'assembly';
  kind: string;
  name: string;
  approver: 'agent' | 'owner';
  status: 'drafting' | 'proposed' | 'approved' | 'outdated' | 'skipped' | 'failed';
  approvedBy: 'agent' | 'owner' | null;
  content: unknown;
  reviewRun: { passed: boolean; rounds: Array<{ round: number; items: Array<{ criterion: string; passed: boolean; note?: string }> }> } | null;
  checklist: string[];
  note: string | null;
}

export interface FakeEpisodeDetail {
  id: string;
  seriesId: string;
  channelId: string;
  order: number;
  title: string;
  question: string;
  pitch: string;
  status: 'planned' | 'waiting' | 'producing' | 'held' | 'failed' | 'cancelled' | 'done';
  linePosition: number | null;
  currentStep: 'investigation' | 'script' | 'material' | 'assembly' | null;
  activeRunId: string | null;
  failedTask: string | null;
  failedError: string | null;
  checklistExhausted: boolean;
  topic: { seriesPlanStatus: string };
  steps: Array<{
    step: 'investigation' | 'script' | 'material' | 'assembly';
    state: 'waiting' | 'running' | 'held' | 'done' | 'failed' | 'outdated';
    round: number;
    outputs: FakeEpisodeOutput[];
  }>;
  cuts: Array<{
    id: string;
    chapterOrder: number;
    order: number;
    startSec: number;
    endSec: number;
    narration: string;
    sceneNeed: { intent: string; feel: string; evidence: string; materialKinds: string[] };
    moveVersionId: string | null;
    moveUseId: string | null;
    status: 'planned' | 'waiting-move' | 'composed';
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface FakeEpisodeServer {
  get(input: { episodeId: string }): Promise<FakeEpisodeDetail>;
  approveOutput(input: {
    episodeId: string;
    outputId: string;
    note?: string;
  }): Promise<{ ok: boolean; episode: FakeEpisodeDetail }>;
  retry(input: { episodeId: string }): Promise<{ runId: string; failedTask: string }>;
  cancel(input: { episodeId: string }): Promise<{ ok: boolean; episode: FakeEpisodeDetail }>;
  rework(input: {
    episodeId: string;
    step: string;
    notes: string;
  }): Promise<{ runId: string; episode: FakeEpisodeDetail }>;
  events(
    input: { episodeId: string; afterSeq?: number },
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<AgentEvent>>;
  composition(input: { episodeId: string }): Promise<Record<string, unknown> | null>;
  setEpisode(patch: Partial<FakeEpisodeDetail>): void;
  subscriptions(): Array<{ input: { episodeId: string; afterSeq?: number }; closed: boolean }>;
  pushEvent(event: AgentEvent): void;
  closeAllStreams(): void;
}

export function createFakeEpisodeServer(
  initial: FakeEpisodeDetail,
  options: {
    approveError?: Error;
    approveDelayMs?: number;
    compositionProps?: Record<string, unknown> | null;
  } = {},
): FakeEpisodeServer {
  let episode: FakeEpisodeDetail = structuredClone(initial);
  const subs: Array<{
    input: { episodeId: string; afterSeq?: number };
    queue: AgentEvent[];
    wake: (() => void) | null;
    closed: boolean;
  }> = [];

  return {
    async get() {
      return structuredClone(episode);
    },
    async approveOutput(input) {
      if (options.approveDelayMs) {
        await new Promise((r) => setTimeout(r, options.approveDelayMs));
      }
      if (options.approveError) throw options.approveError;
      for (const step of episode.steps) {
        const out = step.outputs.find((o) => o.id === input.outputId);
        if (out) {
          out.status = 'approved';
          out.approvedBy = 'owner';
          if (input.note) out.note = input.note;
        }
      }
      return { ok: true, episode: structuredClone(episode) };
    },
    async retry() {
      const failedTask = episode.failedTask ?? 'episode.script.voice-over';
      episode.status = 'waiting';
      episode.failedTask = null;
      episode.failedError = null;
      return { runId: episode.activeRunId ?? 'run_1', failedTask };
    },
    async cancel() {
      episode.status = 'cancelled';
      return { ok: true, episode: structuredClone(episode) };
    },
    async rework() {
      episode.status = 'waiting';
      return { runId: 'run_rework_1', episode: structuredClone(episode) };
    },
    async events(input, opts) {
      const sub = { input, queue: [] as AgentEvent[], wake: null as (() => void) | null, closed: false };
      subs.push(sub);
      opts?.signal?.addEventListener('abort', () => {
        sub.closed = true;
        sub.wake?.();
      });
      return {
        [Symbol.asyncIterator]() {
          return {
            async next() {
              while (sub.queue.length === 0 && !sub.closed) {
                await new Promise<void>((r) => {
                  sub.wake = r;
                });
              }
              if (sub.queue.length > 0) {
                return { value: sub.queue.shift()!, done: false };
              }
              return { value: undefined as unknown as AgentEvent, done: true };
            },
          };
        },
      };
    },
    async composition() {
      return options.compositionProps ? structuredClone(options.compositionProps) : null;
    },
    setEpisode(patch) {
      episode = { ...episode, ...patch };
    },
    subscriptions() {
      return subs.map((s) => ({ input: s.input, closed: s.closed }));
    },
    pushEvent(event) {
      for (const sub of subs) {
        if (!sub.closed) {
          sub.queue.push(event);
          const wake = sub.wake;
          sub.wake = null;
          wake?.();
        }
      }
    },
    closeAllStreams() {
      for (const sub of subs) {
        sub.closed = true;
        const wake = sub.wake;
        sub.wake = null;
        wake?.();
      }
    },
  };
}

async function importOptional<T>(baseWithoutExt: string): Promise<T> {
  const tsxSpec = `${baseWithoutExt}.tsx`;
  try {
    return (await import(/* @vite-ignore */ tsxSpec)) as T;
  } catch {
    const tsSpec = `${baseWithoutExt}.ts`;
    try {
      return (await import(/* @vite-ignore */ tsSpec)) as T;
    } catch (err) {
      throw new Error(
        `Video web component not implemented yet (${baseWithoutExt}.tsx): ${(err as Error).message}`,
        { cause: err },
      );
    }
  }
}

export interface WebVideoModules {
  EpisodeDetailPage: ComponentType<{ episodeId: string }>;
  EpisodePlayer: ComponentType<{ props: Record<string, unknown>; initialFrame?: number }>;
  ProductionSettingsPage: ComponentType<Record<string, never>>;
}

export async function loadWebVideoModules(): Promise<WebVideoModules> {
  const [detailMod, playerMod, settingsMod] = await Promise.all([
    importOptional<{ EpisodeDetailPage: WebVideoModules['EpisodeDetailPage'] }>(
      '../features/episode-detail/EpisodeDetailPage',
    ),
    importOptional<{ EpisodePlayer: WebVideoModules['EpisodePlayer'] }>(
      '../features/episode-detail/EpisodePlayer',
    ),
    importOptional<{ ProductionSettingsPage: WebVideoModules['ProductionSettingsPage'] }>(
      '../features/production-settings/ProductionSettingsPage',
    ),
  ]);
  return {
    EpisodeDetailPage: detailMod.EpisodeDetailPage,
    EpisodePlayer: playerMod.EpisodePlayer,
    ProductionSettingsPage: settingsMod.ProductionSettingsPage,
  };
}
