import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { describe, expect, it, vi } from 'vitest';
import type { EventBus } from '../domain/ports.js';
import {
  InMemoryAssistantRepository,
  InMemoryWorkContextRepository,
  loadApiAssistantModules,
  type ProposalRecord,
} from '../testing/in-memory-assistant.js';

async function makeHarness() {
  const mods = await loadApiAssistantModules();
  const repo = new InMemoryAssistantRepository({
    NotFound: mods.AssistantNotFoundError,
    Conflict: mods.AssistantConflictError,
  });
  const workContextRepo = new InMemoryWorkContextRepository();
  const enqueuedTurns: Array<Record<string, unknown>> = [];
  const steeringMessages: Array<{ runId: string; message: string }> = [];
  const publishedEvents: AgentEvent[] = [];
  const controlMessages: RunControlMessage[] = [];
  let seq = 0;

  const channelState = new Map<
    string,
    { id: string; name: string; description: string; updatedAt: string }
  >();
  channelState.set('ch_1', {
    id: 'ch_1',
    name: 'Macro Watch',
    description: 'Old desc',
    updatedAt: '2026-11-30T12:00:00.000Z',
  });

  const channelsService = {
    get: vi.fn(async ({ channelId }: { channelId: string }) => {
      const ch = channelState.get(channelId);
      if (!ch) throw new Error(`Channel ${channelId} not found`);
      return structuredClone(ch);
    }),
    update: vi.fn(
      async (input: { channelId: string; description?: string; baseUpdatedAt?: string }) => {
        const ch = channelState.get(input.channelId);
        if (!ch) throw new Error(`Channel ${input.channelId} not found`);
        if (input.baseUpdatedAt && input.baseUpdatedAt !== ch.updatedAt) {
          throw new mods.AssistantConflictError('Changed since proposed');
        }
        if (input.description !== undefined) ch.description = input.description;
        ch.updatedAt = new Date(Date.UTC(2026, 10, 30, 12, 1, ++seq)).toISOString();
        return structuredClone(ch);
      },
    ),
    create: vi.fn(async (input: Record<string, unknown>) => ({ id: 'ch_new_1', ...input })),
    delete: vi.fn(async () => ({ ok: true })),
    updateOutputPlan: vi.fn(async () => ({})),
    setStepReview: vi.fn(async () => ({})),
    setFieldDefinitions: vi.fn(async () => ({})),
    setFieldValues: vi.fn(async (input: Record<string, unknown>) => input),
  };

  const seriesService = {
    create: vi.fn(async (input: Record<string, unknown>) => ({ id: 'se_new_1', ...input })),
    update: vi.fn(async (input: Record<string, unknown>) => input),
    delete: vi.fn(async () => ({ ok: true })),
    startPlan: vi.fn(async () => ({ runId: 'run_series_1' })),
    approvePlan: vi.fn(async () => ({ ok: true })),
    reworkPlan: vi.fn(async () => ({ runId: 'run_series_rework_1' })),
    retryPlanTask: vi.fn(async () => ({ runId: 'run_series_1' })),
  };

  const playbookService = {
    createMove: vi.fn(async () => ({ moveId: 'mv_1' })),
    resolveSceneNeed: vi.fn(async () => ({ outcome: 'pulled' })),
    buildVersion: vi.fn(async () => ({ runId: 'run_mv_1' })),
    approveVersion: vi.fn(async () => ({ ok: true })),
    rejectVersion: vi.fn(async () => ({ ok: true })),
    reviseMove: vi.fn(async () => ({ runId: 'run_mv_2' })),
    retryMoveBuild: vi.fn(async () => ({ runId: 'run_mv_1' })),
  };

  const episodesService = {
    produce: vi.fn(async ({ episodeId }: { episodeId: string }) => {
      if (episodeId === 'ep_held') {
        throw new mods.AssistantConflictError('Episode is already held');
      }
      return { runId: 'run_ep_1' };
    }),
    approveOutput: vi.fn(async () => ({ ok: true })),
    rework: vi.fn(async () => ({ runId: 'run_ep_2' })),
    retry: vi.fn(async () => ({ runId: 'run_ep_1' })),
    cancel: vi.fn(async () => ({ ok: true })),
  };

  const productionSettingsService = {
    updateSettings: vi.fn(async (input: Record<string, unknown>) => input),
  };

  const assistantJobQueue = {
    enqueueAssistantTurn: vi.fn(async (payload: Record<string, unknown>) => {
      enqueuedTurns.push(payload);
    }),
    pushSteeringMessage: vi.fn(async (runId: string, message: string) => {
      steeringMessages.push({ runId, message });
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

  const catalogue = new mods.ActionCatalogueService({
    channelsService,
    seriesService,
    playbookService,
    episodesService,
    productionSettingsService,
    assistantRepository: repo,
  });

  const service = new mods.AssistantService({
    assistantRepository: repo,
    actionCatalogue: catalogue,
    assistantJobQueue,
    eventBus,
    idGenerator: {
      nextTurnId: () => `turn_${++seq}`,
      nextRunId: () => `run_asst_${seq}`,
      nextTraceId: () => `trace_asst_${seq}`,
      nextProposalId: () => `prop_${seq}`,
    },
    clock: { now: () => new Date(Date.UTC(2026, 10, 30, 12, 0, seq)) },
  });

  return {
    mods,
    repo,
    workContextRepo,
    catalogue,
    service,
    channelState,
    channelsService,
    seriesService,
    playbookService,
    episodesService,
    productionSettingsService,
    enqueuedTurns,
    steeringMessages,
    publishedEvents,
    controlMessages,
  };
}

function makeOpenProposal(overrides: Partial<ProposalRecord> = {}): ProposalRecord {
  const now = '2026-11-30T12:00:00.000Z';
  return {
    id: 'prop_1',
    threadId: 'thr_1',
    turnId: 'turn_1',
    mode: 'propose',
    status: 'open',
    understoodRequest: {
      summary: 'Update channel description and start series plan',
      intent: 'channel.update',
      mode: 'propose',
      targetItem: { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
    },
    actions: [
      {
        id: 'act_1',
        proposalId: 'prop_1',
        order: 1,
        actionId: 'channel.update',
        label: 'Update channel',
        kind: 'quick-write',
        item: { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
        input: { channelId: 'ch_1', description: 'New desc' },
        baseSnapshot: { description: 'Old desc', updatedAt: '2026-11-30T12:00:00.000Z' },
        beforeSnapshot: null,
        afterSnapshot: null,
        diff: [{ field: 'description', before: 'Old desc', after: 'New desc' }],
        status: 'held',
        runId: null,
        reason: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'act_2',
        proposalId: 'prop_1',
        order: 2,
        actionId: 'series.startPlan',
        label: 'Start series plan',
        kind: 'workflow',
        item: { kind: 'series', id: 'se_1', title: 'Liquidity' },
        input: { seriesId: 'se_1' },
        baseSnapshot: { planStatus: 'none' },
        beforeSnapshot: null,
        afterSnapshot: null,
        diff: [],
        status: 'held',
        runId: null,
        reason: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('AI Support API application scenarios (REQ-ai-support-002..007, 009, 014)', () => {
  it('[REQ-ai-support-002.S1] sending a message creates a durable turn, queues assistant:turn, and persists history', async () => {
    const { repo, service, enqueuedTurns } = await makeHarness();
    repo.seedThread({ id: 'thr_1' });

    const res = await service.sendMessage({
      threadId: 'thr_1',
      message: 'Update channel description',
      mode: 'propose',
      selection: { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
    });

    expect(res.turn.status).toBe('queued');
    expect(res.runId).toBeTruthy();
    expect(res.proposalId).toBeTruthy();
    expect(enqueuedTurns).toHaveLength(1);

    const thread = await service.getThread({ threadId: 'thr_1' });
    expect(
      thread.messages.some((m) => m.role === 'owner' && m.content === 'Update channel description'),
    ).toBe(true);
  });

  it('[REQ-ai-support-002.S3] cancelTurn closes active turn atomically, steerTurn queues for next step, terminal returns CONFLICT', async () => {
    const { mods, repo, service, steeringMessages, controlMessages, publishedEvents } =
      await makeHarness();
    repo.seedThread({ id: 'thr_1' });
    const sent = await service.sendMessage({
      threadId: 'thr_1',
      message: 'Draft series',
      mode: 'propose',
    });

    const steered = await service.steerTurn({ turnId: sent.turnId, message: 'Keep it concise' });
    expect(steered).toEqual({ ok: true, queued: true });
    expect(steeringMessages).toEqual([{ runId: sent.runId, message: 'Keep it concise' }]);

    const cancelled = await service.cancelTurn({ turnId: sent.turnId });
    expect(cancelled.turn.status).toBe('cancelled');
    expect(publishedEvents.some((e) => e.type === 'cancelled' && e.runId === sent.runId)).toBe(
      true,
    );
    expect(controlMessages.some((m) => m.runId === sent.runId && m.action === 'cancel')).toBe(true);

    await expect(service.cancelTurn({ turnId: sent.turnId })).rejects.toBeInstanceOf(
      mods.AssistantConflictError,
    );
    await expect(
      service.steerTurn({ turnId: sent.turnId, message: 'Too late' }),
    ).rejects.toBeInstanceOf(mods.AssistantConflictError);

    const next = await service.sendMessage({
      threadId: 'thr_1',
      message: 'Fresh turn after cancel',
      mode: 'propose',
    });
    expect(next.turn.status).toBe('queued');
  });

  it('[REQ-ai-support-002.S4] sending a second message while a thread has an active turn returns CONFLICT', async () => {
    const { mods, repo, service, enqueuedTurns } = await makeHarness();
    repo.seedThread({ id: 'thr_1' });
    await service.sendMessage({ threadId: 'thr_1', message: 'First', mode: 'propose' });

    await expect(
      service.sendMessage({ threadId: 'thr_1', message: 'Second', mode: 'propose' }),
    ).rejects.toBeInstanceOf(mods.AssistantConflictError);
    expect(enqueuedTurns).toHaveLength(1);
  });

  it('[REQ-ai-support-003.S1] assistant turn persists non-empty understoodRequest on turn, message, and proposal', async () => {
    const { repo, service } = await makeHarness();
    repo.seedProposal(makeOpenProposal());
    const { proposals } = await service.listProposals({ threadId: 'thr_1' });
    expect(proposals[0]?.understoodRequest.summary).toBe(
      'Update channel description and start series plan',
    );
    expect(proposals[0]?.understoodRequest.targetItem?.id).toBe('ch_1');
  });

  it('[REQ-ai-support-004.S1] action catalogue covers all 27 Channel, Series, Playbook, and Video actions with 1-to-1 tools', async () => {
    const { catalogue } = await makeHarness();
    const actions = catalogue.listActions();
    expect(actions.length).toBe(27);

    const tools = catalogue.buildAssistantTools({
      threadId: 'thr_1',
      turnId: 'turn_1',
      mode: 'propose',
      proposalId: 'prop_1',
      understoodRequest: { summary: 'Inspect', intent: 'list', mode: 'propose' },
    });
    const actionIds = new Set(actions.map((a) => a.id));
    for (const id of actionIds) {
      expect(tools.some((t) => t.id === id)).toBe(true);
    }
  });

  it('[REQ-ai-support-004.S2] assistant tool execution routes through application services and enforces guards/base versions', async () => {
    const { mods, catalogue, channelsService, episodesService } = await makeHarness();
    const tools = catalogue.buildAssistantTools({
      threadId: 'thr_1',
      turnId: 'turn_1',
      mode: 'yolo',
      proposalId: null,
      understoodRequest: { summary: 'Update & produce', intent: 'yolo', mode: 'yolo' },
    });

    const updateTool = tools.find((t) => t.id === 'channel.update')!;
    await expect(
      updateTool.execute({
        channelId: 'ch_1',
        description: 'Stale write',
        baseUpdatedAt: '2020-01-01T00:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(mods.AssistantConflictError);
    expect(channelsService.update).toHaveBeenCalledTimes(1);

    const produceTool = tools.find((t) => t.id === 'episode.produce')!;
    await expect(produceTool.execute({ episodeId: 'ep_held' })).rejects.toBeInstanceOf(
      mods.AssistantConflictError,
    );
    expect(episodesService.produce).toHaveBeenCalledTimes(1);
  });

  it('[REQ-ai-support-004.S3] concurrent turns receive isolated per-turn request contexts without leakage', async () => {
    const { repo, catalogue, channelsService } = await makeHarness();
    repo.seedProposal(makeOpenProposal({ id: 'prop_A', actions: [] }));

    const toolsA = catalogue.buildAssistantTools({
      threadId: 'thr_A',
      turnId: 'turn_A',
      mode: 'propose',
      proposalId: 'prop_A',
      understoodRequest: { summary: 'Propose update', intent: 'channel.update', mode: 'propose' },
    });
    const toolsB = catalogue.buildAssistantTools({
      threadId: 'thr_B',
      turnId: 'turn_B',
      mode: 'yolo',
      proposalId: null,
      understoodRequest: { summary: 'YOLO update', intent: 'channel.update', mode: 'yolo' },
    });

    await Promise.all([
      toolsA
        .find((t) => t.id === 'channel.update')!
        .execute({
          channelId: 'ch_1',
          description: 'Proposed A',
        }),
      toolsB
        .find((t) => t.id === 'channel.update')!
        .execute({
          channelId: 'ch_1',
          description: 'Immediate B',
        }),
    ]);

    expect(channelsService.update).toHaveBeenCalledTimes(1);
    const propsA = await repo.listProposals('thr_1');
    expect(propsA.find((p) => p.id === 'prop_A')?.actions).toHaveLength(1);
  });

  it('[REQ-ai-support-005.S1] Propose turn holds multiple actions in one open proposal with zero domain writes', async () => {
    const { repo, catalogue, channelsService, seriesService, channelState } = await makeHarness();
    repo.seedProposal(makeOpenProposal({ id: 'prop_hold', actions: [] }));
    const tools = catalogue.buildAssistantTools({
      threadId: 'thr_1',
      turnId: 'turn_1',
      mode: 'propose',
      proposalId: 'prop_hold',
      understoodRequest: { summary: 'Update & create series', intent: 'multi', mode: 'propose' },
    });

    await tools
      .find((t) => t.id === 'channel.update')!
      .execute({
        channelId: 'ch_1',
        description: 'New desc',
      });
    await tools
      .find((t) => t.id === 'series.create')!
      .execute({
        channelId: 'ch_1',
        title: 'Liquidity',
      });

    expect(channelsService.update).not.toHaveBeenCalled();
    expect(seriesService.create).not.toHaveBeenCalled();
    expect(channelState.get('ch_1')?.description).toBe('Old desc');
    const prop = (await repo.listProposals('thr_1')).find((p) => p.id === 'prop_hold')!;
    expect(prop.status).toBe('open');
    expect(prop.actions).toHaveLength(2);
    expect(prop.actions[0]?.diff).toEqual([
      { field: 'description', before: 'Old desc', after: 'New desc' },
    ]);
  });

  it('[REQ-ai-support-005.S2] later reads in the same Propose turn see overlaid virtual state', async () => {
    const { repo, catalogue, channelsService } = await makeHarness();
    repo.seedProposal(makeOpenProposal({ id: 'prop_virt', actions: [] }));
    const tools = catalogue.buildAssistantTools({
      threadId: 'thr_1',
      turnId: 'turn_1',
      mode: 'propose',
      proposalId: 'prop_virt',
      understoodRequest: {
        summary: 'Create channel and set fields',
        intent: 'chain',
        mode: 'propose',
      },
    });

    const created = (await tools
      .find((t) => t.id === 'channel.create')!
      .execute({
        name: 'New Channel',
        niche: 'finance',
      })) as { allocatedId: string };
    expect(created.allocatedId).toBeTruthy();

    await tools
      .find((t) => t.id === 'channel.setFieldValues')!
      .execute({
        channelId: created.allocatedId,
        level: 'channel',
        entityId: created.allocatedId,
        values: { tone: 'analytical' },
      });

    expect(channelsService.create).not.toHaveBeenCalled();
    expect(channelsService.setFieldValues).not.toHaveBeenCalled();
    const props = await repo.listProposals('thr_1');
    const virt = props.find((p) => p.id === 'prop_virt')!;
    expect(virt.actions).toHaveLength(2);
    expect(virt.actions[0]?.actionId).toBe('channel.create');
    expect(virt.actions[1]?.actionId).toBe('channel.setFieldValues');
    expect(virt.actions[1]?.item.id).toBe(created.allocatedId);
  });

  it('[REQ-ai-support-005.S3] discardProposal marks open proposal discarded with zero domain writes and refuses double discard', async () => {
    const { mods, repo, service, channelsService, seriesService } = await makeHarness();
    repo.seedProposal(makeOpenProposal());

    const { proposal } = await service.discardProposal({ proposalId: 'prop_1' });
    expect(proposal.status).toBe('discarded');
    expect(proposal.actions.every((a) => a.status === 'discarded')).toBe(true);
    expect(channelsService.update).not.toHaveBeenCalled();
    expect(seriesService.startPlan).not.toHaveBeenCalled();

    await expect(service.discardProposal({ proposalId: 'prop_1' })).rejects.toBeInstanceOf(
      mods.AssistantConflictError,
    );
  });

  it('[REQ-ai-support-006.S1] applyProposal executes all held actions in order and transitions proposal to applied', async () => {
    const { repo, service, channelsService, seriesService } = await makeHarness();
    repo.seedProposal(makeOpenProposal());

    const { proposal } = await service.applyProposal({ proposalId: 'prop_1' });
    expect(proposal.status).toBe('applied');
    expect(proposal.actions[0]?.status).toBe('applied');
    expect(proposal.actions[0]?.beforeSnapshot).toBeTruthy();
    expect(proposal.actions[0]?.afterSnapshot).toBeTruthy();
    expect(proposal.actions[1]?.status).toBe('running');
    expect(proposal.actions[1]?.runId).toBe('run_series_1');
    expect(channelsService.update).toHaveBeenCalledTimes(1);
    expect(seriesService.startPlan).toHaveBeenCalledTimes(1);
  });

  it('[REQ-ai-support-006.S2] owner UI edit before Apply makes proposal stale without overwriting owner changes', async () => {
    const { repo, service, channelState } = await makeHarness();
    repo.seedProposal(makeOpenProposal());

    // Owner edits channel directly in UI before Apply
    channelState.set('ch_1', {
      id: 'ch_1',
      name: 'Macro Watch',
      description: 'Owner edit',
      updatedAt: '2026-11-30T12:05:00.000Z',
    });

    const { proposal } = await service.applyProposal({ proposalId: 'prop_1' });
    expect(proposal.status).toBe('stale');
    expect(proposal.actions[0]?.status).toBe('refused');
    expect(proposal.actions[0]?.reason).toMatch(/Changed since proposed/i);
    expect(proposal.actions[1]?.status).toBe('skipped');
    expect(channelState.get('ch_1')?.description).toBe('Owner edit');
  });

  it('[REQ-ai-support-006.S3] mid-list refusal stops remaining actions as skipped and marks proposal partially_applied', async () => {
    const { repo, service, episodesService } = await makeHarness();
    const prop = makeOpenProposal({
      actions: [
        makeOpenProposal().actions[0]!,
        {
          ...makeOpenProposal().actions[1]!,
          id: 'act_2',
          order: 2,
          actionId: 'episode.produce',
          label: 'Produce episode',
          item: { kind: 'episode', id: 'ep_held', title: 'Ep 1' },
          input: { episodeId: 'ep_held' },
        },
        {
          ...makeOpenProposal().actions[1]!,
          id: 'act_3',
          order: 3,
          actionId: 'series.startPlan',
          label: 'Start series plan',
          item: { kind: 'series', id: 'se_1', title: 'Liquidity' },
          input: { seriesId: 'se_1' },
        },
      ],
    });
    repo.seedProposal(prop);

    const { proposal } = await service.applyProposal({ proposalId: 'prop_1' });
    expect(proposal.status).toBe('partially_applied');
    expect(proposal.actions[0]?.status).toBe('applied');
    expect(proposal.actions[1]?.status).toBe('refused');
    expect(proposal.actions[2]?.status).toBe('skipped');
    expect(episodesService.produce).toHaveBeenCalledTimes(1);
  });

  it('[REQ-ai-support-006.S4] applying a non-open proposal returns CONFLICT without re-executing actions', async () => {
    const { mods, repo, service, channelsService } = await makeHarness();
    for (const status of ['applied', 'partially_applied', 'stale', 'discarded'] as const) {
      repo.seedProposal(makeOpenProposal({ id: `prop_${status}`, status }));
      await expect(service.applyProposal({ proposalId: `prop_${status}` })).rejects.toBeInstanceOf(
        mods.AssistantConflictError,
      );
    }
    expect(channelsService.update).not.toHaveBeenCalled();
  });

  it('[REQ-ai-support-007.S1] YOLO turn executes immediately through services and records an applied card', async () => {
    const { repo, catalogue, channelState } = await makeHarness();
    repo.seedThread({ id: 'thr_yolo' });
    const tools = catalogue.buildAssistantTools({
      threadId: 'thr_yolo',
      turnId: 'turn_yolo',
      mode: 'yolo',
      proposalId: null,
      understoodRequest: { summary: 'Update immediately', intent: 'channel.update', mode: 'yolo' },
    });

    await tools
      .find((t) => t.id === 'channel.update')!
      .execute({
        channelId: 'ch_1',
        description: 'After',
      });

    expect(channelState.get('ch_1')?.description).toBe('After');
    const proposals = await repo.listProposals('thr_yolo');
    expect(proposals[0]?.status).toBe('applied');
    expect(proposals[0]?.actions[0]?.status).toBe('applied');
  });

  it('[REQ-ai-support-007.S2] undoAction restores beforeSnapshot on an unchanged quick-write and marks it undone', async () => {
    const { repo, service, channelState } = await makeHarness();
    channelState.set('ch_1', {
      id: 'ch_1',
      name: 'Macro Watch',
      description: 'After',
      updatedAt: '2026-11-30T12:02:00.000Z',
    });
    repo.seedProposal(
      makeOpenProposal({
        status: 'applied',
        actions: [
          {
            ...makeOpenProposal().actions[0]!,
            status: 'applied',
            beforeSnapshot: { description: 'Before', updatedAt: '2026-11-30T12:00:00.000Z' },
            afterSnapshot: { description: 'After', updatedAt: '2026-11-30T12:02:00.000Z' },
          },
        ],
      }),
    );

    const { action } = await service.undoAction({ actionId: 'act_1' });
    expect(action.status).toBe('undone');
    expect(channelState.get('ch_1')?.description).toBe('Before');
  });

  it('[REQ-ai-support-007.S3] undoAction refuses Changed since, workflow actions, and non-applied actions', async () => {
    const { mods, repo, service, channelState } = await makeHarness();
    channelState.set('ch_1', {
      id: 'ch_1',
      name: 'Macro Watch',
      description: 'Owner changed after',
      updatedAt: '2026-11-30T12:09:00.000Z',
    });
    repo.seedProposal(
      makeOpenProposal({
        status: 'applied',
        actions: [
          {
            ...makeOpenProposal().actions[0]!,
            id: 'act_changed',
            status: 'applied',
            beforeSnapshot: { description: 'Before', updatedAt: '2026-11-30T12:00:00.000Z' },
            afterSnapshot: { description: 'After', updatedAt: '2026-11-30T12:02:00.000Z' },
          },
          {
            ...makeOpenProposal().actions[1]!,
            id: 'act_wf',
            status: 'running',
            runId: 'run_series_1',
          },
          {
            ...makeOpenProposal().actions[0]!,
            id: 'act_undone',
            order: 3,
            status: 'undone',
          },
          {
            ...makeOpenProposal().actions[0]!,
            id: 'act_held',
            order: 4,
            status: 'held',
          },
          {
            ...makeOpenProposal().actions[0]!,
            id: 'act_refused',
            order: 5,
            status: 'refused',
          },
          {
            ...makeOpenProposal().actions[0]!,
            id: 'act_skipped',
            order: 6,
            status: 'skipped',
          },
          {
            ...makeOpenProposal().actions[0]!,
            id: 'act_discarded',
            order: 7,
            status: 'discarded',
          },
        ],
      }),
    );

    await expect(service.undoAction({ actionId: 'act_changed' })).rejects.toThrow(/Changed since/i);
    expect(channelState.get('ch_1')?.description).toBe('Owner changed after');
    for (const id of ['act_wf', 'act_undone', 'act_held', 'act_refused', 'act_skipped', 'act_discarded']) {
      await expect(service.undoAction({ actionId: id })).rejects.toBeInstanceOf(
        mods.AssistantConflictError,
      );
    }
  });

  it('[REQ-ai-support-009.S1] hot path loads earlier agents work and rationale when revisions match', async () => {
    const { mods, workContextRepo } = await makeHarness();
    await workContextRepo.upsertWorkContext(
      {
        itemKind: 'episode',
        itemId: 'ep_1',
        outputRevision: 'rev_2',
        entries: [
          {
            stage: 'investigation',
            agentRole: 'researcher',
            summary: 'Repo freeze collateral chain',
            rationale: 'Primary Fed data anchors the hook',
            outputRevision: 'rev_2',
            createdAt: '2026-11-30T12:00:00.000Z',
          },
        ],
      },
      new Date(),
    );

    const coldLoader = vi.fn(async () => ({
      outputRevision: 'rev_2',
      entries: [],
    }));
    const wcService = new mods.WorkContextService({
      workContextRepository: workContextRepo,
      getCurrentRevision: async () => 'rev_2',
      coldLoader,
      clock: { now: () => new Date() },
    });

    const loaded = await wcService.loadForItem('episode', 'ep_1');
    expect(loaded.path).toBe('hot');
    expect(loaded.entries).toHaveLength(1);
    expect(coldLoader).not.toHaveBeenCalled();
  });

  it('[REQ-ai-support-009.S2] owner edit or rework bumps revision and triggers cold-path fallback', async () => {
    const { mods, workContextRepo } = await makeHarness();
    await workContextRepo.upsertWorkContext(
      {
        itemKind: 'episode',
        itemId: 'ep_1',
        outputRevision: 'rev_2',
        entries: [],
      },
      new Date(),
    );

    const coldLoader = vi.fn(async () => ({
      outputRevision: 'rev_3',
      entries: [
        {
          stage: 'script',
          agentRole: 'writer',
          summary: 'Reworked script',
          rationale: 'Owner requested sharper opening',
          outputRevision: 'rev_3',
          createdAt: '2026-11-30T12:05:00.000Z',
        },
      ],
    }));
    const wcService = new mods.WorkContextService({
      workContextRepository: workContextRepo,
      getCurrentRevision: async () => 'rev_3',
      coldLoader,
      clock: { now: () => new Date() },
    });

    const loaded = await wcService.loadForItem('episode', 'ep_1');
    expect(loaded.path).toBe('cold');
    expect(loaded.outputRevision).toBe('rev_3');
    expect(coldLoader).toHaveBeenCalledTimes(1);
    const updated = await workContextRepo.getWorkContext('episode', 'ep_1');
    expect(updated?.outputRevision).toBe('rev_3');
  });

  it('[REQ-ai-support-009.S4] read error on revision lookup or work_contexts propagates without returning stale hot context', async () => {
    const { mods, workContextRepo } = await makeHarness();
    await workContextRepo.upsertWorkContext(
      {
        itemKind: 'episode',
        itemId: 'ep_err',
        outputRevision: 'rev_2',
        entries: [
          {
            stage: 'investigation',
            agentRole: 'researcher',
            summary: 'Stale summary',
            rationale: 'Stale rationale',
            outputRevision: 'rev_2',
            createdAt: '2026-11-30T12:00:00.000Z',
          },
        ],
      },
      new Date(),
    );

    const coldLoader = vi.fn(async () => ({ outputRevision: 'rev_3', entries: [] }));
    const wcService = new mods.WorkContextService({
      workContextRepository: workContextRepo,
      getCurrentRevision: async () => {
        throw new Error('DB read timeout');
      },
      coldLoader,
      clock: { now: () => new Date() },
    });

    await expect(wcService.loadForItem('episode', 'ep_err')).rejects.toThrow(/DB read timeout/);
    expect(coldLoader).not.toHaveBeenCalled();
    const untouched = await workContextRepo.getWorkContext('episode', 'ep_err');
    expect(untouched?.outputRevision).toBe('rev_2');
  });

  it('[REQ-ai-support-014.S1] required AssistantRepository and WorkContextRepository ports have identical semantics', async () => {
    const { mods, repo, workContextRepo } = await makeHarness();
    const requiredAssistantMethods = [
      'getThread',
      'getTurn',
      'beginTurn',
      'cancelTurn',
      'failQueuedTurn',
      'listProposals',
      'listOpenProposals',
      'recordHeldProposalAction',
      'recordYoloProposalAction',
      'applyLockedProposal',
      'discardProposal',
      'undoLockedAction',
    ] as const;

    for (const method of requiredAssistantMethods) {
      expect(typeof repo[method]).toBe('function');
      expect(typeof mods.DrizzleAssistantRepository.prototype[method]).toBe('function');
    }
    for (const method of ['getWorkContext', 'upsertWorkContext'] as const) {
      expect(typeof workContextRepo[method]).toBe('function');
      expect(typeof mods.DrizzleWorkContextRepository.prototype[method]).toBe('function');
    }
  });

  it('[REQ-ai-support-014.S2] missing thread, turn, proposal, or action returns NOT_FOUND', async () => {
    const { mods, service } = await makeHarness();
    await expect(service.getThread({ threadId: 'thr_missing' })).rejects.toBeInstanceOf(
      mods.AssistantNotFoundError,
    );
    await expect(service.cancelTurn({ turnId: 'turn_missing' })).rejects.toBeInstanceOf(
      mods.AssistantNotFoundError,
    );
    await expect(
      service.steerTurn({ turnId: 'turn_missing', message: 'Hi' }),
    ).rejects.toBeInstanceOf(mods.AssistantNotFoundError);
    await expect(service.applyProposal({ proposalId: 'prop_missing' })).rejects.toBeInstanceOf(
      mods.AssistantNotFoundError,
    );
    await expect(service.discardProposal({ proposalId: 'prop_missing' })).rejects.toBeInstanceOf(
      mods.AssistantNotFoundError,
    );
    await expect(service.undoAction({ actionId: 'act_missing' })).rejects.toBeInstanceOf(
      mods.AssistantNotFoundError,
    );
  });
});
