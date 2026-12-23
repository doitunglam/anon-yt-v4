import type { ProductionSettings, UpdateProductionSettingsInput } from '@aio/contract';
import type { AgentEvent } from '@aio/contract';
import type { ComponentType } from 'react';
import { vi } from 'vitest';
import { createMockApiClient } from './mock-api';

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
  reviewRun: {
    passed: boolean;
    rounds: Array<{
      round: number;
      items: Array<{ criterion: string; passed: boolean; note?: string }>;
    }>;
  } | null;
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
  produce(input: { episodeId: string }): Promise<{ runId: string; episode: FakeEpisodeDetail }>;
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
  getSettings(): Promise<ProductionSettings>;
  updateSettings(input: UpdateProductionSettingsInput): Promise<ProductionSettings>;
  setEpisode(patch: Partial<FakeEpisodeDetail>, episodeId?: string): void;
  putEpisode(detail: FakeEpisodeDetail): void;
  setGetError(err: Error | null): void;
  setActionError(
    action: 'approveOutput' | 'retry' | 'cancel' | 'rework' | 'produce',
    err: Error | null,
  ): void;
  queueNextEventsError(err: Error): void;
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
    episodesInProduction?: number;
  } = {},
): FakeEpisodeServer {
  const episodes = new Map<string, FakeEpisodeDetail>([[initial.id, structuredClone(initial)]]);
  let settings: ProductionSettings = {
    episodesInProduction: options.episodesInProduction ?? 1,
    seriesPlanReviewRounds: 3,
    playbookMoveReviewRounds: 3,
    episodeReviewRounds: 3,
  };
  let getError: Error | null = null;
  const actionErrors: Partial<
    Record<'approveOutput' | 'retry' | 'cancel' | 'rework' | 'produce', Error | null>
  > = {
    approveOutput: options.approveError ?? null,
  };
  const nextEventsErrors: Error[] = [];
  const subs: Array<{
    input: { episodeId: string; afterSeq?: number };
    queue: AgentEvent[];
    wake: (() => void) | null;
    closed: boolean;
  }> = [];

  function mustGet(episodeId: string): FakeEpisodeDetail {
    const ep = episodes.get(episodeId) ?? episodes.get(initial.id);
    if (!ep) throw new Error(`Episode ${episodeId} not found`);
    return ep;
  }

  return {
    async get(input) {
      if (getError) throw getError;
      return structuredClone(mustGet(input.episodeId));
    },
    async produce(input) {
      if (actionErrors.produce) throw actionErrors.produce;
      const ep = mustGet(input.episodeId);
      ep.status = 'waiting';
      ep.activeRunId = `run_prod_${ep.id}`;
      return { runId: ep.activeRunId, episode: structuredClone(ep) };
    },
    async approveOutput(input) {
      if (options.approveDelayMs) {
        await new Promise((r) => setTimeout(r, options.approveDelayMs));
      }
      if (actionErrors.approveOutput) throw actionErrors.approveOutput;
      const ep = mustGet(input.episodeId);
      for (const step of ep.steps) {
        const out = step.outputs.find((o) => o.id === input.outputId);
        if (out) {
          out.status = 'approved';
          out.approvedBy = 'owner';
          if (input.note) out.note = input.note;
          if (ep.status === 'held' && step.state === 'held') {
            const remaining = step.outputs.filter(
              (o) => o.approver === 'owner' && o.status === 'proposed',
            );
            if (remaining.length === 0) ep.status = 'waiting';
          }
        }
      }
      return { ok: true, episode: structuredClone(ep) };
    },
    async retry(input) {
      if (actionErrors.retry) throw actionErrors.retry;
      const ep = mustGet(input.episodeId);
      const failedTask = ep.failedTask ?? 'episode.script.voice-over';
      ep.status = 'waiting';
      ep.failedTask = null;
      ep.failedError = null;
      return { runId: ep.activeRunId ?? 'run_1', failedTask };
    },
    async cancel(input) {
      if (actionErrors.cancel) throw actionErrors.cancel;
      const ep = mustGet(input.episodeId);
      ep.status = 'cancelled';
      return { ok: true, episode: structuredClone(ep) };
    },
    async rework(input) {
      if (actionErrors.rework) throw actionErrors.rework;
      const ep = mustGet(input.episodeId);
      ep.status = 'waiting';
      ep.activeRunId = 'run_rework_1';
      return { runId: 'run_rework_1', episode: structuredClone(ep) };
    },
    async events(input, opts) {
      if (nextEventsErrors.length > 0) {
        throw nextEventsErrors.shift()!;
      }
      const sub = {
        input,
        queue: [] as AgentEvent[],
        wake: null as (() => void) | null,
        closed: false,
      };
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
    async getSettings() {
      return { ...settings };
    },
    async updateSettings(input) {
      settings = { ...settings, ...input };
      return { ...settings };
    },
    setEpisode(patch, episodeId = initial.id) {
      const ep = mustGet(episodeId);
      episodes.set(episodeId, { ...ep, ...patch });
    },
    putEpisode(detail) {
      episodes.set(detail.id, structuredClone(detail));
    },
    setGetError(err) {
      getError = err;
    },
    setActionError(action, err) {
      actionErrors[action] = err;
    },
    queueNextEventsError(err) {
      nextEventsErrors.push(err);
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

export function createFakeEpisodeApiClient(
  server: FakeEpisodeServer,
  baseOverrides: Parameters<typeof createMockApiClient>[0] = {},
) {
  const { client: baseClient, spies: baseSpies } = createMockApiClient(baseOverrides);
  const episodeSpies = {
    get: vi.fn((input: { episodeId: string }) => server.get(input)),
    produce: vi.fn((input: { episodeId: string }) => server.produce(input)),
    approveOutput: vi.fn((input: { episodeId: string; outputId: string; note?: string }) =>
      server.approveOutput(input),
    ),
    rework: vi.fn((input: { episodeId: string; step: string; notes: string }) =>
      server.rework(input),
    ),
    retry: vi.fn((input: { episodeId: string }) => server.retry(input)),
    cancel: vi.fn((input: { episodeId: string }) => server.cancel(input)),
    events: vi.fn(
      (input: { episodeId: string; afterSeq?: number }, opts?: { signal?: AbortSignal }) =>
        server.events(input, opts),
    ),
    composition: vi.fn((input: { episodeId: string }) => server.composition(input)),
  };
  const productionSpies = {
    getSettings: vi.fn(() => server.getSettings()),
    updateSettings: vi.fn((input: UpdateProductionSettingsInput) => server.updateSettings(input)),
  };

  // The client functions pass only the input to their spies, as the real oRPC client's callers
  // see it: `orpc.*.mutationOptions()` calls a procedure as `(input, { context })`, and that
  // transport detail is not part of what a test asserts (same wrapping as makeSettingsClient).
  // `events` keeps its options argument: the abort signal is behaviour the stream depends on.
  const client = {
    ...baseClient,
    episodes: {
      get: (input: { episodeId: string }) => episodeSpies.get(input),
      produce: (input: { episodeId: string }) => episodeSpies.produce(input),
      approveOutput: (input: { episodeId: string; outputId: string; note?: string }) =>
        episodeSpies.approveOutput(input),
      rework: (input: { episodeId: string; step: string; notes: string }) =>
        episodeSpies.rework(input),
      retry: (input: { episodeId: string }) => episodeSpies.retry(input),
      cancel: (input: { episodeId: string }) => episodeSpies.cancel(input),
      events: episodeSpies.events,
      composition: (input: { episodeId: string }) => episodeSpies.composition(input),
    },
    production: {
      getSettings: () => productionSpies.getSettings(),
      updateSettings: (input: UpdateProductionSettingsInput) =>
        productionSpies.updateSettings(input),
    },
  };

  return {
    client: client as unknown as typeof baseClient,
    spies: { ...baseSpies, episodes: episodeSpies, production: productionSpies },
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
      '../features/episode-detail/page/EpisodeDetailPage/EpisodeDetailPage',
    ),
    importOptional<{ EpisodePlayer: WebVideoModules['EpisodePlayer'] }>(
      '../features/episode-detail/components/EpisodePlayer/EpisodePlayer',
    ),
    importOptional<{ ProductionSettingsPage: WebVideoModules['ProductionSettingsPage'] }>(
      '../features/production-settings/page/ProductionSettingsPage/ProductionSettingsPage',
    ),
  ]);
  return {
    EpisodeDetailPage: detailMod.EpisodeDetailPage,
    EpisodePlayer: playerMod.EpisodePlayer,
    ProductionSettingsPage: settingsMod.ProductionSettingsPage,
  };
}
