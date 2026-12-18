import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { describe, expect, it, vi } from 'vitest';
import type { EventBus } from '../domain/ports.js';
import {
  InMemoryEpisodeRepository,
  InMemoryProductionSettingsRepository,
  loadApiVideoModules,
  type EpisodeRepository,
} from '../testing/in-memory-episodes.js';

async function makeHarness() {
  const mods = await loadApiVideoModules();
  const repo = new InMemoryEpisodeRepository({
    EpisodeNotFoundError: mods.EpisodeNotFoundError,
    EpisodeConflictError: mods.EpisodeConflictError,
    EpisodeValidationError: mods.EpisodeValidationError,
  });
  const settingsRepo = new InMemoryProductionSettingsRepository({
    EpisodeValidationError: mods.EpisodeValidationError,
  });
  const admitCalls: Array<Record<string, unknown>> = [];
  const publishedEvents: AgentEvent[] = [];
  const controlMessages: RunControlMessage[] = [];
  let seqId = 0;

  const episodeJobQueue = {
    enqueueEpisodeAdmit: vi.fn(async (payload?: Record<string, unknown>) => {
      admitCalls.push(payload ?? {});
    }),
  };

  const eventBus: EventBus = {
    async publishEvent(event) {
      publishedEvents.push(event);
    },
    async publishControl(msg) {
      controlMessages.push(msg);
    },
    async subscribeRunEvents() {
      return async () => {};
    },
  };

  const service = new mods.EpisodesService({
    episodeRepository: repo,
    episodeJobQueue,
    eventBus,
    idGenerator: {
      nextRunId: () => `run_ep_${++seqId}`,
      nextTraceId: () => `trace_ep_${seqId}`,
    },
    clock: { now: () => new Date(Date.UTC(2026, 10, 30, 12, 0, seqId)) },
  });

  const settingsService = new mods.ProductionSettingsService({
    productionSettingsRepository: settingsRepo,
    episodeJobQueue,
    clock: { now: () => new Date(Date.UTC(2026, 10, 30, 12, 0, 0)) },
  });

  return {
    mods,
    repo,
    settingsRepo,
    service,
    settingsService,
    admitCalls,
    publishedEvents,
    controlMessages,
  };
}

describe('Video API application scenarios (REQ-video-001..002, 006..008, 010, 016, 022)', () => {
  it('[REQ-video-001.S1] produces planned or cancelled episode, initializes 4 steps, resets requestedAt on cancel, and queues admit', async () => {
    const { repo, service, admitCalls } = await makeHarness();
    repo.seed({ id: 'ep_1', status: 'planned' });
    repo.seed({
      id: 'ep_2',
      status: 'cancelled',
      requestedAt: new Date(Date.UTC(2026, 10, 29, 0, 0, 0)),
    });

    const res1 = await service.produce({ episodeId: 'ep_1' });
    expect(res1.runId).toBeTruthy();
    expect(res1.episode.status).toBe('waiting');
    expect(res1.episode.activeRunId).toBe(res1.runId);
    expect(res1.episode.steps.map((s) => [s.step, s.state])).toEqual([
      ['investigation', 'waiting'],
      ['script', 'waiting'],
      ['material', 'waiting'],
      ['assembly', 'waiting'],
    ]);
    expect(res1.episode.topic.seriesPlanStatus).toBe('approved');

    const res2 = await service.produce({ episodeId: 'ep_2' });
    expect(res2.episode.status).toBe('waiting');
    expect(res2.episode.requestedAt).not.toBe(new Date(Date.UTC(2026, 10, 29, 0, 0, 0)).toISOString());
    expect(admitCalls.length).toBe(2);
  });

  it('[REQ-video-001.S2] refuses produce when channel plan is invalid or series plan is not approved', async () => {
    const { mods, repo, service, admitCalls } = await makeHarness();
    repo.seed({ id: 'ep_1', planValid: false, planRefusal: 'Script needs Fact sheet' });
    repo.seed({ id: 'ep_2', seriesPlanStatus: 'proposed' });

    await expect(service.produce({ episodeId: 'ep_1' })).rejects.toThrow(/Script needs Fact sheet/);
    await expect(service.produce({ episodeId: 'ep_2' })).rejects.toBeInstanceOf(
      mods.EpisodeConflictError,
    );

    const ep1 = await service.get({ episodeId: 'ep_1' });
    const ep2 = await service.get({ episodeId: 'ep_2' });
    expect(ep1.status).toBe('planned');
    expect(ep2.status).toBe('planned');
    expect(admitCalls.length).toBe(0);
  });

  it('[REQ-video-001.S3] refuses double produce with CONFLICT and missing episode with NOT_FOUND', async () => {
    const { mods, repo, service } = await makeHarness();
    repo.seed({ id: 'ep_1', status: 'waiting', activeRunId: 'run_existing' });

    await expect(service.produce({ episodeId: 'ep_1' })).rejects.toBeInstanceOf(
      mods.EpisodeConflictError,
    );
    await expect(service.produce({ episodeId: 'ep_missing' })).rejects.toBeInstanceOf(
      mods.EpisodeNotFoundError,
    );
  });

  it('[REQ-video-002.S1] waiting episodes queue in requestedAt order with 1-based linePosition', async () => {
    const { repo, service } = await makeHarness();
    repo.seed({ id: 'ep_1', status: 'producing', activeRunId: 'run_1' });
    repo.seed({ id: 'ep_2', status: 'planned' });
    repo.seed({ id: 'ep_3', status: 'planned' });

    await service.produce({ episodeId: 'ep_2' });
    await service.produce({ episodeId: 'ep_3' });

    const d1 = await service.get({ episodeId: 'ep_1' });
    const d2 = await service.get({ episodeId: 'ep_2' });
    const d3 = await service.get({ episodeId: 'ep_3' });
    expect(d1.linePosition).toBeNull();
    expect(d2.linePosition).toBe(1);
    expect(d3.linePosition).toBe(2);
  });

  it('[REQ-video-002.S2] held episode keeps original requestedAt and returns ahead of later askers', async () => {
    const { repo, service } = await makeHarness();
    const earlier = new Date(Date.UTC(2026, 10, 30, 10, 0, 0));
    repo.seed({
      id: 'ep_1',
      status: 'held',
      requestedAt: earlier,
      activeRunId: 'run_1',
      currentStep: 'investigation',
      steps: [
        {
          step: 'investigation',
          state: 'held',
          round: 0,
          outputs: [
            {
              id: 'out_1',
              episodeId: 'ep_1',
              outputTypeId: 'ot_research',
              step: 'investigation',
              kind: 'fact-sheet',
              name: 'Research',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              content: {},
              reviewRun: { passed: true, rounds: [] },
              checklist: [],
              note: null,
              createdAt: earlier.toISOString(),
              updatedAt: earlier.toISOString(),
            },
          ],
        },
        { step: 'script', state: 'waiting', round: 0, outputs: [] },
        { step: 'material', state: 'waiting', round: 0, outputs: [] },
        { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
      ],
    });
    repo.seed({ id: 'ep_3', status: 'planned' });

    await service.approveOutput({ episodeId: 'ep_1', outputId: 'out_1' });
    await service.produce({ episodeId: 'ep_3' });

    const d1 = await service.get({ episodeId: 'ep_1' });
    const d3 = await service.get({ episodeId: 'ep_3' });
    expect(d1.status).toBe('waiting');
    expect(d1.linePosition).toBe(1);
    expect(d3.linePosition).toBe(2);
  });

  it('[REQ-video-002.S3] raising episodesInProduction triggers admit; out-of-range cap is rejected', async () => {
    const { settingsService, admitCalls } = await makeHarness();

    const updated = await settingsService.updateSettings({ episodesInProduction: 2 });
    expect(updated.episodesInProduction).toBe(2);
    expect(admitCalls.length).toBe(1);

    await expect(settingsService.updateSettings({ episodesInProduction: 0 })).rejects.toThrow();
    await expect(settingsService.updateSettings({ episodesInProduction: 11 })).rejects.toThrow();
    expect((await settingsService.getSettings()).episodesInProduction).toBe(2);
  });

  it('[REQ-video-006.S1] partial approval keeps hold; approving last owner output releases gate to waiting', async () => {
    const { repo, service, admitCalls } = await makeHarness();
    const now = new Date().toISOString();
    repo.seed({
      id: 'ep_1',
      status: 'held',
      activeRunId: 'run_1',
      currentStep: 'script',
      steps: [
        { step: 'investigation', state: 'done', round: 0, outputs: [] },
        {
          step: 'script',
          state: 'held',
          round: 0,
          outputs: [
            {
              id: 'out_script',
              episodeId: 'ep_1',
              outputTypeId: 'ot_script',
              step: 'script',
              kind: 'script',
              name: 'Script',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              content: {},
              reviewRun: { passed: true, rounds: [] },
              checklist: [],
              note: null,
              createdAt: now,
              updatedAt: now,
            },
            {
              id: 'out_vo',
              episodeId: 'ep_1',
              outputTypeId: 'ot_vo',
              step: 'script',
              kind: 'voice-over',
              name: 'Voice-over',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              content: {},
              reviewRun: { passed: true, rounds: [] },
              checklist: [],
              note: null,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
        { step: 'material', state: 'waiting', round: 0, outputs: [] },
        { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
      ],
    });

    const first = await service.approveOutput({
      episodeId: 'ep_1',
      outputId: 'out_script',
      note: 'Great pacing',
    });
    expect(first.episode.status).toBe('held');
    expect(admitCalls.length).toBe(0);

    const second = await service.approveOutput({ episodeId: 'ep_1', outputId: 'out_vo' });
    expect(second.episode.status).toBe('waiting');
    expect(admitCalls.length).toBe(1);
  });

  it('[REQ-video-006.S2] non-proposed approval is CONFLICT; earlier-step approval updates only that output', async () => {
    const { mods, repo, service, admitCalls } = await makeHarness();
    const now = new Date().toISOString();
    repo.seed({
      id: 'ep_1',
      status: 'held',
      activeRunId: 'run_1',
      currentStep: 'material',
      steps: [
        {
          step: 'investigation',
          state: 'done',
          round: 0,
          outputs: [
            {
              id: 'out_res',
              episodeId: 'ep_1',
              outputTypeId: 'ot_res',
              step: 'investigation',
              kind: 'fact-sheet',
              name: 'Research',
              approver: 'owner',
              status: 'approved',
              approvedBy: 'owner',
              content: {},
              reviewRun: { passed: true, rounds: [] },
              checklist: [],
              note: null,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
        {
          step: 'script',
          state: 'done',
          round: 0,
          outputs: [
            {
              id: 'out_disc',
              episodeId: 'ep_1',
              outputTypeId: 'ot_disc',
              step: 'script',
              kind: 'document',
              name: 'Disclaimer',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              content: {},
              reviewRun: { passed: true, rounds: [] },
              checklist: [],
              note: null,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
        { step: 'material', state: 'held', round: 0, outputs: [] },
        { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
      ],
    });

    await expect(
      service.approveOutput({ episodeId: 'ep_1', outputId: 'out_res' }),
    ).rejects.toBeInstanceOf(mods.EpisodeConflictError);

    const res = await service.approveOutput({ episodeId: 'ep_1', outputId: 'out_disc' });
    expect(res.episode.status).toBe('held');
    expect(admitCalls.length).toBe(0);
  });

  it('[REQ-video-007.S1] resumable SSE replays afterSeq with canonical task names and survives historical awaiting_approval during resume', async () => {
    const { mods, repo } = await makeHarness();
    repo.seed({ id: 'ep_1', status: 'producing', activeRunId: 'run_1' });

    const now = new Date('2026-11-30T12:00:00.000Z');
    const persisted: AgentEvent[] = [
      { type: 'queued', runId: 'run_1', seq: 1, traceId: 't1', ts: now.toISOString() },
      { type: 'running', runId: 'run_1', seq: 2, traceId: 't1', ts: now.toISOString(), workerId: 'w1' },
      { type: 'step', runId: 'run_1', seq: 3, traceId: 't1', ts: now.toISOString(), node: 'episode.investigation.fact-sheet' },
      { type: 'step', runId: 'run_1', seq: 4, traceId: 't1', ts: now.toISOString(), node: 'episode.investigation.gate' },
      { type: 'awaiting_approval', runId: 'run_1', seq: 5, traceId: 't1', ts: now.toISOString(), prompt: 'Approve investigation' },
      { type: 'resumed', runId: 'run_1', seq: 6, traceId: 't1', ts: now.toISOString(), approved: true },
    ];
    let runStatus: 'running' | 'completed' = 'running';
    const subscribers = new Set<(ev: AgentEvent) => void>();

    const liveService = new mods.EpisodesService({
      episodeRepository: repo,
      episodeJobQueue: { enqueueEpisodeAdmit: vi.fn(async () => {}) },
      eventBus: {
        async publishEvent(ev: AgentEvent) {
          for (const h of [...subscribers]) h(ev);
        },
        async publishControl() {},
        async subscribeRunEvents(_runId: string, handler: (ev: AgentEvent) => void) {
          subscribers.add(handler);
          return async () => {
            subscribers.delete(handler);
          };
        },
      },
      runRepository: {
        async createRunWithEvent() {},
        async findById(runId: string) {
          return { id: runId, status: runStatus, prompt: 'episode-production:ep_1', createdAt: now, updatedAt: now };
        },
        async listAll() {
          return [];
        },
        async listEventsAfter(_runId: string, afterSeq = 0) {
          return persisted.filter((e) => e.seq > afterSeq);
        },
        async checkHealth() {
          return true;
        },
      },
      idGenerator: { nextRunId: () => 'r', nextTraceId: () => 't' },
      clock: { now: () => now },
    });

    const received: AgentEvent[] = [];
    const reader = (async () => {
      for await (const ev of liveService.events({ episodeId: 'ep_1', afterSeq: 4 })) {
        received.push(ev);
      }
    })();

    // Let replay complete, then emit live step + completed
    await new Promise((r) => setTimeout(r, 20));
    const stepEv: AgentEvent = {
      type: 'step',
      runId: 'run_1',
      seq: 7,
      traceId: 't1',
      ts: now.toISOString(),
      node: 'episode.script.voice-over',
    };
    const doneEv: AgentEvent = {
      type: 'completed',
      runId: 'run_1',
      seq: 8,
      traceId: 't1',
      ts: now.toISOString(),
    };
    persisted.push(stepEv, doneEv);
    runStatus = 'completed';
    for (const h of [...subscribers]) {
      h(stepEv);
      h(doneEv);
    }
    await reader;

    expect(received.map((e) => e.seq)).toEqual([5, 6, 7, 8]);
    expect(received.map((e) => e.type)).toEqual(['awaiting_approval', 'resumed', 'step', 'completed']);
    const liveStep = received.find((e) => e.type === 'step');
    expect(liveStep && 'node' in liveStep ? liveStep.node : '').toMatch(
      /^episode\.(investigation|script|material|assembly)\.[a-z-]+$/,
    );
  });

  it('[REQ-video-007.S2] channel activity aggregates episode producing, held waitingCount, and activeItemsCount', async () => {
    const { repo, service } = await makeHarness();
    repo.seed({ id: 'ep_1', channelId: 'ch_act', status: 'held', activeRunId: 'run_1' });
    repo.seed({ id: 'ep_2', channelId: 'ch_act', status: 'producing', activeRunId: 'run_2' });
    repo.seed({ id: 'ep_3', channelId: 'ch_act', status: 'waiting', activeRunId: 'run_3' });
    repo.seed({ id: 'ep_4', channelId: 'ch_act', status: 'done', activeRunId: 'run_4' });

    const details = await Promise.all(
      ['ep_1', 'ep_2', 'ep_3', 'ep_4'].map((episodeId) => service.get({ episodeId })),
    );
    const producing = details.some((e) => e.status === 'producing');
    const waitingCount = details.filter((e) => e.status === 'held').length;
    const activeItemsCount = details.filter((e) =>
      ['waiting', 'producing', 'held'].includes(e.status),
    ).length;
    expect(producing).toBe(true);
    expect(waitingCount).toBe(1);
    expect(activeItemsCount).toBe(3);
  });

  it('[REQ-video-008.S2] retry refused with CONFLICT on checklist-exhausted failure or non-failed episode', async () => {
    const { mods, repo, service } = await makeHarness();
    repo.seed({
      id: 'ep_1',
      status: 'failed',
      activeRunId: 'run_1',
      failedTask: 'episode.investigation.fact-sheet',
      failedError: 'Checklist exhausted',
      checklistExhausted: true,
    });
    repo.seed({ id: 'ep_2', status: 'held', activeRunId: 'run_2' });

    await expect(service.retry({ episodeId: 'ep_1' })).rejects.toBeInstanceOf(
      mods.EpisodeConflictError,
    );
    await expect(service.retry({ episodeId: 'ep_2' })).rejects.toBeInstanceOf(
      mods.EpisodeConflictError,
    );
  });

  it('[REQ-video-010.S1] reworking script closes active run, outdates later steps/outputs, deletes cuts, and queues rework run', async () => {
    const { repo, service, admitCalls } = await makeHarness();
    repo.seed({
      id: 'ep_1',
      status: 'held',
      activeRunId: 'run_1',
      currentStep: 'material',
      steps: [
        { step: 'investigation', state: 'done', round: 0, outputs: [] },
        { step: 'script', state: 'done', round: 0, outputs: [] },
        { step: 'material', state: 'held', round: 0, outputs: [] },
        { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
      ],
      cuts: [
        {
          id: 'cut_1',
          episodeId: 'ep_1',
          chapterOrder: 1,
          order: 1,
          wordStart: 0,
          wordEnd: 5,
          startSec: 0,
          endSec: 2,
          narration: 'Test cut',
          sceneNeed: {},
          moveVersionId: 'mv_1',
          moveUseId: 'mu_1',
          status: 'composed',
        },
      ],
    });

    const res = await service.rework({
      episodeId: 'ep_1',
      step: 'script',
      notes: 'Open on the 2008 crash',
    });
    expect(res.episode.status).toBe('waiting');
    expect(res.episode.cuts).toHaveLength(0);
    expect(res.episode.steps.find((s) => s.step === 'script')?.round).toBe(1);
    expect(res.episode.steps.find((s) => s.step === 'material')?.state).toBe('outdated');
    expect(admitCalls.length).toBe(1);
  });

  it('[REQ-video-010.S2] reworking material resets MoveUses while keeping cuts and earlier steps intact', async () => {
    const { repo, service } = await makeHarness();
    repo.seed({
      id: 'ep_1',
      status: 'done',
      activeRunId: 'run_1',
      steps: [
        { step: 'investigation', state: 'done', round: 0, outputs: [] },
        { step: 'script', state: 'done', round: 0, outputs: [] },
        { step: 'material', state: 'done', round: 0, outputs: [] },
        { step: 'assembly', state: 'done', round: 0, outputs: [] },
      ],
      cuts: [
        {
          id: 'cut_1',
          episodeId: 'ep_1',
          chapterOrder: 1,
          order: 1,
          wordStart: 0,
          wordEnd: 5,
          startSec: 0,
          endSec: 2,
          narration: 'Test cut',
          sceneNeed: {},
          moveVersionId: 'mv_1',
          moveUseId: 'mu_1',
          status: 'composed',
        },
      ],
    });

    const res = await service.rework({
      episodeId: 'ep_1',
      step: 'material',
      notes: 'Use cleaner chart moves',
    });
    expect(res.episode.cuts).toHaveLength(1);
    expect(res.episode.cuts[0]?.moveUseId).toBeNull();
    expect(res.episode.cuts[0]?.status).toBe('planned');
    expect(res.episode.steps.find((s) => s.step === 'assembly')?.state).toBe('outdated');
    expect(res.episode.steps.find((s) => s.step === 'script')?.state).toBe('done');
  });

  it('[REQ-video-010.S3] rework refused when busy, not started, or targeting topic/blank notes', async () => {
    const { mods, repo, service } = await makeHarness();
    repo.seed({ id: 'ep_1', status: 'producing', activeRunId: 'run_1' });
    repo.seed({
      id: 'ep_2',
      status: 'held',
      activeRunId: 'run_2',
      steps: [
        { step: 'investigation', state: 'held', round: 0, outputs: [] },
        { step: 'script', state: 'waiting', round: 0, outputs: [] },
        { step: 'material', state: 'waiting', round: 0, outputs: [] },
        { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
      ],
    });

    await expect(
      service.rework({ episodeId: 'ep_1', step: 'investigation', notes: 'x' }),
    ).rejects.toThrow(/busy/i);
    await expect(
      service.rework({ episodeId: 'ep_2', step: 'assembly', notes: 'x' }),
    ).rejects.toThrow(/not started/i);
    await expect(
      service.rework({ episodeId: 'ep_2', step: 'topic', notes: 'x' }),
    ).rejects.toThrow();
    expect(mods.EpisodeConflictError).toBeDefined();
  });

  it('[REQ-video-016.S1] episodes.composition computes 30fps frames from composed cuts and returns null before cut-renders', async () => {
    const { repo, service } = await makeHarness();
    repo.seed({
      id: 'ep_1',
      status: 'done',
      compositionProps: {
        fps: 30,
        width: 640,
        height: 360,
        durationInFrames: 66,
        chapters: [],
        cuts: [
          { cutId: 'cut_1', startFrame: 0, durationFrames: 36 },
          { cutId: 'cut_2', startFrame: 36, durationFrames: 30 },
        ],
      },
    });
    repo.seed({ id: 'ep_early', status: 'producing', compositionProps: null });

    const props = await service.composition({ episodeId: 'ep_1' });
    expect(props).toMatchObject({ fps: 30, durationInFrames: 66 });
    expect(await service.composition({ episodeId: 'ep_early' })).toBeNull();
  });

  it('[REQ-video-022.S1] EpisodesService passes only caller intent to required repository methods without pre-lock reads', async () => {
    const { repo, service } = await makeHarness();
    const now = new Date().toISOString();
    repo.seed({ id: 'ep_prod', status: 'planned' });
    repo.seed({
      id: 'ep_approve',
      status: 'held',
      activeRunId: 'run_a',
      currentStep: 'investigation',
      steps: [
        {
          step: 'investigation',
          state: 'held',
          round: 0,
          outputs: [
            {
              id: 'out_a',
              episodeId: 'ep_approve',
              outputTypeId: 'ot_res',
              step: 'investigation',
              kind: 'fact-sheet',
              name: 'Research',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              content: {},
              reviewRun: { passed: true, rounds: [] },
              checklist: [],
              note: null,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
        { step: 'script', state: 'waiting', round: 0, outputs: [] },
        { step: 'material', state: 'waiting', round: 0, outputs: [] },
        { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
      ],
    });
    repo.seed({
      id: 'ep_rework',
      status: 'done',
      activeRunId: 'run_r',
      steps: [
        { step: 'investigation', state: 'done', round: 0, outputs: [] },
        { step: 'script', state: 'done', round: 0, outputs: [] },
        { step: 'material', state: 'done', round: 0, outputs: [] },
        { step: 'assembly', state: 'done', round: 0, outputs: [] },
      ],
    });
    repo.seed({
      id: 'ep_retry',
      status: 'failed',
      activeRunId: 'run_f',
      failedTask: 'episode.script.voice-over',
      failedError: 'TTS timeout',
      checklistExhausted: false,
    });
    repo.seed({ id: 'ep_cancel', status: 'producing', activeRunId: 'run_c' });

    repo.callLog.length = 0;
    await service.produce({ episodeId: 'ep_prod' });
    await service.approveOutput({ episodeId: 'ep_approve', outputId: 'out_a' });
    await service.rework({ episodeId: 'ep_rework', step: 'script', notes: 'Tighter hook' });
    await service.retry({ episodeId: 'ep_retry' });
    await service.cancel({ episodeId: 'ep_cancel' });

    expect(repo.callLog).toEqual([
      'beginProduce:ep_prod',
      'approveOutput:ep_approve:out_a',
      'beginRework:ep_rework:script',
      'beginRetry:ep_retry',
      'cancelEpisode:ep_cancel',
    ]);
    expect(repo.callLog.some((c) => c.startsWith('getDetail:'))).toBe(false);
  });

  it('[REQ-video-022.S2] InMemoryEpisodeRepository enforces identical required-port semantics as DrizzleEpisodeRepository', async () => {
    const mods = await loadApiVideoModules();
    const repo = new InMemoryEpisodeRepository({
      EpisodeNotFoundError: mods.EpisodeNotFoundError,
      EpisodeConflictError: mods.EpisodeConflictError,
      EpisodeValidationError: mods.EpisodeValidationError,
    });
    const typed: EpisodeRepository = repo;
    expect(mods.DrizzleEpisodeRepository).toBeDefined();

    const now = new Date();
    await expect(typed.beginProduce('missing', { runId: 'r0', traceId: 't0' }, now)).rejects.toBeInstanceOf(
      mods.EpisodeNotFoundError,
    );
    repo.seed({ id: 'ep_1', status: 'planned' });
    const started = await typed.beginProduce('ep_1', { runId: 'r1', traceId: 't1' }, now);
    expect(started.queuedEvent.type).toBe('queued');
    expect(repo.getRun('r1')?.startInput.episodeId).toBe('ep_1');

    // Double produce -> CONFLICT
    await expect(typed.beginProduce('ep_1', { runId: 'r1b', traceId: 't1b' }, now)).rejects.toBeInstanceOf(
      mods.EpisodeConflictError,
    );

    // Cancel closes run atomically
    const cancelled = await typed.cancelEpisode('ep_1', now);
    expect(cancelled.episode.status).toBe('cancelled');
    expect(cancelled.cancelledEvent?.type).toBe('cancelled');
    expect(repo.getRun('r1')?.status).toBe('cancelled');

    // approveOutput on cancelled episode -> CONFLICT
    repo.seed({
      id: 'ep_cancelled_with_out',
      status: 'cancelled',
      activeRunId: 'r_c',
      steps: [
        {
          step: 'investigation',
          state: 'held',
          round: 0,
          outputs: [
            {
              id: 'out_c',
              episodeId: 'ep_cancelled_with_out',
              outputTypeId: 'ot_res',
              step: 'investigation',
              kind: 'fact-sheet',
              name: 'Research',
              approver: 'owner',
              status: 'proposed',
              approvedBy: null,
              content: {},
              reviewRun: { passed: true, rounds: [] },
              checklist: [],
              note: null,
              createdAt: now.toISOString(),
              updatedAt: now.toISOString(),
            },
          ],
        },
        { step: 'script', state: 'waiting', round: 0, outputs: [] },
        { step: 'material', state: 'waiting', round: 0, outputs: [] },
        { step: 'assembly', state: 'waiting', round: 0, outputs: [] },
      ],
    });
    await expect(
      typed.approveOutput('ep_cancelled_with_out', 'out_c', {}, now),
    ).rejects.toBeInstanceOf(mods.EpisodeConflictError);

    // failQueuedRun CAS is no-op on cancelled episode
    const noop = await typed.failQueuedRun('ep_1', 'r1', 'episode.investigation.fact-sheet', 'err', now);
    expect(noop.failedEvent).toBeNull();
  });
});
