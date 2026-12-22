import type { AgentEvent, ChannelDetail, FieldValuesOutput } from '@aio/contract';
import { useLayoutEffect, type ReactNode } from 'react';
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import type { ApiClient } from '../../../../shared/api';
import { apiRefusal } from '../../../../test/api-error';
import { TID, UI } from '../../../../shared/ui';
import type { FakeEpisodeDetail, FakeEpisodeOutput } from '../../../../test/fake-episode-server';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
import { expectStoryLayerInViewport } from '../../../../test/story-layer-viewport';
import { expectStoryRowRhythm } from '../../../../test/story-row-rhythm';
import { loadStoryFonts } from '../../../../test/story-fonts';
import {
  STRESS_EPISODE_TITLE,
  STRESS_QUESTION,
  episodeField,
  makeStressVideoFixtures,
} from '../../../../test/video-fixtures';
import { EpisodeDetailPage } from './EpisodeDetailPage';
import { findOpenDrawer } from '../../../../test/story-drawer';

/**
 * UI & Visual layer (docs/testing-guide.md §6) for `REQ-video-016`, `REQ-video-018`, and
 * `REQ-video-ui-003..008, 010`: every reachable EpisodeDetailPage state (loading, NOT_FOUND, load
 * error, planned, waiting, producing, reconnecting, held, failed transient, failed checklist
 * exhausted, cancelled, done, pending/conflict/refresh error, ReworkStepModal,
 * EditEpisodeFieldsModal, stress row rhythm & bounds, click-only explanations), each with `play`
 * assertions using `UI` / `TID` registry identities only.
 */

const NOW = '2026-11-30T12:00:00.000Z';
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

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

function step(
  name: EpisodeStep['step'],
  state: EpisodeStep['state'],
  outputs: FakeEpisodeOutput[] = [],
  round = 0,
): EpisodeStep {
  return { step: name, state, round, outputs };
}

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

const CLIPPINGS = out({
  id: 'out_clippings',
  step: 'investigation',
  kind: 'clippings',
  name: 'Clippings',
  approver: 'agent',
  status: 'skipped',
  note: 'Not built in Stage 4',
});

const RESEARCH_APPROVED: FakeEpisodeOutput = {
  ...RESEARCH,
  status: 'approved',
  approvedBy: 'owner',
};

const VIDEO_APPROVED = out({
  id: 'out_video',
  step: 'assembly',
  kind: 'video',
  name: 'Video',
  approver: 'owner',
  status: 'approved',
  approvedBy: 'owner',
  content: { draft: { path: '/media/episodes/ep_1/draft.mp4', durationSec: 2.2, renderedAt: NOW } },
});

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

const MOVE_VERSION = {
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default'],
  beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate' as const, holdSec: 1.0 }],
};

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

const WAITING_EPISODE = episode({
  status: 'waiting',
  linePosition: 2,
  activeRunId: 'run_wait_1',
});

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

const CANCELLED_EPISODE = episode({
  status: 'cancelled',
  steps: [
    step('investigation', 'done', [RESEARCH_APPROVED]),
    step('script', 'waiting'),
    step('material', 'waiting'),
    step('assembly', 'waiting'),
  ],
});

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
  stored?: Record<string, AgentEvent[]>;
  composition?: Record<string, unknown> | null;
  closeAfterReplay?: boolean;
  holdReconnect?: boolean;
  channel?: ChannelDetail;
  fieldValues?: Record<string, string>;
}

const releases = new Map<EpisodeAction, () => void>();

function createStoryEpisodeServer(
  initial: FakeEpisodeDetail,
  options: StoryEpisodeServerOptions = {},
) {
  let current = structuredClone(initial);
  let getError: Error | null = null;
  let getReadsLeft = 0;
  let fieldValues: Record<string, string> = { ...(options.fieldValues ?? {}) };
  let setFieldsError: Error | null = null;
  const actionErrors = new Map<EpisodeAction, Error>();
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
    async get(): Promise<FakeEpisodeDetail> {
      if (getError && getReadsLeft <= 0) throw getError;
      if (getReadsLeft > 0) getReadsLeft -= 1;
      return structuredClone(current);
    },
    async produce() {
      await gate('produce');
      current = { ...current, status: 'waiting', activeRunId: `run_prod_${current.id}` };
      return { runId: current.activeRunId!, episode: structuredClone(current) };
    },
    async approveOutput(input: { episodeId: string; outputId: string; note?: string }) {
      await gate('approveOutput');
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
    async retry() {
      await gate('retry');
      const failedTask = current.failedTask ?? 'episode.script.voice-over';
      current = { ...current, status: 'waiting', failedTask: null, failedError: null };
      return { runId: current.activeRunId ?? 'run_1', failedTask };
    },
    async cancel() {
      await gate('cancel');
      current = { ...current, status: 'cancelled' };
      return { ok: true, episode: structuredClone(current) };
    },
    async rework(input: { episodeId: string; step: string; notes: string }) {
      await gate('rework');
      void input;
      current = {
        ...current,
        status: 'waiting',
        activeRunId: 'run_rework_1',
        cuts: [],
      };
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
    async composition() {
      return options.composition === undefined || options.composition === null
        ? null
        : structuredClone(options.composition);
    },
    async getFieldValues(input: {
      channelId: string;
      level: 'channel' | 'series' | 'episode';
      entityId: string;
    }): Promise<FieldValuesOutput> {
      return {
        channelId: input.channelId,
        level: input.level,
        entityId: input.entityId,
        values: { ...fieldValues },
      };
    },
    async setFieldValues(input: {
      channelId: string;
      level: 'channel' | 'series' | 'episode';
      entityId: string;
      values: Record<string, string | string[] | null>;
    }): Promise<FieldValuesOutput> {
      if (setFieldsError) throw setFieldsError;
      for (const [k, v] of Object.entries(input.values)) {
        if (v === null) delete fieldValues[k];
        else if (typeof v === 'string') fieldValues[k] = v;
      }
      return {
        channelId: input.channelId,
        level: input.level,
        entityId: input.entityId,
        values: { ...fieldValues },
      };
    },
    setFieldValuesPatch(patch: Record<string, string>) {
      fieldValues = { ...fieldValues, ...patch };
    },
    setFieldsError(err: Error | null) {
      setFieldsError = err;
    },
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
    subscriptions(): StorySubscription[] {
      return subs.map((entry) => ({ input: { ...entry.input }, closed: entry.closed }));
    },
  };
}

function storyClient(server: ReturnType<typeof createStoryEpisodeServer>, channel?: ChannelDetail) {
  const base = createMockApiClient({
    channelsGet: async () => channel ?? makeDefaultChannelDetail({ id: 'ch_1' }),
    seriesGet: async () =>
      makeDefaultSeriesDetail({ id: 'se_1', channelId: 'ch_1', title: 'Debt Deep Dive' }),
    channelsGetFieldValues: (input) => server.getFieldValues(input),
    channelsSetFieldValues: (input) => server.setFieldValues(input),
  });
  const episodes = {
    get: fn((_input: { episodeId: string }) => server.get()),
    produce: fn((_input: { episodeId: string }) => server.produce()),
    approveOutput: fn((input: { episodeId: string; outputId: string; note?: string }) =>
      server.approveOutput(input),
    ),
    rework: fn((input: { episodeId: string; step: string; notes: string }) => server.rework(input)),
    retry: fn((_input: { episodeId: string }) => server.retry()),
    cancel: fn((_input: { episodeId: string }) => server.cancel()),
    events: fn((input: { episodeId: string; afterSeq?: number }, opts?: { signal?: AbortSignal }) =>
      server.events(input, opts),
    ),
    composition: fn((_input: { episodeId: string }) => server.composition()),
  };
  const client = { ...base.client, episodes } as unknown as ApiClient;
  return { client, episodes };
}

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
        const api = storyClient(server, options.channel);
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
    drive: (run: (server: ReturnType<typeof createStoryEpisodeServer>) => Promise<void>): void => {
      holder.done = run(holder.current!.server);
      void holder.done;
    },
    settled: (): Promise<void> => holder.done,
  };
}

function Mounted({ drive, children }: { drive: () => void; children: ReactNode }) {
  useLayoutEffect(() => {
    drive();
  }, []);
  return <>{children}</>;
}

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

function apiClientParameter(make: () => ApiClient) {
  return { apiClient: make };
}

const meta = preview.meta({
  title: 'Features/EpisodeDetailPage',
  component: EpisodeDetailPage,
  args: { episodeId: 'ep_1' },
});

/** [REQ-video-ui-003.S4] Loading renders layout-preserving Skeleton without action buttons. */
export const Loading = meta.story({
  name: '[REQ-video-ui-003.S4] Loading',
  parameters: {
    apiClient: () => {
      const api = storyClient(createStoryEpisodeServer(episode()));
      Object.assign(api.client.episodes, { get: fn(() => new Promise(() => {})) });
      return api.client;
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId(TID.episodeDetailLoading)).toBeInTheDocument();
    await expect(
      canvas.queryByRole(UI.produceEpisodeButton.role, { name: UI.produceEpisodeButton.name }),
    ).toBeNull();
    await expect(
      canvas.queryByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
    ).toBeNull();
    await expect(
      canvas.queryByRole(UI.episodeStepsSection.role, { name: UI.episodeStepsSection.name }),
    ).toBeNull();
  },
});

/** [REQ-video-ui-003.S4] NOT_FOUND renders distinct Episode not found alert with recovery link. */
export const NotFound = meta.story({
  name: '[REQ-video-ui-003.S4] Not found',
  parameters: {
    apiClient: () => {
      const server = createStoryEpisodeServer(episode());
      const err = new Error('Episode not found');
      Object.assign(err, { code: 'NOT_FOUND' });
      server.setGetError(err);
      return storyClient(server).client;
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = await canvas.findByTestId(TID.episodeNotFoundAlert);
    await expect(alert).toHaveTextContent(/Episode not found/i);
    await expect(within(alert).getByRole('link')).toBeInTheDocument();
  },
});

/** [REQ-video-ui-003.S4] Load error renders Alert naming server reason, no actions. */
export const LoadError = meta.story({
  name: '[REQ-video-ui-003.S4] Load error',
  parameters: {
    apiClient: () => {
      const server = createStoryEpisodeServer(episode());
      server.setGetError(new Error('API is unreachable'));
      return storyClient(server).client;
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = await canvas.findByTestId(TID.episodeLoadErrorAlert);
    await expect(alert).toHaveTextContent('API is unreachable');
    await expect(
      canvas.queryByRole(UI.produceEpisodeButton.role, { name: UI.produceEpisodeButton.name }),
    ).toBeNull();
    await expect(
      canvas.queryByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
    ).toBeNull();
  },
});

/**
 * [REQ-video-ui-003.S1][REQ-video-ui-004.S1][REQ-video-ui-005.S1] Planned episode: EntityHeader,
 * omitted EpisodeActivityZone, Timeline steps without 1. 2. 3., and Produce (filled).
 */
export const PlannedEmptySteps = meta.story({
  name: '[REQ-video-ui-003.S1][REQ-video-ui-004.S1][REQ-video-ui-005.S1] Planned with empty steps',
  parameters: apiClientParameter(() => storyClient(createStoryEpisodeServer(episode())).client),
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep('EntityHeader shows clamped h1, Planned pill, and Produce', async () => {
      const heading = await canvas.findByRole(
        UI.episodeDetailHeading('The 2008 Liquidity Freeze').role,
        { level: 1, name: 'The 2008 Liquidity Freeze' },
      );
      await expect(heading).toHaveAttribute('title', 'The 2008 Liquidity Freeze');
      await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Planned');
      await expect(
        canvas.getByRole(UI.produceEpisodeButton.role, { name: UI.produceEpisodeButton.name }),
      ).toBeEnabled();
      await expect(
        canvas.queryByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
      ).toBeNull();
      await expect(canvas.queryByTestId(TID.episodeActivity)).toBeNull();
    });

    await storyStep('Steps Timeline renders without 1. 2. 3. or inline explainer', async () => {
      const steps = canvas.getByRole(UI.episodeStepsSection.role, {
        name: UI.episodeStepsSection.name,
      });
      await expect(within(steps).getByText('Series plan')).toBeInTheDocument();
      await expect(within(steps).queryByText('1. Series plan')).toBeNull();
      await expect(within(steps).queryByText('Read-only: the approved series plan.')).toBeNull();
      await expect(
        canvas.queryByRole(UI.episodeCutsSection.role, { name: UI.episodeCutsSection.name }),
      ).toBeNull();
    });
  },
});

/** [REQ-video-ui-003.S1][REQ-video-ui-004.S1] Waiting in line: unified Waiting · 2nd in line pill and activity zone. */
export const WaitingInLine = meta.story({
  name: '[REQ-video-ui-003.S1][REQ-video-ui-004.S1] Waiting in line',
  parameters: apiClientParameter(
    () => storyClient(createStoryEpisodeServer(WAITING_EPISODE)).client,
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pill = await canvas.findByTestId(TID.entityStatusBadge);
    await expect(pill).toHaveAttribute('data-status', 'waiting');
    await expect(pill).toHaveTextContent('Waiting · 2nd in line');
    await expect(canvas.getByTestId(TID.episodeActivity)).toHaveTextContent(
      'Waiting · 2nd in line',
    );
    await expect(
      canvas.getByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
    ).toBeEnabled();
    await expect(
      canvas.queryByRole(UI.produceEpisodeButton.role, { name: UI.produceEpisodeButton.name }),
    ).toBeNull();
  },
});

/** [REQ-video-018.S8][REQ-video-ui-004.S1] Waiting admitted to Producing without reload (no-visual). */
const admitted = storyEpisode(WAITING_EPISODE);
export const WaitingAdmittedToProducing = meta.story({
  name: '[REQ-video-018.S8][REQ-video-ui-004.S1] Waiting admitted to producing',
  tags: ['no-visual'],
  parameters: admitted.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId(TID.entityStatusBadge)).toHaveTextContent(
      'Waiting · 2nd in line',
    );
    admitted.server().setEpisode({ status: 'producing', linePosition: null });
    await waitFor(
      () => expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Producing'),
      { timeout: 5000 },
    );
  },
});

/** [REQ-video-018.S6][REQ-video-018.S8][REQ-video-ui-004.S2] Producing with live Timeline steps and zero unrequested counts. */
const producing = storyEpisode(PRODUCING_EPISODE, {
  stored: {
    run_prod_1: [
      stepEvent('run_prod_1', 1, 'episode.investigation.fact-sheet'),
      stepEvent('run_prod_1', 2, 'episode.script.script'),
    ],
  },
});
export const ProducingLiveSteps = meta.story({
  name: '[REQ-video-018.S6][REQ-video-018.S8][REQ-video-ui-004.S2] Producing with live steps',
  parameters: producing.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const activity = await canvas.findByTestId(TID.episodeActivity);
    await waitFor(() => expect(activity).toHaveTextContent('episode.script.script'));
    await expect(within(activity).queryByText(/\d+\s+step\s+events?\s+received/i)).toBeNull();
    await expect(
      canvas.getByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
    ).toBeEnabled();
    await expect(
      canvas.queryByRole(UI.approveOutputButton.role, { name: UI.approveOutputButton.name }),
    ).toBeNull();
    await expect(canvas.queryByRole('button', { name: /^Rework /i })).toBeNull();
  },
});

/** [REQ-video-018.S6][REQ-video-018.S7][REQ-video-ui-004.S2] Reconnecting banner with afterSeq backoff. */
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
  name: '[REQ-video-018.S6][REQ-video-018.S7][REQ-video-ui-004.S2] Producing reconnecting banner',
  parameters: reconnecting.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const server = reconnecting.server();
    const activity = await canvas.findByTestId(TID.episodeActivity);
    await waitFor(() => expect(activity).toHaveTextContent('Reconnecting to live updates…'), {
      timeout: 5000,
    });
    await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(2), {
      timeout: 5000,
    });
    await expect(server.subscriptions()[1]!.input).toEqual({ episodeId: 'ep_1', afterSeq: 2 });
  },
});

/** [REQ-video-018.S1][REQ-video-ui-005.S1][REQ-video-ui-010.S3] Held for review: Waiting for review, scoped outputs, click-only About steps. */
export const HeldForReviewScopedOutputs = meta.story({
  name: '[REQ-video-018.S1][REQ-video-ui-005.S1][REQ-video-ui-010.S3] Held for review with scoped outputs',
  parameters: apiClientParameter(() => storyClient(createStoryEpisodeServer(HELD_EPISODE)).client),
  play: async ({ canvasElement, step: storyStep }) => {
    const canvas = within(canvasElement);

    await storyStep(
      'header shows Waiting for review and activity has Review outputs link',
      async () => {
        const pill = await canvas.findByTestId(TID.entityStatusBadge);
        await expect(pill).toHaveTextContent('Waiting for review');
        await expect(canvas.queryByText('Held for review')).toBeNull();
        const activity = canvas.getByTestId(TID.episodeActivity);
        await expect(
          within(activity).getByRole(UI.reviewOutputsLink.role, {
            name: UI.reviewOutputsLink.name,
          }),
        ).toHaveAttribute('href', '#steps');
      },
    );

    await storyStep(
      'Investigation shows Approve only on Research and Rework Investigation button',
      async () => {
        const investigation = canvas.getByTestId(TID.episodeStepSection('investigation'));
        await expect(
          within(investigation).getAllByRole(UI.approveOutputButton.role, {
            name: UI.approveOutputButton.name,
          }),
        ).toHaveLength(1);
        await expect(
          within(investigation).getByRole(UI.reworkStepButton('Investigation').role, {
            name: UI.reworkStepButton('Investigation').name,
          }),
        ).toBeEnabled();
        await expect(canvas.queryByRole('textbox', { name: UI.reworkNotesInput.name })).toBeNull();
      },
    );

    await storyStep('About steps opens on click inside viewport and closes on Escape', async () => {
      const infoBtn = canvas.getByRole(UI.episodeStepsInfoButton.role, {
        name: UI.episodeStepsInfoButton.name,
      });
      await userEvent.click(infoBtn);
      const popover = await within(document.body).findByTestId(TID.infoTipPopover);
      await expectStoryLayerInViewport(popover, 'About steps popover');
      await userEvent.keyboard('{Escape}');
    });
  },
});

/** [REQ-video-018.S2][REQ-video-ui-003.S2][REQ-video-ui-004.S3] Failed task with Retry and click-only About episode status. */
const retrying = storyEpisode(FAILED_EPISODE);
export const FailedTaskWithRetry = meta.story({
  name: '[REQ-video-018.S2][REQ-video-ui-003.S2][REQ-video-ui-004.S3] Failed task with retry',
  parameters: retrying.parameters,
  render: driven(retrying, async (server) => {
    server.hold('retry');
  }),
  play: async ({ canvasElement }) => {
    await retrying.settled();
    const canvas = within(canvasElement);
    const failedCode = await canvas.findByTestId(TID.episodeFailedTaskCode);
    await expect(failedCode).toHaveTextContent('episode.script.voice-over');
    await userEvent.click(
      canvas.getByRole(UI.episodeStatusInfoButton.role, {
        name: UI.episodeStatusInfoButton.name,
      }),
    );
    await expectStoryLayerInViewport(
      await within(document.body).findByTestId(TID.statusRefusalPopover),
      'About episode status popover',
    );
    await userEvent.keyboard('{Escape}');

    const retryBtn = canvas.getByRole(UI.episodeRetryButton.role, {
      name: UI.episodeRetryButton.name,
    });
    await userEvent.click(retryBtn);
    await expect(await screen.findByText('Retrying episode…')).toBeInTheDocument();
    await expect(retryBtn).toBeDisabled();
    fireEvent.click(retryBtn);
    await expect(retrying.api().episodes.retry).toHaveBeenCalledTimes(1);
  },
});

/** [REQ-video-018.S2][REQ-video-ui-004.S3] Checklist exhausted hides Retry and guides to Rework. */
export const FailedChecklistExhausted = meta.story({
  name: '[REQ-video-018.S2][REQ-video-ui-004.S3] Failed checklist exhausted',
  parameters: apiClientParameter(
    () => storyClient(createStoryEpisodeServer(FAILED_CHECKLIST_EPISODE)).client,
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId(TID.episodeFailedTaskCode)).toHaveTextContent(
      'episode.investigation.fact-sheet',
    );
    await expect(
      canvas.queryByRole(UI.episodeRetryButton.role, { name: UI.episodeRetryButton.name }),
    ).toBeNull();
    await expect(
      canvas.getByRole(UI.reworkStepButton('Investigation').role, {
        name: UI.reworkStepButton('Investigation').name,
      }),
    ).toBeEnabled();
  },
});

/** [REQ-video-ui-003.S1][REQ-video-ui-004.S1] Cancelled episode omits activity zone and offers Produce. */
export const CancelledCanReproduce = meta.story({
  name: '[REQ-video-ui-003.S1][REQ-video-ui-004.S1] Cancelled can reproduce',
  parameters: apiClientParameter(
    () => storyClient(createStoryEpisodeServer(CANCELLED_EPISODE)).client,
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pill = await canvas.findByTestId(TID.entityStatusBadge);
    await expect(pill).toHaveAttribute('data-status', 'cancelled');
    await expect(pill).toHaveTextContent('Cancelled');
    await expect(canvas.queryByTestId(TID.episodeActivity)).toBeNull();
    await expect(
      canvas.getByRole(UI.produceEpisodeButton.role, { name: UI.produceEpisodeButton.name }),
    ).toBeEnabled();
  },
});

/** [REQ-video-016.S2][REQ-video-ui-006.S1][REQ-video-ui-007.S1][REQ-video-ui-007.S2][REQ-video-ui-007.S3][REQ-video-ui-010.S1] Done with flat Cuts, EpisodePlayer readiness, and Download draft. */
export const DoneWithCutsPlayerAndDraft = meta.story({
  name: '[REQ-video-016.S2][REQ-video-ui-006.S1][REQ-video-ui-007.S1][REQ-video-ui-007.S2][REQ-video-ui-007.S3][REQ-video-ui-010.S1] Done with cuts player and draft',
  parameters: apiClientParameter(
    () => storyClient(createStoryEpisodeServer(DONE_EPISODE, { composition: COMPOSITION })).client,
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pill = await canvas.findByTestId(TID.entityStatusBadge);
    await expect(pill).toHaveAttribute('data-status', 'done');
    await expect(canvas.queryByTestId(TID.episodeActivity)).toBeNull();

    const cutsSection = canvas.getByRole(UI.episodeCutsSection.role, {
      name: UI.episodeCutsSection.name,
    });
    const cutRows = within(cutsSection).getAllByTestId(TID.episodeCutRow);
    await expect(cutRows).toHaveLength(2);
    const moveLink = within(cutRows[0]!).getByRole(UI.episodeCutMoveLink.role, {
      name: UI.episodeCutMoveLink.name,
    });
    await expect(moveLink).toHaveAttribute('href', '/playbook/mv_number_lands');
    await expect(cutRows[1]).toHaveTextContent('—');

    const frame = canvas.getByTestId(TID.episodePlayerFrame);
    await expect(frame).toHaveAttribute('data-preview-frame');
    await expect(frame).toHaveAttribute('data-preview-buffering', 'false');
    await waitFor(() => {
      expect(canvasElement.querySelector('[data-preview-painted="true"]')).not.toBeNull();
    });

    await expect(
      canvas.getByRole(UI.downloadDraftLink('2.2').role, {
        name: UI.downloadDraftLink('2.2').name,
      }),
    ).toHaveAttribute('href', '/media/episodes/ep_1/draft.mp4');
  },
});

/** [REQ-video-018.S5][REQ-video-ui-004.S4] Action pending disables controls and sends one call. */
const approving = storyEpisode(HELD_EPISODE);
export const ActionPendingDisabled = meta.story({
  name: '[REQ-video-018.S5][REQ-video-ui-004.S4] Action pending disables controls',
  parameters: approving.parameters,
  render: driven(approving, async (server) => {
    server.hold('approveOutput');
  }),
  play: async ({ canvasElement }) => {
    await approving.settled();
    const canvas = within(canvasElement);
    const approve = await canvas.findByRole(UI.approveOutputButton.role, {
      name: UI.approveOutputButton.name,
    });
    await userEvent.click(approve);
    await expect(await screen.findByText('Approving output…')).toBeInTheDocument();
    const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
    const pendingToast = within(status)
      .queryAllByTestId(TID.toastItem)
      .find((item) => item.getAttribute('data-status') === 'pending');
    await expect(pendingToast ?? null).not.toBeNull();
    await expect(approve).toBeDisabled();
    await expect(
      canvas.getByRole(UI.cancelEpisodeButton.role, { name: UI.cancelEpisodeButton.name }),
    ).toBeDisabled();
    fireEvent.click(approve);
    await expect(approving.api().episodes.approveOutput).toHaveBeenCalledTimes(1);
  },
});

/** [REQ-video-018.S5][REQ-video-ui-004.S4] CONFLICT error toast refreshes server state. */
const conflicting = storyEpisode(HELD_EPISODE);
export const ActionConflictErrorToast = meta.story({
  name: '[REQ-video-018.S5][REQ-video-ui-004.S4] Action conflict error toast',
  parameters: conflicting.parameters,
  render: driven(conflicting, async (server) => {
    server.setActionError('approveOutput', apiRefusal('CONFLICT', 'Episode is cancelled'), {
      status: 'cancelled',
      activeRunId: null,
      currentStep: null,
    });
  }),
  play: async ({ canvasElement }) => {
    await conflicting.settled();
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.approveOutputButton.role, {
        name: UI.approveOutputButton.name,
      }),
    );
    await expect(
      await screen.findByText('Could not approve output: Episode is cancelled'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'cancelled'),
    );
  },
});

/** [REQ-video-018.S7][REQ-video-ui-004.S4] Refresh failure after action reports clearly. */
const refreshFailing = storyEpisode(FAILED_EPISODE);
export const RefreshFailedAfterActionToast = meta.story({
  name: '[REQ-video-018.S7][REQ-video-ui-004.S4] Refresh failed after action toast',
  parameters: refreshFailing.parameters,
  render: driven(refreshFailing, async (server) => {
    server.setActionError('retry', new Error('redis down'));
    server.setGetError(new Error('Network down'), 1);
  }),
  play: async ({ canvasElement }) => {
    await refreshFailing.settled();
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.episodeRetryButton.role, { name: UI.episodeRetryButton.name }),
    );
    await expect(
      await screen.findByText(
        'Could not retry episode: redis down, but refresh failed: Network down',
      ),
    ).toBeInTheDocument();
  },
});

/** [REQ-video-ui-008.S1][REQ-video-ui-008.S3][REQ-video-ui-008.S4] Rework step drawer opens, validates, confirms dirty Escape, and stays visible for capture. */
const reworkModalStory = storyEpisode(HELD_EPISODE);
export const ReworkStepModalStory = meta.story({
  name: '[REQ-video-ui-008.S1][REQ-video-ui-008.S3][REQ-video-ui-008.S4] Rework step modal',
  // Ends with the drawer open (a bottom sheet on phone): captured as the viewport the owner sees.
  tags: ['visual-viewport'],
  parameters: reworkModalStory.parameters,
  // Its opener sits at the fold, so the click must meet the final type (`loadStoryFonts`).
  beforeEach: loadStoryFonts,
  play: async ({ canvasElement }) => {
    // The play acts on the page in its final type: a click that lands while the faces are still
    // loading scrolls the opener into view by an amount that depends on the fallback's metrics.
    await expect(document.fonts.status, 'fonts are loaded when the play starts').toBe('loaded');
    const canvas = within(canvasElement);
    const trigger = await canvas.findByRole(UI.reworkStepButton('Investigation').role, {
      name: UI.reworkStepButton('Investigation').name,
    });
    await userEvent.click(trigger);
    const modal = await findOpenDrawer(UI.reworkStepModal);
    await expectStoryLayerInViewport(modal, 'Rework step modal');

    const notes = within(modal).getByRole(UI.reworkNotesInput.role, {
      name: UI.reworkNotesInput.name,
    });
    await userEvent.type(notes, 'Open on the collateral chain');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(
      within(modal).getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name }),
    );
    await expect(notes).toHaveValue('Open on the collateral chain');
  },
});

/** [REQ-video-ui-008.S1] Rework step drawer submits and transitions episode to waiting (no-visual). */
const reworkModalSubmitStory = storyEpisode(HELD_EPISODE);
export const ReworkStepModalSubmit = meta.story({
  name: '[REQ-video-ui-008.S1] Rework step modal submit',
  tags: ['no-visual'],
  parameters: reworkModalSubmitStory.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.reworkStepButton('Investigation').role, {
        name: UI.reworkStepButton('Investigation').name,
      }),
    );
    const modal = await findOpenDrawer(UI.reworkStepModal);
    await userEvent.type(
      within(modal).getByRole(UI.reworkNotesInput.role, { name: UI.reworkNotesInput.name }),
      'Open on the collateral chain',
    );
    await userEvent.click(
      within(modal).getByRole(UI.startEpisodeReworkButton.role, {
        name: UI.startEpisodeReworkButton.name,
      }),
    );
    await expect(await screen.findByText('Rework started')).toBeInTheDocument();
    await waitFor(() =>
      expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveAttribute('data-status', 'waiting'),
    );
  },
});

/** [REQ-video-ui-003.S3][REQ-video-ui-008.S2] Edit episode fields drawer closes on save and preserves P2-R8 dirty drafts. */
const fieldsChannel = makeDefaultChannelDetail({
  id: 'ch_1',
  fieldDefinitions: [
    episodeField('hook_angle', 'Hook Angle', { filledBy: 'ai' }),
    episodeField('key_tickers', 'Key Tickers', { filledBy: 'owner' }),
  ],
});
const editFieldsStory = storyEpisode(HELD_EPISODE, {
  channel: fieldsChannel,
  fieldValues: { hook_angle: 'Debt clock', key_tickers: '' },
});
export const EditEpisodeFieldsModalStory = meta.story({
  name: '[REQ-video-ui-003.S3][REQ-video-ui-008.S2] Edit episode fields modal',
  parameters: editFieldsStory.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.addFieldValueButton('Key Tickers').role, {
        name: UI.addFieldValueButton('Key Tickers').name,
      }),
    );
    const modal = await screen.findByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    const tickers = within(modal).getByRole(UI.attributeValueInput('Key Tickers').role, {
      name: UI.attributeValueInput('Key Tickers').name,
    });
    await expect(document.activeElement).toBe(tickers);
    await userEvent.type(tickers, 'NVDA');
    await userEvent.click(
      within(modal).getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.editEpisodeFieldsModal.role, {
          name: UI.editEpisodeFieldsModal.name,
        }),
      ).toBeNull(),
    );
    await expect(await screen.findByText('Episode fields saved')).toBeInTheDocument();
  },
});

/** [REQ-video-ui-005.S2] Partial owner approval keeps Waiting for review until last owner output is approved. */
const partialApprovalEpisode = episode({
  status: 'held',
  currentStep: 'script',
  activeRunId: 'run_partial_1',
  steps: [
    step('investigation', 'done', [RESEARCH_APPROVED]),
    step('script', 'held', [
      out({
        id: 'out_script_partial',
        step: 'script',
        kind: 'script',
        name: 'Script',
        approver: 'owner',
        status: 'proposed',
      }),
      out({
        id: 'out_vo_partial',
        step: 'script',
        kind: 'voice-over',
        name: 'Voice-over',
        approver: 'owner',
        status: 'proposed',
      }),
    ]),
    step('material', 'waiting'),
    step('assembly', 'waiting'),
  ],
});
const partialApprovalStory = storyEpisode(partialApprovalEpisode);
export const HeldPartialApproval = meta.story({
  name: '[REQ-video-ui-005.S2] Held partial owner approval',
  parameters: partialApprovalStory.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const scriptStep = await canvas.findByTestId(TID.episodeStepSection('script'));
    const approveButtons = within(scriptStep).getAllByRole(UI.approveOutputButton.role, {
      name: UI.approveOutputButton.name,
    });
    await expect(approveButtons).toHaveLength(2);
    await userEvent.click(approveButtons[0]!);
    await waitFor(() =>
      expect(
        within(scriptStep).getAllByRole(UI.approveOutputButton.role, {
          name: UI.approveOutputButton.name,
        }),
      ).toHaveLength(1),
    );
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Waiting for review');
  },
});

/** [REQ-video-ui-003.S5][REQ-video-ui-005.S3][REQ-video-ui-006.S2][REQ-video-ui-006.S3][REQ-video-ui-010.S2][REQ-video-ui-010.S4] Stress profile row rhythm, bounds, and Show more/less. */
const stress = makeStressVideoFixtures();
const stressChannel = makeDefaultChannelDetail({
  id: stress.episode.channelId,
  fieldDefinitions: stress.episodeFields,
});
export const StressDetail = meta.story({
  name: '[REQ-video-ui-003.S5][REQ-video-ui-005.S3][REQ-video-ui-006.S2][REQ-video-ui-006.S3][REQ-video-ui-010.S2][REQ-video-ui-010.S4] Stress episode detail',
  parameters: apiClientParameter(
    () =>
      storyClient(
        createStoryEpisodeServer(stress.episode as unknown as FakeEpisodeDetail, {
          channel: stressChannel,
          fieldValues: stress.episodeFieldValues,
          composition: stress.composition as Record<string, unknown>,
        }),
        stressChannel,
      ).client,
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const heading = await canvas.findByRole('heading', {
      level: 1,
      name: STRESS_EPISODE_TITLE,
    });
    await expect(heading).toHaveAttribute('title', STRESS_EPISODE_TITLE);
    await expect(canvas.getByText(STRESS_QUESTION)).toBeInTheDocument();
    await expect(canvas.getAllByTestId(TID.profileFieldItem)).toHaveLength(5);

    for (const step of ['investigation', 'script', 'material', 'assembly'] as const) {
      const stepRows = within(canvas.getByTestId(TID.episodeStepSection(step))).queryAllByTestId(
        TID.episodeOutputRow,
      );
      if (stepRows.length >= 2) {
        expectStoryRowRhythm(stepRows, { label: `stress episode output rows ${step}` });
      }
    }
    const outputRows = canvas.getAllByTestId(TID.episodeOutputRow);
    expectStoryRowRhythm(outputRows, { label: 'stress episode output rows', gaps: false });

    const cutsSection = canvas.getByRole(UI.episodeCutsSection.role, {
      name: UI.episodeCutsSection.name,
    });
    const cutRows = within(cutsSection).getAllByTestId(TID.episodeCutRow);
    expectStoryRowRhythm(cutRows, { label: 'stress episode cut rows' });
    await userEvent.click(
      within(cutsSection).getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name }),
    );
    await expect(within(cutsSection).getAllByTestId(TID.episodeCutRow)).toHaveLength(8);
  },
});
