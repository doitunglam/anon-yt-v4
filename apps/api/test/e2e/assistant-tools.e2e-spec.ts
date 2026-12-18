import type { AssistantTurnStatus, ChannelDetail } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  actionStatuses,
  claimTurnRunning,
  listAssistantProposals,
  listCatalogueActions,
  proposalStatus,
  sendMessage,
  storedEvents,
  understoodOf,
} from '../support/assistant-api.js';
import { createChannel, getChannel, http } from '../support/channel-api.js';

/**
 * `assistant.runTool` — the worker's only way to execute a catalogue tool
 * (`POST /assistant/tools/{actionId}`, design.md → `apps/worker` → `OrpcAssistantToolPort`).
 *
 * The worker runs a turn's model loop but never writes a domain row itself: it calls this procedure,
 * which executes the catalogue entry through the `ActionCatalogueService` instance `AssistantService`
 * holds. Propose therefore holds its action in the turn's `open` proposal, and YOLO commits it through
 * the target domain's application service — the same path the owner's own click takes
 * (REQ-ai-support-004 M2, M3, N1, REQ-ai-support-005.S1, REQ-ai-support-007.S1).
 *
 * No worker runs in this layer: a test claims the turn the way `AssistantTurnStore.markTurnRunning`
 * does (`claimTurnRunning`), so the procedure's own guards on the turn are what get proved.
 */
describe('assistant.runTool — the worker executes catalogue tools through the API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  async function seedChannel(name: string, description: string): Promise<ChannelDetail> {
    return createChannel(e2e, { name, niche: 'finance', description });
  }

  function runToolRequest(input: {
    threadId: string;
    turnId: string;
    mode: 'propose' | 'yolo';
    proposalId: string | null;
    understoodRequest: ReturnType<typeof understoodOf>;
    actionId: string;
    toolInput: Record<string, unknown>;
  }) {
    return http(e2e).post(`/assistant/tools/${input.actionId}`).send({
      threadId: input.threadId,
      turnId: input.turnId,
      mode: input.mode,
      proposalId: input.proposalId,
      understoodRequest: input.understoodRequest,
      actionId: input.actionId,
      input: input.toolInput,
    });
  }

  it('[REQ-ai-support-004.S2] [REQ-ai-support-005.S1] a Propose tool call holds one action in the open proposal with a diff and zero domain writes', async () => {
    const channel = await seedChannel('RunTool Propose', 'Old desc');
    const item = { kind: 'channel' as const, id: channel.id, title: channel.name };
    const message = 'Update RunTool Propose description to new value';
    const threadId = 'thr_runtool_propose';

    const sent = await sendMessage(e2e, threadId, { message, mode: 'propose', selection: item });
    await claimTurnRunning(e2e, { id: sent.turnId, runId: sent.runId });

    const response = await runToolRequest({
      threadId,
      turnId: sent.turnId,
      mode: 'propose',
      proposalId: sent.proposalId,
      understoodRequest: understoodOf(message, 'propose', 'channel.update', item),
      actionId: 'channel.update',
      toolInput: { channelId: channel.id, description: 'New desc' },
    }).expect(200);

    const body = response.body as {
      ok: true;
      actionId: string;
      turnId: string;
      turnStatus: AssistantTurnStatus;
      result: unknown;
    };
    expect(body.ok).toBe(true);
    expect(body.actionId).toBe('channel.update');
    expect(body.turnId).toBe(sent.turnId);
    expect(body.turnStatus).toBe('running');

    // The held row is the catalogue's own: one `held` action carrying a real before → after diff.
    const proposals = await listAssistantProposals(e2e, threadId);
    const proposal = proposals.proposals.find((entry) => entry.id === sent.proposalId);
    expect(proposal?.status).toBe('open');
    expect(proposal?.actions.map((action) => action.actionId)).toEqual(['channel.update']);
    expect(proposal?.actions[0]?.label).toBe('Update channel');
    expect(proposal?.actions[0]?.status).toBe('held');
    expect(proposal?.actions[0]?.diff).toEqual([
      { field: 'description', before: 'Old desc', after: 'New desc' },
    ]);
    expect(proposal?.actions[0]?.baseSnapshot).toEqual(
      expect.objectContaining({ description: 'Old desc' }),
    );

    // Zero domain writes while the action is held, and nothing applied (M1, N1).
    expect((await getChannel(e2e, channel.id)).description).toBe('Old desc');
    expect(await actionStatuses(e2e, sent.proposalId as string)).toEqual(['held']);
    expect(await proposalStatus(e2e, sent.proposalId as string)).toBe('open');
  });

  it('[REQ-ai-support-004.S2] [REQ-ai-support-007.S1] a YOLO tool call commits through the domain service and records an applied card', async () => {
    const channel = await seedChannel('RunTool Yolo', 'Before YOLO');
    const item = { kind: 'channel' as const, id: channel.id, title: channel.name };
    const message = 'Change channel description to After YOLO';
    const threadId = 'thr_runtool_yolo';

    const sent = await sendMessage(e2e, threadId, { message, mode: 'yolo', selection: item });
    await claimTurnRunning(e2e, { id: sent.turnId, runId: sent.runId });

    await runToolRequest({
      threadId,
      turnId: sent.turnId,
      mode: 'yolo',
      proposalId: null,
      understoodRequest: understoodOf(message, 'yolo', 'channel.update', item),
      actionId: 'channel.update',
      toolInput: { channelId: channel.id, description: 'After YOLO' },
    }).expect(200);

    // The change committed through `ChannelsService.update`, and the card kept both snapshots.
    expect((await getChannel(e2e, channel.id)).description).toBe('After YOLO');

    const proposals = await listAssistantProposals(e2e, threadId);
    const proposal = proposals.proposals[0];
    expect(proposal?.mode).toBe('yolo');
    expect(proposal?.status).toBe('applied');
    expect(proposal?.actions[0]?.status).toBe('applied');
    expect(proposal?.actions[0]?.beforeSnapshot).toEqual(
      expect.objectContaining({ description: 'Before YOLO' }),
    );
    expect(proposal?.actions[0]?.afterSnapshot).toEqual(
      expect.objectContaining({ description: 'After YOLO' }),
    );
  });

  it('[REQ-ai-support-004.S2] an unknown catalogue id is NOT_FOUND and writes nothing', async () => {
    const channel = await seedChannel('RunTool Guards', 'Guarded desc');
    const item = { kind: 'channel' as const, id: channel.id, title: channel.name };
    const message = 'Update RunTool Guards description';
    const threadId = 'thr_runtool_guards';

    const sent = await sendMessage(e2e, threadId, { message, mode: 'yolo', selection: item });
    await claimTurnRunning(e2e, { id: sent.turnId, runId: sent.runId });

    const unknown = await runToolRequest({
      threadId,
      turnId: sent.turnId,
      mode: 'yolo',
      proposalId: null,
      understoodRequest: understoodOf(message, 'yolo', 'channel.dropTable', item),
      actionId: 'channel.dropTable',
      toolInput: { channelId: channel.id },
    });
    expect(unknown.status).toBe(404);

    // Nothing changed, and no card was recorded for the refused call.
    expect((await getChannel(e2e, channel.id)).description).toBe('Guarded desc');
    const proposals = await listAssistantProposals(e2e, threadId);
    expect(proposals.proposals.flatMap((proposal) => proposal.actions)).toHaveLength(0);

    // The catalogue the procedure validates against is the same one the UI lists.
    const catalogue = await listCatalogueActions(e2e);
    expect(catalogue.find((action) => action.id === 'channel.update')?.label).toBe(
      'Update channel',
    );
  });

  it('[REQ-ai-support-011.S1] a cancelled turn refuses the tool call, keeps the owner state and appends no event', async () => {
    const channel = await seedChannel('RunTool Cancel', 'Owner desc');
    const item = { kind: 'channel' as const, id: channel.id, title: channel.name };
    const message = 'Update RunTool Cancel description to assistant value';
    const threadId = 'thr_runtool_cancel';

    const sent = await sendMessage(e2e, threadId, { message, mode: 'yolo', selection: item });
    // The owner cancels the queued turn before the worker claims it (REQ-ai-support-011 M2).
    await http(e2e)
      .post(`/assistant/turns/${sent.turnId}/cancel`)
      .send({ turnId: sent.turnId })
      .expect(200);
    const cancelledEvents = await storedEvents(e2e, sent.runId);

    const refused = await runToolRequest({
      threadId,
      turnId: sent.turnId,
      mode: 'yolo',
      proposalId: null,
      understoodRequest: understoodOf(message, 'yolo', 'channel.update', item),
      actionId: 'channel.update',
      toolInput: { channelId: channel.id, description: 'Should never land' },
    });
    expect(refused.status).toBe(409);

    // The cancelled turn wrote nothing: no domain row, no applied card, no event after the cancel.
    expect((await getChannel(e2e, channel.id)).description).toBe('Owner desc');
    const proposals = await listAssistantProposals(e2e, threadId);
    expect(proposals.proposals.flatMap((proposal) => proposal.actions)).toHaveLength(0);
    expect(await storedEvents(e2e, sent.runId)).toEqual(cancelledEvents);
    expect(cancelledEvents.at(-1)?.type).toBe('cancelled');
  });

  it('[REQ-ai-support-004.S2] a turn claimed by another thread, or a missing turn, is refused before any write', async () => {
    const channel = await seedChannel('RunTool Foreign', 'Foreign desc');
    const item = { kind: 'channel' as const, id: channel.id, title: channel.name };
    const message = 'Update RunTool Foreign description';
    const threadId = 'thr_runtool_foreign';

    const sent = await sendMessage(e2e, threadId, { message, mode: 'yolo', selection: item });
    await claimTurnRunning(e2e, { id: sent.turnId, runId: sent.runId });

    // The turn is real and running, but the call claims another thread. Turn lookup is scoped to the
    // thread, so this is a NOT_FOUND rather than a write: a job cannot reach a turn it does not own.
    const foreign = await runToolRequest({
      threadId: 'thr_runtool_other',
      turnId: sent.turnId,
      mode: 'yolo',
      proposalId: null,
      understoodRequest: understoodOf(message, 'yolo', 'channel.update', item),
      actionId: 'channel.update',
      toolInput: { channelId: channel.id, description: 'Wrong thread' },
    });
    expect(foreign.status).toBe(404);

    // A turn id that never existed is NOT_FOUND rather than an unguarded write.
    const missing = await runToolRequest({
      threadId,
      turnId: 'turn_never_existed',
      mode: 'yolo',
      proposalId: null,
      understoodRequest: understoodOf(message, 'yolo', 'channel.update', item),
      actionId: 'channel.update',
      toolInput: { channelId: channel.id, description: 'No such turn' },
    });
    expect(missing.status).toBe(404);

    expect((await getChannel(e2e, channel.id)).description).toBe('Foreign desc');
    const proposals = await listAssistantProposals(e2e, threadId);
    expect(proposals.proposals.flatMap((proposal) => proposal.actions)).toHaveLength(0);
  });
});
