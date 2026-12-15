import type { AgentEvent } from '@aio/contract';
import { useLayoutEffect, type ReactNode } from 'react';
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import type { ApiClient } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import type { FakeEpisodeDetail, FakeEpisodeOutput } from '../../../../test/fake-episode-server';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
import { EpisodeDetailPage } from './EpisodeDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-video-018: one story per episode-page state, each
 * with a `play` interaction test that runs headless through the Storybook Vitest addon.
 *
 * Live states render from the page's own `episodes.events` subscription: the story server below
 * replays the stored events of the active run (exactly what the API sends after `afterSeq`), then
 * keeps delivering live ones, and can close a stream while the page is still producing so the
 * reconnecting banner is the page's real state rather than a fixture.
 *
 * States that only exist after a click or a server change (a held action, a conflict toast, a
 * rework submit) render through a mount driver, so the visual layer captures the state a person
 * sees and `play` asserts on it.
 */

const NOW = '2026-11-30T12:00:00.000Z';
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

/** One episode output, with the fields the page reads filled in. */
function out(
  overrides: Partial<FakeEpisodeOutput> &
    Pick<FakeEpisodeOutput, 'id' | 'step' | 'kind' | 'name' | 'approver' | 'status'>,
): FakeEpisodeOutput {
  return {
    episodeId: 'ep_1',
    outputTypeId: `ot_${overrides.id}`,
    approvedBy: null,
    content: null,
    reviewRun: null,
    checklist: [],
    note: null,
    ...overrides,
  };
}

type EpisodeStep = FakeEpisodeDetail['steps'][number];

/** One step view with its own round and outputs. */
function step(
  name: EpisodeStep['step'],
  state: EpisodeStep['state'],
  outputs: FakeEpisodeOutput[] = [],
  round = 0,
): EpisodeStep {
  return { step: name, state, round, outputs };
}

/** The proposed owner `Research` output of a held `investigation` step. */
const RESEARCH = out({
  id: 'out_research',
  step: 'investigation',
  kind: 'fact-sheet',
  name: 'Research',
  approver: 'owner',
  status: 'proposed',
  content: { focalPoint: 'Repo collateral', facts: [] },
  reviewRun: { passed: true, rounds: [] },
  checklist: ['Facts cite primary sources'],
});

/** The `skipped` agent output a held `investigation` step must not offer Approve on. */
const CLIPPINGS = out({
  id: 'out_clippings',
  step: 'investigation',
  kind: 'clippings',
  name: 'Clippings',
  approver: 'agent',
  status: 'skipped',
  note: 'Not built in Stage 4',
});

/** An approved `Research` output, as a producing or done episode carries it. */
const RESEARCH_APPROVED: FakeEpisodeOutput = {
  ...RESEARCH,
  status: 'approved',
  approvedBy: 'owner',
};

/** The approved `Video` output of a finished episode, carrying the draft path. */
const VIDEO_APPROVED = out({
  id: 'out_video',
  step: 'assembly',
  kind: 'video',
  name: 'Video',
  approver: 'owner',
  status: 'approved',
  approvedBy: 'agent',
  content: { draft: { path: '/media/episodes/ep_1/draft.mp4', durationSec: 2.2, renderedAt: NOW } },
});

/** The two cuts a finished episode shows, one pinned to a move version and one not yet composed. */
const DONE_CUTS: FakeEpisodeDetail['cuts'] = [
  {
    id: 'cut_1',
    chapterOrder: 1,
    order: 1,
    startSec: 0,
    endSec: 1.2,
    narration: 'Lehman repo book froze overnight.',
    sceneNeed: {
      intent: 'show the funding gap',
      feel: 'cold',
      evidence: 'magnitude',
      materialKinds: ['chart'],
    },
    moveVersionId: 'mv_number_lands-v3',
    moveUseId: 'mu_1',
    status: 'composed',
  },
  {
    id: 'cut_2',
    chapterOrder: 1,
    order: 2,
    startSec: 1.2,
    endSec: 2.2,
    narration: 'The collateral chain broke.',
    sceneNeed: {
      intent: 'name the break',
      feel: 'tense',
      evidence: 'mechanism',
      materialKinds: [],
    },
    moveVersionId: null,
    moveUseId: null,
    status: 'planned',
  },
];

/** A filled move version the composition paints. */
const MOVE_VERSION = {
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default'],
  beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate' as const, holdSec: 1.0 }],
};

/** The 30 fps composition a finished episode's `episodes.composition` returns. */
const COMPOSITION: Record<string, unknown> = {
  fps: 30,
  width: 640,
  height: 360,
  durationInFrames: 66,
  chapters: [
    {
      order: 1,
      audioRef: null,
      startFrame: 0,
      words: [{ text: 'Lehman', startFrame: 0 }],
    },
  ],
  cuts: [
    {
      cutId: 'cut_1',
      startFrame: 0,
      durationFrames: 36,
      version: MOVE_VERSION,
      use: {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$639B', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 1 }],
      },
    },
    {
      cutId: 'cut_2',
      startFrame: 36,
      durationFrames: 30,
      version: MOVE_VERSION,
      use: {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$3.4B', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 2 }],
      },
    },
  ],
};

/** An episode in its `planned` state: four waiting steps, no outputs, no cuts. */
function episode(overrides: Partial<FakeEpisodeDetail> = {}): FakeEpisodeDetail {
  return {
    id: 'ep_1',
    seriesId: 'se_1',
    channelId: 'ch_1',
    order: 1,
    title: 'The 2008 Liquidity Freeze',
    question: 'Why did repo markets freeze?',
    pitch: 'Trace the collateral chain.',
    status: 'planned',
    linePosition: null,
    currentStep: null,
    activeRunId: null,
    failedTask: null,
    failedError: null,
    checklistExhausted: false,
    topic: { seriesPlanStatus: 'approved' },
    steps: [
      step('investigation', 'waiting'),
      step('script', 'waiting'),
      step('material', 'waiting'),
      step('assembly', 'waiting'),
    ],
    cuts: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** Held at `investigation`: Research is proposed, Clippings skipped. */
const HELD_EPISODE = episode({
  status: 'held',
  currentStep: 'investigation',
  activeRunId: 'run_held_1',
  steps: [
    step('investigation', 'held', [RESEARCH, CLIPPINGS]),
    step('script', 'waiting'),
    step('material', 'waiting'),
    step('assembly', 'waiting'),
  ],
});

/** Waiting in line at position 2, nothing started yet. */
const WAITING_EPISODE = episode({
  status: 'waiting',
  linePosition: 2,
  activeRunId: 'run_wait_1',
});

/** Producing on `run_prod_1`, with a run in `script` and an owner output still drafting. */
const PRODUCING_EPISODE = episode({
  status: 'producing',
  currentStep: 'script',
  activeRunId: 'run_prod_1',
  steps: [
    step('investigation', 'done', [RESEARCH_APPROVED]),
    step('script', 'running', [
      out({
        id: 'out_script',
        step: 'script',
        kind: 'script',
        name: 'Script',
        approver: 'owner',
        status: 'drafting',
      }),
    ]),
    step('material', 'waiting'),
    step('assembly', 'waiting'),
  ],
});

/** Failed transiently on `episode.script.voice-over`: Retry is offered. */
const FAILED_EPISODE = episode({
  status: 'failed',
  currentStep: 'script',
  activeRunId: 'run_failed_1',
  failedTask: 'episode.script.voice-over',
  failedError: 'TTS request timed out after 30s',
  steps: [
    step('investigation', 'done', [RESEARCH_APPROVED]),
    step('script', 'failed'),
    step('material', 'waiting'),
    step('assembly', 'waiting'),
  ],
});

/** Failed after every checklist round: no Retry, and the banner points at Rework. */
const FAILED_CHECKLIST_EPISODE = episode({
  status: 'failed',
  currentStep: 'investigation',
  activeRunId: 'run_failed_2',
  failedTask: 'episode.investigation.fact-sheet',
  failedError: 'Checklist did not pass after 3 rounds',
  checklistExhausted: true,
  steps: [
    step('investigation', 'failed'),
    step('script', 'waiting'),
    step('material', 'waiting'),
    step('assembly', 'waiting'),
  ],
});

/** Cancelled after investigation: Produce is offered again, Cancel is not. */
const CANCELLED_EPISODE = episode({
  status: 'cancelled',
  steps: [
    step('investigation', 'done', [RESEARCH_APPROVED]),
    step('script', 'waiting'),
    step('material', 'waiting'),
    step('assembly', 'waiting'),
  ],
});

/** Done: every step finished, two cuts, the player's composition and the draft download. */
const DONE_EPISODE = episode({
  status: 'done',
  steps: [
    step('investigation', 'done', [RESEARCH_APPROVED]),
    step('script', 'done', [
      out({
        id: 'out_script',
        step: 'script',
        kind: 'script',
        name: 'Script',
        approver: 'owner',
        status: 'approved',
        approvedBy: 'owner',
      }),
    ]),
    step('material', 'done'),
    step('assembly', 'done', [VIDEO_APPROVED]),
  ],
  cuts: DONE_CUTS,
});

/** One `step` agent event on `runId`, as the API streams it. */
function stepEvent(runId: string, seq: number, node: string): AgentEvent {
  return {
    runId,
    seq,
    type: 'step',
    node,
    traceId: 't_story',
    ts: `2026-11-30T12:00:0${seq}Z`,
  } as AgentEvent;
}

type EpisodeAction = 'produce' | 'approveOutput' | 'retry' | 'cancel' | 'rework';

interface StorySubscription {
  input: { episodeId: string; afterSeq?: number };
  closed: boolean;
}

interface StoryEpisodeServerOptions {
  /** Events the active run already stored; a stream replays them with `seq > afterSeq`. */
  stored?: Record<string, AgentEvent[]>;
  /** Composition props `episodes.composition` returns, or `null` before `cut-renders` exists. */
  composition?: Record<string, unknown> | null;
  /** Close a stream once its replay is delivered, instead of waiting for live events. */
  closeAfterReplay?: boolean;
  /** Let the reconnect after such a close stay open, so the page shows `· reconnecting`. */
  holdReconnect?: boolean;
}

/**
 * A small in-memory stand-in for the episode API whose `events` really replays: it streams the
 * stored events of the episode's active run with `seq > afterSeq`, then live ones, and ends right
 * after a terminal event — the same replay semantics the API serves (REQ-video-018 M6). Actions
 * apply the server's transitions, and `hold()` keeps one action in flight so a pending state is
 * deterministic instead of timed.
 */
function createStoryEpisodeServer(
  initial: FakeEpisodeDetail,
  options: StoryEpisodeServerOptions = {},
) {
  let current = structuredClone(initial);
  let getError: Error | null = null;
  /** Reads that still succeed before `getError` starts failing, so the page loads first. */
  let getReadsLeft = 0;
  const actionErrors = new Map<EpisodeAction, Error>();
  /** The server change a refused action lands on, so a stale page must re-read to see it. */
  const actionErrorPatches = new Map<EpisodeAction, Partial<FakeEpisodeDetail>>();
  const held = new Map<EpisodeAction, Promise<void>>();
  const logs = new Map<string, AgentEvent[]>();
  const subs: StorySubscription[] = [];
  const live: Array<{
    input: { episodeId: string; afterSeq?: number };
    queue: AgentEvent[];
    wake: (() => void) | null;
    closed: boolean;
    replayLeft: number;
  }> = [];
  let opened = 0;

  for (const [runId, list] of Object.entries(options.stored ?? {})) {
    logs.set(runId, [...list]);
  }

  async function gate(action: EpisodeAction): Promise<void> {
    const pending = held.get(action);
    if (pending) await pending;
    const failure = actionErrors.get(action);
    if (!failure) return;
    const patch = actionErrorPatches.get(action);
    if (patch) current = { ...current, ...patch };
    throw failure;
  }

  function closeStream(sub: (typeof live)[number]): void {
    sub.closed = true;
    const wake = sub.wake;
    sub.wake = null;
    wake?.();
  }

  return {
    async get(input: { episodeId: string }): Promise<FakeEpisodeDetail> {
      if (getError && getReadsLeft <= 0) throw getError;
      if (getReadsLeft > 0) getReadsLeft -= 1;
      void input;
      return structuredClone(current);
    },

    async produce(input: { episodeId: string }) {
      await gate('produce');
      void input;
      current = { ...current, status: 'waiting', activeRunId: `run_prod_${current.id}` };
      return { runId: current.activeRunId!, episode: structuredClone(current) };
    },

    async approveOutput(input: { episodeId: string; outputId: string; note?: string }) {
      await gate('approveOutput');
      void input;
      for (const view of current.steps) {
        const target = view.outputs.find((entry) => entry.id === input.outputId);
        if (!target) continue;
        target.status = 'approved';
        target.approvedBy = 'owner';
        if (input.note) target.note = input.note;
        if (current.status === 'held' && view.state === 'held') {
          const remaining = view.outputs.filter(
            (entry) => entry.approver === 'owner' && entry.status === 'proposed',
          );
          if (remaining.length === 0) current = { ...current, status: 'waiting' };
        }
      }
      return { ok: true, episode: structuredClone(current) };
    },

    async retry(input: { episodeId: string }) {
      await gate('retry');
      void input;
      const failedTask = current.failedTask ?? 'episode.script.voice-over';
      current = { ...current, status: 'waiting', failedTask: null, failedError: null };
      return { runId: current.activeRunId ?? 'run_1', failedTask };
    },

    async cancel(input: { episodeId: string }) {
      await gate('cancel');
      void input;
      current = { ...current, status: 'cancelled' };
      return { ok: true, episode: structuredClone(current) };
    },

    async rework(input: { episodeId: string; step: string; notes: string }) {
      await gate('rework');
      void input;
      current = { ...current, status: 'waiting', activeRunId: 'run_rework_1' };
      return { runId: 'run_rework_1', episode: structuredClone(current) };
    },

    async events(
      input: { episodeId: string; afterSeq?: number },
      opts?: { signal?: AbortSignal },
    ): Promise<AsyncIterable<AgentEvent>> {
      opened += 1;
      const runId = current.activeRunId;
      if (!runId) throw new Error('No active run');
      const afterSeq = input.afterSeq ?? 0;
      const replay = (logs.get(runId) ?? []).filter((event) => event.seq > afterSeq);
      const sub = {
        input: { ...input },
        queue: [...replay],
        wake: null as (() => void) | null,
        closed: false,
        replayLeft: replay.length,
      };
      live.push(sub);
      const record = { input: { ...input }, closed: false };
      subs.push(record);
      opts?.signal?.addEventListener('abort', () => {
        record.closed = true;
        closeStream(sub);
      });
      if (options.holdReconnect && opened > 1) {
        return new Promise<AsyncIterable<AgentEvent>>(() => {});
      }

      async function* stream(): AsyncGenerator<AgentEvent> {
        try {
          for (;;) {
            if (sub.closed) return;
            const next = sub.queue.shift();
            if (!next) {
              if (sub.replayLeft === 0 && options.closeAfterReplay) return;
              await new Promise<void>((resolve) => {
                sub.wake = resolve;
              });
              continue;
            }
            if (sub.replayLeft > 0) sub.replayLeft -= 1;
            yield next;
            if (TERMINAL.has(next.type)) return;
          }
        } finally {
          record.closed = true;
          closeStream(sub);
        }
      }
      return stream();
    },

    async composition(input: { episodeId: string }) {
      void input;
      return options.composition === undefined || options.composition === null
        ? null
        : structuredClone(options.composition);
    },

    /** Applies a server-side change, as the worker would between two reads. */
    setEpisode(patch: Partial<FakeEpisodeDetail>): void {
      current = { ...current, ...patch };
    },
    setGetError(error: Error | null, afterReads = 0): void {
      getError = error;
      getReadsLeft = error ? afterReads : 0;
    },
    setActionError(
      action: EpisodeAction,
      error: Error | null,
      patch?: Partial<FakeEpisodeDetail>,
    ): void {
      if (error) {
        actionErrors.set(action, error);
        if (patch) actionErrorPatches.set(action, patch);
      } else {
        actionErrors.delete(action);
        actionErrorPatches.delete(action);
      }
    },
    /** Keeps one action in flight until `release()`, so its pending state is deterministic. */
    hold(action: EpisodeAction): void {
      held.set(
        action,
        new Promise<void>((resolve) => {
          releases.set(action, resolve);
        }),
      );
    },
    release(action: EpisodeAction): void {
      releases.get(action)?.();
      releases.delete(action);
      held.delete(action);
    },
    /** Delivers a live event to every open stream and stores it for later replays. */
    pushEvent(event: AgentEvent): void {
      const log = logs.get(event.runId) ?? [];
      log.push(event);
      logs.set(event.runId, log);
      for (const sub of live) {
        if (sub.closed) continue;
        sub.queue.push(event);
        const wake = sub.wake;
        sub.wake = null;
        wake?.();
      }
    },
    closeAllStreams(): void {
      for (const sub of live) closeStream(sub);
    },
    subscriptions(): StorySubscription[] {
      return subs.map((entry) => ({ input: { ...entry.input }, closed: entry.closed }));
    },
  };
}

const releases = new Map<EpisodeAction, () => void>();

/** A client whose `episodes` calls go to the story server, with the spies `play` asserts on. */
function storyClient(server: ReturnType<typeof createStoryEpisodeServer>) {
  const base = createMockApiClient({
    channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    seriesGet: async () => makeDefaultSeriesDetail({ id: 'se_1', channelId: 'ch_1' }),
  });
  const episodes = {
    get: fn((input: { episodeId: string }) => server.get(input)),
    produce: fn((input: { episodeId: string }) => server.produce(input)),
    approveOutput: fn((input: { episodeId: string; outputId: string; note?: string }) =>
      server.approveOutput(input),
    ),
    rework: fn((input: { episodeId: string; step: string; notes: string }) => server.rework(input)),
    retry: fn((input: { episodeId: string }) => server.retry(input)),
    cancel: fn((input: { episodeId: string }) => server.cancel(input)),
    events: fn((input: { episodeId: string; afterSeq?: number }, opts?: { signal?: AbortSignal }) =>
      server.events(input, opts),
    ),
    composition: fn((input: { episodeId: string }) => server.composition(input)),
  };
  const client = { ...base.client, episodes } as unknown as ApiClient;
  return { client, episodes };
}

/**
 * One story mount: `parameters.apiClient` builds the story server, `server()`/`api()` read it back
 * in the mount driver and in `play`, and `settled()` waits for the driver.
 */
function storyEpisode(initial: FakeEpisodeDetail, options: StoryEpisodeServerOptions = {}) {
  const holder: {
    current: null | {
      server: ReturnType<typeof createStoryEpisodeServer>;
      api: ReturnType<typeof storyClient>;
    };
    done: Promise<void>;
  } = { current: null, done: Promise.resolve() };
  return {
    parameters: {
      apiClient: () => {
        const server = createStoryEpisodeServer(initial, options);
        const api = storyClient(server);
        holder.current = { server, api };
        return api.client;
      },
    },
    server: () => {
      if (!holder.current) throw new Error('The story episode server was not mounted.');
      return holder.current.server;
    },
    api: () => {
      if (!holder.current) throw new Error('The story episode client was not mounted.');
      return holder.current.api;
    },
    /** Runs the mount driver for this mount and remembers its completion. */
    drive: (run: (server: ReturnType<typeof createStoryEpisodeServer>) => Promise<void>): void => {
      holder.done = run(holder.current!.server);
      void holder.done;
    },
    settled: (): Promise<void> => holder.done,
  };
}

/** Runs one mount driver before the browser paints, so the story renders the state it names. */
function Mounted({ drive, children }: { drive: () => void; children: ReactNode }) {
  useLayoutEffect(() => {
    drive();
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);
  return <>{children}</>;
}

/** A `render` that mounts the page through one mount driver of the story's episode server. */
function driven(
  story: ReturnType<typeof storyEpisode>,
  run: (server: ReturnType<typeof createStoryEpisodeServer>) => Promise<void>,
) {
  return () => (
    <Mounted drive={() => story.drive(run)}>
      <EpisodeDetailPage episodeId="ep_1" />
    </Mounted>
  );
}

/** The `parameters` of a story whose `apiClient` is built per mount, so no state leaks between runs. */
function apiClientParameter(make: () => ApiClient) {
  return { apiClient: make };
}

const meta = preview.meta({
  title: 'Features/EpisodeDetailPage',
  component: EpisodeDetailPage,
  args: { episodeId: 'ep_1' },
});

/** [REQ-video-018.S1] The episode read is still in flight: only the loading line renders. */
export const Loading = meta.story({
  name: '[REQ-video-018.S1] Loading',
  parameters: {
    apiClient: () => {
      const api = storyClient(createStoryEpisodeServer(episode()));
      // A read that never settles: the page stays on its loading line.
      Object.assign(api.client.episodes, { get: fn(() => new Promise(() => {})) });
      return api.client;
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('Loading episode…')).toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: 'Produce' })).toBeNull();
    await expect(canvas.queryByRole('button', { name: 'Cancel' })).toBeNull();
    await expect(canvas.queryByRole('heading', { name: 'Steps' })).toBeNull();
  },
});

/** [REQ-video-018.S1] The episode read failed: the danger badge replaces the page, no actions. */
export const LoadError = meta.story({
  name: '[REQ-video-018.S1] Load error',
  parameters: {
    apiClient: () => {
      const server = createStoryEpisodeServer(episode());
      server.setGetError(new Error('API is unreachable'));
      return storyClient(server).client;
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const message = await canvas.findByText('Could not load the episode.');
    await expect(message).toHaveClass('badge', 'badge--danger');
    for (const name of ['Produce', 'Cancel', 'Retry']) {
      await expect(canvas.queryByRole('button', { name })).toBeNull();
    }
    await expect(canvas.queryByRole('heading', { name: 'Steps' })).toBeNull();
  },
});

/**
 * [REQ-video-018.S1] A planned episode: `Planned`, four `Waiting` steps, no outputs or cuts, and
 * an enabled Produce with no Cancel and no Rework form.
 */
export const PlannedEmptySteps = meta.story({
  name: '[REQ-video-018.S1] Planned with empty steps',
  parameters: apiClientParameter(() => storyClient(createStoryEpisodeServer(episode())).client),
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('the header names the episode and its planned status', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'The 2008 Liquidity Freeze' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Why did repo markets freeze?')).toBeInTheDocument();
      await expect(canvas.getByText('Planned')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Produce' })).toBeEnabled();
      await expect(canvas.queryByRole('button', { name: 'Cancel' })).toBeNull();
    });

    await storyStep('the five steps render, step 1 read-only and four waiting', async () => {
      await expect(canvas.getByText('1. Series plan')).toBeInTheDocument();
      await expect(canvas.getByText('Approved')).toBeInTheDocument();
      await expect(canvas.getAllByText('Waiting')).toHaveLength(4);
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Start' })).toBeNull();
      await expect(canvas.queryByRole('heading', { name: 'Cuts' })).toBeNull();
    });
  },
});

/**
 * [REQ-video-018.S8] A waiting episode in line: the `Waiting · 2nd in line` badge, an enabled
 * Cancel, and no Produce or Rework while it waits for admission.
 */
export const WaitingInLine = meta.story({
  name: '[REQ-video-018.S8] Waiting in line',
  parameters: apiClientParameter(
    () => storyClient(createStoryEpisodeServer(WAITING_EPISODE)).client,
  ),
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('the header shows the line position and Cancel', async () => {
      await expect(await canvas.findByText('Waiting · 2nd in line')).toBeInTheDocument();
      await expect(canvasElement.querySelector('[data-status="waiting"]')).toHaveTextContent(
        'Waiting',
      );
      await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeEnabled();
      await expect(canvas.queryByRole('button', { name: 'Produce' })).toBeNull();
    });

    await storyStep('a waiting episode offers no approval and no rework', async () => {
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
      await expect(canvas.queryByLabelText('Rework Investigation')).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Start' })).toBeNull();
    });
  },
});

/**
 * [REQ-video-018.S8] A waiting episode admitted to `Producing`: the page refreshes on its own and
 * keeps Approve and Rework hidden without a manual reload. Interaction-only, because the story's
 * visual surface is the steady `Waiting in line` state.
 */
const admitted = storyEpisode(WAITING_EPISODE);

export const WaitingAdmittedToProducing = meta.story({
  name: '[REQ-video-018.S8] Waiting admitted to producing',
  tags: ['no-visual'],
  parameters: admitted.parameters,
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('the episode waits in line with Cancel', async () => {
      await expect(await canvas.findByText('Waiting · 2nd in line')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    });

    await storyStep('the server admits it and the page follows without a reload', async () => {
      admitted.server().setEpisode({ status: 'producing', linePosition: null });
      await waitFor(() => expect(canvas.getByText('Producing')).toBeInTheDocument(), {
        timeout: 5000,
      });
      await expect(canvas.queryByText('Waiting · 2nd in line')).toBeNull();
      await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeEnabled();
      await expect(canvas.queryByRole('button', { name: 'Produce' })).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
    });
  },
});

/**
 * [REQ-video-018.S6][REQ-video-018.S8] Producing with a live SSE banner: the canonical task name
 * and the step count come from the page's own subscription, and Approve/Rework stay hidden.
 */
const producing = storyEpisode(PRODUCING_EPISODE, {
  stored: {
    run_prod_1: [
      stepEvent('run_prod_1', 1, 'episode.investigation.fact-sheet'),
      stepEvent('run_prod_1', 2, 'episode.script.script'),
    ],
  },
});

export const ProducingLiveSteps = meta.story({
  name: '[REQ-video-018.S6][REQ-video-018.S8] Producing with live steps',
  parameters: producing.parameters,
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('the live banner names the latest canonical task', async () => {
      const banner = await canvas.findByRole('region', { name: 'Live production' });
      await waitFor(() => expect(banner).toHaveTextContent('episode.script.script'));
      await expect(banner).toHaveTextContent('2 step events received');
      await expect(banner).not.toHaveTextContent('reconnecting');
    });

    await storyStep('a producing episode offers only Cancel', async () => {
      await expect(canvas.getByText('Producing')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeEnabled();
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Produce' })).toBeNull();
      await expect(canvas.queryByLabelText('Rework Script')).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Start' })).toBeNull();
    });
  },
});

/**
 * [REQ-video-018.S6][REQ-video-018.S7] A non-terminal stream close: the banner keeps the last task
 * and adds `· reconnecting`, and the page reconnects with `afterSeq` = the last seq it showed.
 */
const reconnecting = storyEpisode(PRODUCING_EPISODE, {
  stored: {
    run_prod_1: [
      stepEvent('run_prod_1', 1, 'episode.investigation.fact-sheet'),
      stepEvent('run_prod_1', 2, 'episode.script.script'),
    ],
  },
  closeAfterReplay: true,
  holdReconnect: true,
});

export const ProducingReconnectingBanner = meta.story({
  name: '[REQ-video-018.S6][REQ-video-018.S7] Producing reconnecting banner',
  parameters: reconnecting.parameters,
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);
    const server = reconnecting.server();

    await storyStep('the dropped stream keeps the task and shows reconnecting', async () => {
      await waitFor(
        () =>
          expect(canvas.getByRole('region', { name: 'Live production' })).toHaveTextContent(
            'episode.script.script · reconnecting',
          ),
        { timeout: 5000 },
      );
    });

    await storyStep(
      'the reconnect resumes after the last seq shown, without duplicates',
      async () => {
        await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(2), {
          timeout: 5000,
        });
        await expect(server.subscriptions()[0]!.input).toEqual({ episodeId: 'ep_1' });
        await expect(server.subscriptions()[1]!.input).toEqual({ episodeId: 'ep_1', afterSeq: 2 });
        await expect(canvas.getAllByText(/episode\.script\.script/)).toHaveLength(1);
      },
    );
  },
});

/**
 * [REQ-video-018.S1] Held at investigation: Approve only on the proposed owner output, its own
 * checklist, and a Rework form on the started step.
 */
export const HeldForReviewScopedOutputs = meta.story({
  name: '[REQ-video-018.S1] Held for review with scoped outputs',
  parameters: apiClientParameter(() => storyClient(createStoryEpisodeServer(HELD_EPISODE)).client),
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('the investigation step waits for review', async () => {
      await expect(await canvas.findByText('Held for review')).toBeInTheDocument();
      const investigation = canvasElement.querySelector('[data-step="investigation"]')!;
      await expect(investigation).toHaveTextContent('Waiting for review');
      await expect(investigation).toHaveTextContent('Research');
      await expect(investigation).toHaveTextContent('Proposed');
      await expect(investigation).toHaveTextContent('Facts cite primary sources');
    });

    await storyStep('only the proposed owner output offers Approve', async () => {
      await expect(canvas.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
      const investigation = canvasElement.querySelector('[data-step="investigation"]')!;
      await expect(investigation).toHaveTextContent('Clippings');
      await expect(investigation).toHaveTextContent('Skipped');
      const clippings = investigation.querySelector('[data-output="out_clippings"]')!;
      await expect(clippings.querySelector('button')).toBeNull();
    });

    await storyStep(
      'the started step offers a Rework form that sends nothing while blank',
      async () => {
        await expect(canvas.getByLabelText('Rework Investigation')).toHaveValue('');
        await userEvent.click(canvas.getByRole('button', { name: 'Start' }));
        await expect(canvas.queryByText('Rework started')).toBeNull();
        await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeEnabled();
      },
    );
  },
});

/**
 * [REQ-video-018.S2] A transient task failure: the banner names `episode.script.voice-over` with
 * its error, and clicking Retry shows the pending toast and sends exactly one request.
 *
 * The request stays in flight, so the story's visual surface is the failure banner the owner acts
 * on rather than a state the worker would have moved on from.
 */
const retrying = storyEpisode(FAILED_EPISODE);

export const FailedTaskWithRetry = meta.story({
  name: '[REQ-video-018.S2] Failed task with retry',
  parameters: retrying.parameters,
  render: driven(retrying, async (server) => {
    server.hold('retry');
  }),
  play: async ({ canvasElement, step: storyStep }) => {
    await retrying.settled();
    const canvas = within(canvasElement);
    const retry = await canvas.findByRole('button', { name: 'Retry' });

    await storyStep('the failure banner names the exact task and error', async () => {
      const banner = canvas.getByRole('region', { name: 'Failure' });
      await expect(banner).toHaveTextContent('episode.script.voice-over');
      await expect(banner).toHaveTextContent('TTS request timed out after 30s');
      await expect(retry).toBeEnabled();
    });

    await storyStep('Retry puts up the pending toast and sends one request', async () => {
      await userEvent.click(retry);
      await expect(await canvas.findByText('Retrying episode…')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Retry' })).toBeDisabled();
      fireEvent.click(canvas.getByRole('button', { name: 'Retry' }));
      await expect(retrying.api().episodes.retry).toHaveBeenCalledTimes(1);
      await expect(retrying.api().episodes.retry).toHaveBeenCalledWith({ episodeId: 'ep_1' });
    });
  },
});

/**
 * [REQ-video-018.S2] A checklist-exhausted failure: no Retry, the exhaustion message, and a Rework
 * form on the failed step.
 */
export const FailedChecklistExhausted = meta.story({
  name: '[REQ-video-018.S2] Failed checklist exhausted',
  parameters: apiClientParameter(
    () => storyClient(createStoryEpisodeServer(FAILED_CHECKLIST_EPISODE)).client,
  ),
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('the banner guides the owner to Rework instead of Retry', async () => {
      const banner = await canvas.findByRole('region', { name: 'Failure' });
      await expect(banner).toHaveTextContent('episode.investigation.fact-sheet');
      await expect(banner).toHaveTextContent('Checklist did not pass after 3 rounds');
      await expect(banner).toHaveTextContent('The checklist did not pass after all rounds.');
      await expect(canvas.queryByRole('button', { name: 'Retry' })).toBeNull();
    });

    await storyStep('the failed step carries its Rework form', async () => {
      await expect(canvas.getByLabelText('Rework Investigation')).toHaveValue('');
      await expect(canvas.getByRole('button', { name: 'Start' })).toBeInTheDocument();
      // A failed episode offers no Cancel; only a waiting, producing or held one can be cancelled.
      await expect(canvas.queryByRole('button', { name: 'Cancel' })).toBeNull();
    });
  },
});

/** [REQ-video-018.S1] A cancelled episode can be produced again, and shows no Cancel. */
export const CancelledCanReproduce = meta.story({
  name: '[REQ-video-018.S1] Cancelled can reproduce',
  parameters: apiClientParameter(
    () => storyClient(createStoryEpisodeServer(CANCELLED_EPISODE)).client,
  ),
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('the cancelled badge is shown with Produce', async () => {
      await expect(await canvas.findByText('Cancelled')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Produce' })).toBeEnabled();
      await expect(canvas.queryByRole('button', { name: 'Cancel' })).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Retry' })).toBeNull();
    });

    await storyStep('the investigation outputs stay visible, without Approve', async () => {
      const investigation = canvasElement.querySelector('[data-step="investigation"]')!;
      await expect(investigation).toHaveTextContent('Research');
      await expect(investigation).toHaveTextContent('Approved');
      await expect(canvasElement.querySelector('[data-status="cancelled"]')).toHaveTextContent(
        'Cancelled',
      );
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
    });
  },
});

/**
 * [REQ-video-018.S1][REQ-video-016.S2] A done episode: the cuts table links `/playbook/<moveId>`
 * (never the pinned version id), the EpisodePlayer renders the composition, and the draft link
 * points at the rendered file.
 */
export const DoneWithCutsPlayerAndDraft = meta.story({
  name: '[REQ-video-018.S1][REQ-video-016.S2] Done with cuts player and draft',
  parameters: apiClientParameter(
    () => storyClient(createStoryEpisodeServer(DONE_EPISODE, { composition: COMPOSITION })).client,
  ),
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('the header reads Done and every step is done', async () => {
      await waitFor(() =>
        expect(canvasElement.querySelector('[data-status="done"]')).toHaveTextContent('Done'),
      );
      await expect(canvas.getAllByText('Done')).toHaveLength(5);
    });

    await storyStep(
      'the cuts table shows timing, narration, scene need and move links',
      async () => {
        const table = canvas.getByRole('table');
        const rows = within(table).getAllByRole('row');
        await expect(rows).toHaveLength(3);
        await expect(rows[1]).toHaveTextContent('1.1');
        await expect(rows[1]).toHaveTextContent('0.0–1.2 s');
        await expect(rows[1]).toHaveTextContent('Lehman repo book froze overnight.');
        await expect(rows[1]).toHaveTextContent('show the funding gap');
        await expect(rows[1]).toHaveTextContent('composed');
        const moveLink = within(rows[1]!).getByRole('link', { name: 'Move' });
        await expect(moveLink).toHaveAttribute('href', '/playbook/mv_number_lands');
        await expect(moveLink.getAttribute('href')).not.toContain('-v3');
        await expect(rows[2]).toHaveTextContent('—');
        await expect(within(rows[2]!).queryByRole('link', { name: 'Move' })).toBeNull();
      },
    );

    await storyStep('the EpisodePlayer panel renders the fixed composition', async () => {
      const player = canvas.getByTestId('episode-player');
      await expect(
        within(player).getByRole('heading', { name: 'Episode preview' }),
      ).toBeInTheDocument();
      await expect(player.querySelector('.__remotion-player')).not.toBeNull();
    });

    await storyStep('the draft download points at the rendered draft', async () => {
      const draft = canvas.getByRole('link', { name: 'Download draft (2.2 s)' });
      await expect(draft).toHaveAttribute('href', '/media/episodes/ep_1/draft.mp4');
    });
  },
});

/**
 * [REQ-video-018.S5] An Approve held at the server: every action control is disabled, and a second
 * click on the held button sends nothing more.
 */
const approving = storyEpisode(HELD_EPISODE);

export const ActionPendingDisabled = meta.story({
  name: '[REQ-video-018.S5] Action pending disables controls',
  parameters: approving.parameters,
  render: driven(approving, async (server) => {
    server.hold('approveOutput');
  }),
  play: async ({ canvasElement, step: storyStep }) => {
    await approving.settled();
    const canvas = within(canvasElement);
    const approve = await canvas.findByRole('button', { name: 'Approve' });

    await storyStep('clicking Approve holds it in flight', async () => {
      await userEvent.click(approve);
      await expect(await canvas.findByText('Approving output…')).toBeInTheDocument();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const pendingToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'pending');
      await expect(pendingToast ?? null).not.toBeNull();
      await expect(canvas.getByRole('button', { name: 'Approve' })).toBeDisabled();
      await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      await expect(canvas.getByRole('button', { name: 'Start' })).toBeDisabled();
    });

    await storyStep('a second click sends no second request', async () => {
      fireEvent.click(canvas.getByRole('button', { name: 'Approve' }));
      await expect(approving.api().episodes.approveOutput).toHaveBeenCalledTimes(1);
      await expect(approving.api().episodes.approveOutput).toHaveBeenCalledWith({
        episodeId: 'ep_1',
        outputId: 'out_research',
      });
    });
  },
});

/**
 * [REQ-video-018.S5] An Approve refused with `CONFLICT` after the server cancelled the episode: the
 * error toast stays, and the page re-reads to the server's Cancelled state.
 */
const conflicting = storyEpisode(HELD_EPISODE);

export const ActionConflictErrorToast = meta.story({
  name: '[REQ-video-018.S5] Action conflict error toast',
  parameters: conflicting.parameters,
  render: driven(conflicting, async (server) => {
    // The owner's tab is still on the held page; the server has already cancelled the episode, so
    // the next Approve is refused and the page must re-read to the truth.
    server.setActionError('approveOutput', new Error('CONFLICT: Episode is cancelled'), {
      status: 'cancelled',
      activeRunId: null,
      currentStep: null,
    });
  }),
  play: async ({ canvasElement, step: storyStep }) => {
    await conflicting.settled();
    const canvas = within(canvasElement);

    await storyStep('the stale Approve is refused with the server reason', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Approve' }));
      const toast = await canvas.findByText(
        'Could not approve output: CONFLICT: Episode is cancelled',
      );
      await expect(toast).toBeInTheDocument();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).not.toBeNull();
    });

    await storyStep(
      'the page shows the refreshed Cancelled state, not the stale hold',
      async () => {
        await waitFor(() => expect(canvas.getByText('Cancelled')).toBeInTheDocument());
        await expect(canvas.queryByText('Held for review')).toBeNull();
        await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
        await expect(canvas.getByRole('button', { name: 'Produce' })).toBeEnabled();
        await expect(canvas.queryByRole('button', { name: 'Cancel' })).toBeNull();
      },
    );
  },
});

/**
 * [REQ-video-018.S7] An action that fails and whose follow-up read also fails: the toast names
 * both the action error and the failed refresh, and stays until dismissed.
 */
const refreshFailing = storyEpisode(FAILED_EPISODE);

export const RefreshFailedAfterActionToast = meta.story({
  name: '[REQ-video-018.S7] Refresh failed after action toast',
  parameters: refreshFailing.parameters,
  render: driven(refreshFailing, async (server) => {
    // The page loads its failed state first; only the refresh that follows the action fails.
    server.setActionError('retry', new Error('redis down'));
    server.setGetError(new Error('Network down'), 1);
  }),
  play: async ({ canvasElement, step: storyStep }) => {
    await refreshFailing.settled();
    const canvas = within(canvasElement);

    await storyStep('the toast reports the action error and the failed refresh', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Retry' }));
      const toast = await canvas.findByText(
        'Could not retry episode: redis down, but refresh failed: Network down',
      );
      await expect(toast).toBeInTheDocument();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).not.toBeNull();
    });

    await storyStep('the failure banner is still the last known server state', async () => {
      const banner = canvas.getByRole('region', { name: 'Failure' });
      await expect(banner).toHaveTextContent('episode.script.voice-over');
    });
  },
});

/**
 * [REQ-video-018.S1] The owner reworks the investigation step with notes: the success toast names
 * the action and the notes input is cleared. Interaction-only (the visual surface of a rework is
 * the held and producing states).
 */
const reworkSubmitting = storyEpisode(HELD_EPISODE);

export const ReworkSubmitSuccess = meta.story({
  name: '[REQ-video-018.S1] Rework submit success',
  tags: ['no-visual'],
  parameters: reworkSubmitting.parameters,
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);
    const notes = await canvas.findByLabelText('Rework Investigation');

    await storyStep('the owner enters notes and submits the rework', async () => {
      await userEvent.type(notes, 'Open on the collateral chain');
      await userEvent.click(canvas.getByRole('button', { name: 'Start' }));
    });

    await storyStep('the toast confirms and the page shows the queued rework run', async () => {
      await expect(await canvas.findByText('Rework started')).toBeInTheDocument();
      await expect(reworkSubmitting.api().episodes.rework).toHaveBeenCalledWith({
        episodeId: 'ep_1',
        step: 'investigation',
        notes: 'Open on the collateral chain',
      });
      await waitFor(() =>
        expect(canvasElement.querySelector('[data-status="waiting"]')).toHaveTextContent('Waiting'),
      );
      // A queued rework run is `waiting`, and a waiting episode offers no rework form (N1).
      await expect(canvas.queryByLabelText('Rework Investigation')).toBeNull();
    });
  },
});
