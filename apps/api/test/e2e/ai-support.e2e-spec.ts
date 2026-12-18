import type { ChannelDetail, ProposalAction, UnderstoodRequest } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ActionCatalogueService } from '../../src/application/action-catalogue.service.js';
import { ACTION_IDS } from '../../src/application/action-catalogue.service.js';
import type { WorkContextService } from '../../src/application/work-context.service.js';
import type { WorkContextRepository } from '../../src/domain/assistant.js';
import {
  ACTION_CATALOGUE,
  WORK_CONTEXT_REPOSITORY,
  WORK_CONTEXT_SERVICE,
} from '../../src/interface/tokens.js';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  actionStatuses,
  applyProposal,
  cancelTurn,
  claimTurnRunning,
  completeTurn,
  countRunsAndTerminalEvents,
  countTurns,
  discardProposal,
  getAssistantThread,
  listAssistantJobs,
  listAssistantProposals,
  listCatalogueActions,
  listOpenProposals,
  proposalStatus,
  publishRunEvent,
  runStatus,
  runTool,
  sendMessage,
  steeringMessages,
  storeRunEvent,
  storedEvents,
  turnContext,
  understoodOf,
  undoAction,
} from '../support/assistant-api.js';
import { assistantEvent, openRunStream } from '../support/assistant-stream.js';
import {
  advanceClock,
  createChannel,
  getChannel,
  http,
  type OrpcErrorBody,
} from '../support/channel-api.js';

/**
 * AI Support API e2e (`specs/changes/ai-support/test-plan.md` §1).
 *
 * Every procedure under `contract.assistant` is driven over Supertest against the real
 * `AppModule` and a throwaway Postgres database, with each named error code
 * (`BAD_REQUEST` / `NOT_FOUND` / `CONFLICT`) and each scenario whose `Layers:` line declares
 * `api-e2e`. The assistant's own tool calls run through the app's `ActionCatalogueService` (the
 * same instance `AssistantService` holds), so Propose holds and YOLO executes travel the identical
 * application-service path the UI uses. No worker runs here, so a turn's terminal writes are
 * seeded with the rows `AssistantTurnStore` commits.
 */

/** A fresh channel whose stored state each test starts from. */
async function seedChannel(
  e2e: ApiE2eApp,
  name: string,
  description: string,
): Promise<ChannelDetail> {
  return createChannel(e2e, { name, niche: 'finance', description });
}

/** The oRPC error envelope of a refused call. */
async function refusal(
  request: Promise<{ status: number; body: unknown }>,
): Promise<{ status: number; body: OrpcErrorBody }> {
  const response = await request;
  return { status: response.status, body: response.body as OrpcErrorBody };
}

/** A `series.startPlan` workflow target: a channel plus one series of it. */
async function seedSeries(
  e2e: ApiE2eApp,
  channelId: string,
  title: string,
): Promise<{ id: string }> {
  const response = await http(e2e)
    .post(`/channels/${channelId}/series`)
    .send({ title, topic: 'Central bank liquidity', episodeCount: 2 })
    .expect(200);
  return response.body as { id: string };
}

/** The stored status of one proposal action by its `order`. */
function actionAt(actions: ProposalAction[], order: number): ProposalAction {
  const action = actions.find((candidate) => candidate.order === order);
  if (!action) throw new Error(`The proposal has no action at order ${order}`);
  return action;
}

describe('AI Support HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  // --- Catalogue (REQ-ai-support-004) --------------------------------------

  it('[REQ-ai-support-004.S1] GET /assistant/catalogue lists all 27 owner actions with their domain, kind and target', async () => {
    const actions = await listCatalogueActions(e2e);

    // The single registry covers Channel (7), Series (7), Playbook (7) and Video (6).
    expect(actions.map((action) => action.id)).toEqual([...ACTION_IDS]);
    expect(actions).toHaveLength(27);
    const byDomain = (domain: string) => actions.filter((action) => action.domain === domain);
    expect([
      byDomain('channel').length,
      byDomain('series').length,
      byDomain('playbook').length,
      byDomain('video').length,
    ]).toEqual([7, 7, 7, 6]);
    for (const action of actions) {
      expect(action.label.length).toBeGreaterThan(0);
      expect(action.targetOf.length).toBeGreaterThan(0);
      expect(['quick-write', 'workflow']).toContain(action.kind);
    }
    expect(actions.find((action) => action.id === 'channel.update')).toMatchObject({
      label: 'Update channel',
      domain: 'channel',
      kind: 'quick-write',
      targetOf: 'channel',
    });
    expect(actions.find((action) => action.id === 'episode.produce')).toMatchObject({
      domain: 'video',
      kind: 'workflow',
    });

    // The assistant's generated tools are 1-to-1 with the catalogue (same ids, same labels).
    const catalogue = e2e.app.get<ActionCatalogueService>(ACTION_CATALOGUE);
    const tools = catalogue.buildAssistantTools({
      threadId: 'thr_catalogue',
      turnId: 'turn_catalogue',
      mode: 'propose',
      proposalId: 'prop_catalogue',
      understoodRequest: understoodOf('Anything', 'propose', 'assistant.reply'),
    });
    expect(tools.map((tool) => tool.id)).toEqual([...ACTION_IDS]);
    expect(tools.find((tool) => tool.id === 'series.startPlan')?.label).toBe(
      actions.find((action) => action.id === 'series.startPlan')?.label,
    );
  });

  // --- Missing ids (REQ-ai-support-014) -----------------------------------

  it('[REQ-ai-support-014.S2] a missing thread, turn, proposal or action answers NOT_FOUND', async () => {
    const calls: Array<{
      name: string;
      request: Promise<{ status: number; body: unknown }>;
      message: string;
    }> = [
      {
        name: 'getThread',
        request: http(e2e).get('/assistant/threads/thr_missing_014'),
        message: 'Thread thr_missing_014 not found',
      },
      {
        name: 'cancelTurn',
        request: http(e2e).post('/assistant/turns/turn_missing_014/cancel').send({}),
        message: 'Turn turn_missing_014 not found',
      },
      {
        name: 'steerTurn',
        request: http(e2e)
          .post('/assistant/turns/turn_missing_014/steer')
          .send({ message: 'Be concise' }),
        message: 'Turn turn_missing_014 not found',
      },
      {
        name: 'applyProposal',
        request: http(e2e).post('/assistant/proposals/prop_missing_014/apply').send({}),
        message: 'Proposal prop_missing_014 not found',
      },
      {
        name: 'discardProposal',
        request: http(e2e).post('/assistant/proposals/prop_missing_014/discard').send({}),
        message: 'Proposal prop_missing_014 not found',
      },
      {
        name: 'undoAction',
        request: http(e2e).post('/assistant/actions/act_missing_014/undo').send({}),
        message: 'Action act_missing_014 not found',
      },
    ];

    for (const call of calls) {
      const { status, body } = await refusal(call.request);
      expect({ name: call.name, status, code: body.code, message: body.message }).toEqual({
        name: call.name,
        status: 404,
        code: 'NOT_FOUND',
        message: call.message,
      });
    }
  });

  // --- Sending a message (REQ-ai-support-002 M1, M4) -----------------------

  it('[REQ-ai-support-002.S1] POST messages persists a queued turn, the seq-1 queued event and an assistant:turn job', async () => {
    const channel = await seedChannel(e2e, 'Macro Watch', 'Old desc');
    const selection = { kind: 'channel' as const, id: channel.id, title: 'Macro Watch' };

    const sent = await sendMessage(e2e, 'thr_002s1', {
      message: 'Update Macro Watch description',
      mode: 'propose',
      selection,
    });

    // The route answers the durable turn before any worker exists for it.
    expect(sent.turn.status).toBe('queued');
    expect(sent.turn).toMatchObject({
      threadId: 'thr_002s1',
      runId: sent.runId,
      mode: 'propose',
      userMessage: 'Update Macro Watch description',
      proposalId: sent.proposalId,
      understoodRequest: null,
      replyText: null,
    });
    expect(sent.proposalId).toMatch(/^prop_/);
    // The run row and its seq-1 `queued` event are committed with the turn.
    expect(await runStatus(e2e, sent.runId)).toBe('queued');
    expect(await storedEvents(e2e, sent.runId)).toEqual([{ seq: 1, type: 'queued' }]);
    // One `assistant:turn` job carries the turn, thread, mode and message for the worker.
    const jobs = await listAssistantJobs(sent.turnId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      jobId: `${sent.runId}-assistant-turn`,
      name: 'assistant:turn',
      data: {
        runId: sent.runId,
        turnId: sent.turnId,
        threadId: 'thr_002s1',
        mode: 'propose',
        message: 'Update Macro Watch description',
      },
    });

    // `getThread` restores the owner message, the active turn, and the open proposal.
    const thread = await getAssistantThread(e2e, 'thr_002s1');
    expect(thread.selection).toEqual(selection);
    expect(thread.activeTurn?.id).toBe(sent.turnId);
    expect(thread.turns.map((turn) => [turn.status, turn.userMessage])).toEqual([
      ['queued', 'Update Macro Watch description'],
    ]);
    expect(thread.messages.map((message) => [message.role, message.content])).toEqual([
      ['owner', 'Update Macro Watch description'],
    ]);
    expect(thread.proposals.map((proposal) => [proposal.id, proposal.status])).toEqual([
      [sent.proposalId, 'open'],
    ]);
  });

  it('[REQ-ai-support-002.S1] assistant.stream emits the ordered running, tool.call, tool.result, message.delta and completed events of one run', async () => {
    const sent = await sendMessage(e2e, 'thr_002s1_stream', {
      message: 'Update the streamed description',
      mode: 'propose',
    });

    // The worker's own progress for this run: a claim, one tool round trip, a streamed delta and
    // the terminal event, each carrying `{ runId, seq, traceId }`.
    const stream = await openRunStream(e2e, sent.runId);
    expect(stream.status).toBe(200);
    expect(stream.contentType).toContain('text/event-stream');

    const progress = [
      assistantEvent(sent.runId, 2, 'running'),
      assistantEvent(sent.runId, 3, 'tool.call', {
        callId: 'call_1',
        toolName: 'channel.update',
        argsSummary: 'description',
      }),
      assistantEvent(sent.runId, 4, 'tool.result', {
        callId: 'call_1',
        toolName: 'channel.update',
        ok: true,
      }),
      assistantEvent(sent.runId, 5, 'message.delta', { delta: 'Proposed ' }),
    ];
    for (const event of progress) await publishRunEvent(event);

    const replayed = await stream.nextOfType('queued');
    expect(replayed).toMatchObject({ runId: sent.runId, seq: 1, traceId: expect.any(String) });
    for (const [index, expected] of [
      [2, 'running'],
      [3, 'tool.call'],
      [4, 'tool.result'],
      [5, 'message.delta'],
    ] as const) {
      expect(await stream.next()).toMatchObject({
        runId: sent.runId,
        seq: index,
        type: expected,
      });
    }
    await publishRunEvent(assistantEvent(sent.runId, 6, 'completed'));
    expect(await stream.next()).toMatchObject({ runId: sent.runId, seq: 6, type: 'completed' });
    const delivered = await stream.readToEnd();
    expect(delivered.map((event) => [event.seq, event.type])).toEqual([[6, 'completed']]);
    expect(stream.ended).toBe(true);
    // One oRPC WebSocket/eventIterator stack: the reply never rides a second transport.
    expect(stream.errors).toEqual([]);
  });

  it('[REQ-ai-support-002.S2] reconnecting assistant.stream with afterSeq replays only the missed events, never a duplicate or another run', async () => {
    const sent = await sendMessage(e2e, 'thr_002s2', {
      message: 'Update the replay description',
      mode: 'propose',
    });
    const other = await sendMessage(e2e, 'other_run_002s2', {
      message: 'An unrelated thread',
      mode: 'propose',
    });
    // The client had applied seq 1..3 before its socket dropped; the worker then wrote 4 and 5.
    const stored = [
      assistantEvent(sent.runId, 2, 'running'),
      assistantEvent(sent.runId, 3, 'message.delta', { delta: 'First part. ' }),
      assistantEvent(sent.runId, 4, 'message.delta', { delta: 'Second part. ' }),
      assistantEvent(sent.runId, 5, 'completed'),
    ];
    for (const event of stored) await storeRunEvent(e2e, event);

    const resumed = await openRunStream(e2e, sent.runId, { afterSeq: 3 });
    expect(resumed.status).toBe(200);

    // Only seq 4..5 arrive, in order, and never another run's events.
    const delivered = await resumed.readToEnd();
    expect(delivered.map((event) => [event.runId, event.seq, event.type])).toEqual([
      [sent.runId, 4, 'message.delta'],
      [sent.runId, 5, 'completed'],
    ]);
    expect(delivered.some((event) => event.runId === other.runId)).toBe(false);
    expect(resumed.ended).toBe(true);
  });

  it('[REQ-ai-support-014.S2] assistant.stream of an unknown runId answers a NOT_FOUND error frame', async () => {
    const stream = await openRunStream(e2e, 'run_missing_014');

    expect(stream.status).toBe(200);
    const error = await stream.nextError();
    expect(error).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(stream.received).toEqual([]);
  });

  it('[REQ-ai-support-002.S1] an empty message or an unknown mode is refused with BAD_REQUEST and starts no turn', async () => {
    const empty = await refusal(
      http(e2e)
        .post('/assistant/threads/thr_002s1_bad/messages')
        .send({ message: '   ', mode: 'propose' }),
    );
    expect(empty.status).toBe(400);
    expect(empty.body.code).toBe('BAD_REQUEST');
    expect(empty.body.data?.issues?.[0]?.path).toEqual(['message']);

    const badMode = await refusal(
      http(e2e)
        .post('/assistant/threads/thr_002s1_bad/messages')
        .send({ message: 'Update the channel', mode: 'sideways' }),
    );
    expect(badMode.status).toBe(400);
    expect(badMode.body.code).toBe('BAD_REQUEST');
    expect(badMode.body.data?.issues?.[0]?.path).toEqual(['mode']);

    // A refused payload never reaches `beginTurn`: no thread, turn, run or job exists for it.
    const threads = await e2e.database.pool.query(
      `SELECT count(*)::int AS n FROM assistant_threads WHERE id = 'thr_002s1_bad'`,
    );
    expect((threads.rows[0] as { n: number }).n).toBe(0);
    expect(await countTurns(e2e, 'thr_002s1_bad')).toBe(0);
  });

  it('[REQ-ai-support-002.S4] a second message while the thread has an active turn returns CONFLICT and creates no second turn or run', async () => {
    const first = await sendMessage(e2e, 'thr_002s4', {
      message: 'Update the channel description',
      mode: 'propose',
    });

    const second = await refusal(
      http(e2e)
        .post('/assistant/threads/thr_002s4/messages')
        .send({ message: 'Update it again', mode: 'propose' }),
    );

    expect(second.status).toBe(409);
    expect(second.body.code).toBe('CONFLICT');
    expect(second.body.message).toBe(`Thread thr_002s4 already has active turn ${first.turnId}`);
    expect(await countTurns(e2e, 'thr_002s4')).toBe(1);
    const { runs, terminalEvents } = await countRunsAndTerminalEvents(e2e, 'thr_002s4');
    expect({ runs, terminalEvents }).toEqual({ runs: 1, terminalEvents: 0 });
    // The refused call enqueued no second `assistant:turn` job.
    expect(await listAssistantJobs(first.turnId)).toHaveLength(1);
  });

  // --- What it understood (REQ-ai-support-003 M1) --------------------------

  it('[REQ-ai-support-003.S1] a completed turn carries the same non-empty understoodRequest on the turn and the assistant message', async () => {
    const channel = await seedChannel(e2e, 'Liquidity Watch', 'Old desc');
    const message = 'Update liquidity watch description to focus on central bank liquidity';
    const targetItem = { kind: 'channel' as const, id: channel.id, title: 'Liquidity Watch' };
    const sent = await sendMessage(e2e, 'thr_003s1', {
      message,
      mode: 'propose',
      selection: targetItem,
    });
    const understood: UnderstoodRequest = understoodOf(
      message,
      'propose',
      'channel.update',
      targetItem,
    );

    await completeTurn(e2e, {
      threadId: 'thr_003s1',
      turn: sent.turn,
      replyText: `Understood: ${message}`,
      understoodRequest: understood,
    });

    const thread = await getAssistantThread(e2e, 'thr_003s1');
    const turn = thread.turns.find((candidate) => candidate.id === sent.turnId);
    const assistantMessage = thread.messages.find((candidate) => candidate.role === 'assistant');
    const proposal = thread.proposals.find((candidate) => candidate.id === sent.proposalId);

    expect(turn?.status).toBe('completed');
    expect(assistantMessage?.content).toBe(`Understood: ${message}`);
    // The completed turn and its assistant message carry the same structured, non-empty request.
    expect(turn?.understoodRequest).toEqual(understood);
    expect(assistantMessage?.understoodRequest).toEqual(understood);
    expect(understood.summary).toBe(message);
    expect(understood.intent).toBe('channel.update');
    expect(understood.mode).toBe('propose');

    // M1 also requires the same request on the proposal that turn created. `beginTurn` writes a
    // placeholder (`intent: "pending"`) and no later write replaces it, so this will fail until
    // the turn's understood request reaches its proposal (reported as a suspected defect).
    expect(proposal?.turnId).toBe(sent.turnId);
    expect(proposal?.understoodRequest).toEqual(understood);
    expect(thread.activeTurn).toBeNull();

    const stored = await e2e.database.pool.query(
      `SELECT t.understood_request AS turn_request, p.understood_request AS proposal_request
         FROM assistant_turns t
         JOIN assistant_proposals p ON p.turn_id = t.id
        WHERE t.id = $1`,
      [sent.turnId],
    );
    const row = stored.rows[0] as { turn_request: unknown; proposal_request: unknown };
    expect(row.turn_request).toEqual(understood);
    expect(row.proposal_request).toEqual(understood);
  });

  // --- Steering and cancelling (REQ-ai-support-002 M3, N3) -----------------

  it('[REQ-ai-support-002.S3] steer queues the message on the run and cancel closes the turn and its run atomically, unblocking the thread', async () => {
    const sent = await sendMessage(e2e, 'thr_002s3', {
      message: 'Draft the channel description',
      mode: 'propose',
    });
    await claimTurnRunning(e2e, sent.turn);

    const steered = await http(e2e)
      .post(`/assistant/turns/${sent.turnId}/steer`)
      .send({ message: 'Keep it concise' })
      .expect(200);
    expect(steered.body).toEqual({ ok: true, queued: true });
    // The message sits on `runSteeringKey(runId)`, read by the next graph step.
    expect(await steeringMessages(sent.runId)).toEqual(['Keep it concise']);

    const cancelled = await cancelTurn(e2e, sent.turnId);
    expect(cancelled.ok).toBe(true);
    expect(cancelled.turn.status).toBe('cancelled');
    // The turn and its run close together, with one terminal event last.
    expect(await runStatus(e2e, sent.runId)).toBe('cancelled');
    expect(await storedEvents(e2e, sent.runId)).toEqual([
      { seq: 1, type: 'queued' },
      { seq: 2, type: 'running' },
      { seq: 3, type: 'cancelled' },
    ]);

    // Cancelling or steering the cancelled turn is a CONFLICT, and the thread accepts a new turn.
    const cancelAgain = await refusal(
      http(e2e).post(`/assistant/turns/${sent.turnId}/cancel`).send({}),
    );
    expect(cancelAgain.status).toBe(409);
    expect(cancelAgain.body.message).toBe(`Turn ${sent.turnId} is already cancelled`);
    const steerAgain = await refusal(
      http(e2e).post(`/assistant/turns/${sent.turnId}/steer`).send({ message: 'Too late' }),
    );
    expect(steerAgain.status).toBe(409);
    expect(steerAgain.body.code).toBe('CONFLICT');

    const next = await sendMessage(e2e, 'thr_002s3', {
      message: 'Try again, briefly',
      mode: 'propose',
    });
    expect(next.turn.status).toBe('queued');
    expect(await countTurns(e2e, 'thr_002s3')).toBe(2);
  });

  it('[REQ-ai-support-002.S3] an empty steering message is BAD_REQUEST and never reaches the run', async () => {
    const sent = await sendMessage(e2e, 'thr_002s3_empty', {
      message: 'Draft something',
      mode: 'propose',
    });
    await claimTurnRunning(e2e, sent.turn);

    const refused = await refusal(
      http(e2e).post(`/assistant/turns/${sent.turnId}/steer`).send({ message: '   ' }),
    );

    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('BAD_REQUEST');
    expect(refused.body.data?.issues?.[0]?.path).toEqual(['message']);
    expect(await steeringMessages(sent.runId)).toEqual([]);
    expect(await runStatus(e2e, sent.runId)).toBe('running');
  });

  it('[REQ-ai-support-002.S3] a cancel and a steer fired together settle once: one cancel wins and no second terminal event is written', async () => {
    const sent = await sendMessage(e2e, 'thr_002s3_race', {
      message: 'Draft the description',
      mode: 'propose',
    });
    await claimTurnRunning(e2e, sent.turn);

    // The two owner actions race on the same running turn (plan §1.4/§1.5 concurrency).
    const [cancel, steer] = await Promise.all([
      http(e2e).post(`/assistant/turns/${sent.turnId}/cancel`).send({}),
      http(e2e).post(`/assistant/turns/${sent.turnId}/steer`).send({ message: 'Shorter, please' }),
    ]);

    expect(cancel.status).toBe(200);
    // The steer either beat the cancel (queued) or found the turn terminal (CONFLICT) — never a 5xx.
    expect([200, 409]).toContain(steer.status);
    const terminal = await e2e.database.pool.query(
      `SELECT type FROM run_events WHERE run_id = $1 AND type IN ('completed','failed','cancelled')`,
      [sent.runId],
    );
    expect(terminal.rows).toEqual([{ type: 'cancelled' }]);
    expect(await runStatus(e2e, sent.runId)).toBe('cancelled');
    if (steer.status === 200) {
      expect(await steeringMessages(sent.runId)).toEqual(['Shorter, please']);
    }
    expect((await getAssistantThread(e2e, 'thr_002s3_race')).turns[0]?.status).toBe('cancelled');
  });

  // --- Propose holds (REQ-ai-support-005) ---------------------------------

  it('[REQ-ai-support-005.S1] a propose turn holds every action in one open proposal with zero domain writes', async () => {
    const first = await seedChannel(e2e, 'Integrity Watch', 'Old one');
    const second = await seedChannel(e2e, 'Rates Watch', 'Old two');
    const message = 'Tighten both channel descriptions';
    const sent = await sendMessage(e2e, 'thr_005s1', {
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: first.id, title: 'Integrity Watch' },
    });
    const ctx = turnContext({
      threadId: 'thr_005s1',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'channel.update'),
    });

    const heldOne = (await runTool(e2e, ctx, 'channel.update', {
      channelId: first.id,
      description: 'Tight one',
    })) as ProposalAction;
    const heldTwo = (await runTool(e2e, ctx, 'channel.update', {
      channelId: second.id,
      description: 'Tight two',
    })) as ProposalAction;

    // Both actions are `held` in one proposal, in call order, with the diff the card renders.
    expect([heldOne.order, heldOne.status, heldOne.kind]).toEqual([1, 'held', 'quick-write']);
    expect([heldTwo.order, heldTwo.status]).toEqual([2, 'held']);
    expect(heldOne.diff).toEqual([{ field: 'description', before: 'Old one', after: 'Tight one' }]);
    expect(heldOne.baseSnapshot).toMatchObject({ description: 'Old one' });
    expect(heldTwo.item).toEqual({ kind: 'channel', id: second.id, title: 'Rates Watch' });

    const { proposals } = await listAssistantProposals(e2e, 'thr_005s1');
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ id: sent.proposalId, status: 'open', mode: 'propose' });
    expect(proposals[0]?.actions.map((action) => [action.order, action.status])).toEqual([
      [1, 'held'],
      [2, 'held'],
    ]);
    expect(proposals[0]?.understoodRequest.summary).toBe(message);

    // Zero domain writes until the owner approves.
    expect((await getChannel(e2e, first.id)).description).toBe('Old one');
    expect((await getChannel(e2e, second.id)).description).toBe('Old two');
  });

  it('[REQ-ai-support-001.S3] open proposals list the pending action labels and threadId for each filtered item', async () => {
    const channel = await seedChannel(e2e, 'Badge Watch', 'Old desc');
    const other = await seedChannel(e2e, 'Bystander', 'Other desc');
    const message = 'Update the badge channel';
    const sent = await sendMessage(e2e, 'thr_001s3', {
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: channel.id, title: 'Badge Watch' },
    });
    const ctx = turnContext({
      threadId: 'thr_001s3',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'channel.update'),
    });
    await runTool(e2e, ctx, 'channel.update', { channelId: channel.id, description: 'New desc' });
    await runTool(e2e, ctx, 'channel.setStepReview', {
      channelId: channel.id,
      step: 'topic',
      mode: 'owner',
    });

    const byChannel = await listOpenProposals(e2e, { channelId: channel.id });
    expect(byChannel.proposals).toHaveLength(1);
    expect(byChannel.proposals[0]).toMatchObject({
      proposalId: sent.proposalId,
      threadId: 'thr_001s3',
      item: { kind: 'channel', id: channel.id, title: 'Badge Watch' },
      labels: ['Update channel', 'Set step review'],
      actionCount: 2,
    });
    expect(byChannel.proposals[0]?.understoodRequest.summary).toBe(message);

    // The same proposal is found by kind + id, and no other item answers with it.
    expect(
      (await listOpenProposals(e2e, { itemKind: 'channel', itemId: channel.id })).proposals,
    ).toHaveLength(1);
    expect((await listOpenProposals(e2e, { channelId: other.id })).proposals).toEqual([]);
    expect(
      (await listOpenProposals(e2e, { itemKind: 'series', itemId: channel.id })).proposals,
    ).toEqual([]);

    // The other half of the scenario: while the proposal is open, the item's activity counts it.
    // `GET /channels/{channelId}` and `GET /channels` must report `openProposals: 1`; today's
    // `ChannelActivitySummary` carries only producing/waitingCount/activeItemsCount and counts no
    // proposals, so this assertion is the wanted red (reported as a suspected defect).
    const detail = await getChannel(e2e, channel.id);
    const listed = (await http(e2e).get('/channels').expect(200)).body as Array<{
      id: string;
      activity: Record<string, unknown>;
    }>;
    expect(detail.activity).toMatchObject({ openProposals: 1 });
    expect(listed.find((summary) => summary.id === channel.id)?.activity).toMatchObject({
      openProposals: 1,
    });
    // The pending action performed no domain write: the description is what it was.
    expect(detail.description).toBe('Old desc');
  });

  it('[REQ-ai-support-005.S3] discarding an open proposal writes nothing to the domain and a second discard is CONFLICT', async () => {
    const channel = await seedChannel(e2e, 'Keep Me', 'Keep me');
    const message = 'Change the keep-me description';
    const sent = await sendMessage(e2e, 'thr_005s3', {
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: channel.id, title: 'Keep Me' },
    });
    const ctx = turnContext({
      threadId: 'thr_005s3',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'channel.update'),
    });
    await runTool(e2e, ctx, 'channel.update', { channelId: channel.id, description: 'Discarded' });

    const discarded = await discardProposal(e2e, sent.proposalId!);

    expect(discarded.proposal.status).toBe('discarded');
    expect(discarded.proposal.actions.map((action) => action.status)).toEqual(['discarded']);
    expect(await proposalStatus(e2e, sent.proposalId!)).toBe('discarded');
    // The target keeps its own value: Discard is a zero-write operation.
    expect((await getChannel(e2e, channel.id)).description).toBe('Keep me');
    expect((await listOpenProposals(e2e, { channelId: channel.id })).proposals).toEqual([]);

    const again = await refusal(
      http(e2e).post(`/assistant/proposals/${sent.proposalId}/discard`).send({}),
    );
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(`Proposal ${sent.proposalId} is discarded`);
  });

  // --- Applying (REQ-ai-support-006) --------------------------------------

  it('[REQ-ai-support-006.S1] apply runs every held action in order through the application services and marks the proposal applied', async () => {
    const channel = await seedChannel(e2e, 'Apply Watch', 'Before');
    const other = await seedChannel(e2e, 'Second Watch', 'Second before');
    const series = await seedSeries(e2e, channel.id, 'Apply Series');
    const message = 'Rewrite the description, retitle the second channel and start the plan';
    const sent = await sendMessage(e2e, 'thr_006s1', {
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: channel.id, title: 'Apply Watch' },
    });
    const ctx = turnContext({
      threadId: 'thr_006s1',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'channel.update'),
    });
    await runTool(e2e, ctx, 'channel.update', { channelId: channel.id, description: 'After' });
    await runTool(e2e, ctx, 'channel.update', {
      channelId: other.id,
      description: 'Second after',
    });
    await runTool(e2e, ctx, 'series.startPlan', { seriesId: series.id });
    advanceClock(e2e, 1_000);

    const applied = await applyProposal(e2e, sent.proposalId!);

    expect(applied.proposal.status).toBe('applied');
    const actions = applied.proposal.actions;
    // The two quick-writes applied in order and captured both snapshots.
    expect(actions.map((action) => [action.order, action.status])).toEqual([
      [1, 'applied'],
      [2, 'applied'],
      [3, 'running'],
    ]);
    expect(actionAt(actions, 1).beforeSnapshot).toMatchObject({ description: 'Before' });
    expect(actionAt(actions, 1).afterSnapshot).toMatchObject({ description: 'After' });
    expect(actionAt(actions, 2).beforeSnapshot).toMatchObject({ description: 'Second before' });
    expect(actionAt(actions, 2).afterSnapshot).toMatchObject({ description: 'Second after' });
    // The workflow handed off to a real run, which the action records.
    const workflow = actionAt(actions, 3);
    expect(workflow.kind).toBe('workflow');
    expect(workflow.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await runStatus(e2e, workflow.runId!)).toBe('queued');

    // The domain really moved: both channels and the series' plan run.
    const detail = await getChannel(e2e, channel.id);
    expect([detail.description, detail.name]).toEqual(['After', 'Apply Watch']);
    expect((await getChannel(e2e, other.id)).description).toBe('Second after');
    const seriesDetail = await http(e2e).get(`/series/${series.id}`).expect(200);
    expect((seriesDetail.body as { planStatus: string }).planStatus).toBe('drafting');
    expect(await actionStatuses(e2e, sent.proposalId!)).toEqual(['applied', 'applied', 'running']);
  });

  it('[REQ-ai-support-006.S2] approving after an owner UI edit refuses the action, keeps the owner value and marks the proposal stale', async () => {
    const channel = await seedChannel(e2e, 'Owner Wins', 'Initial desc');
    const message = 'Set the description to Assistant draft';
    const sent = await sendMessage(e2e, 'thr_006s2', {
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: channel.id, title: 'Owner Wins' },
    });
    const ctx = turnContext({
      threadId: 'thr_006s2',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'channel.update'),
    });
    await runTool(e2e, ctx, 'channel.update', {
      channelId: channel.id,
      description: 'Assistant draft',
    });

    // The owner edits the same item through the ordinary UI route before approving.
    advanceClock(e2e, 1_000);
    const edited = await http(e2e)
      .patch(`/channels/${channel.id}`)
      .send({ channelId: channel.id, description: 'Owner manual edit' })
      .expect(200);
    expect((edited.body as ChannelDetail).description).toBe('Owner manual edit');

    const applied = await applyProposal(e2e, sent.proposalId!);

    // The approval answers 200 with the refusal recorded: the owner's edit is never overwritten.
    expect(applied.proposal.status).toBe('stale');
    expect(applied.proposal.actions.map((action) => [action.status, action.reason])).toEqual([
      ['refused', 'Changed since proposed'],
    ]);
    expect(await actionStatuses(e2e, sent.proposalId!)).toEqual(['refused']);
    expect((await getChannel(e2e, channel.id)).description).toBe('Owner manual edit');
  });

  it('[REQ-ai-support-006.S3] a mid-list refusal skips the remaining actions and marks the proposal partially_applied', async () => {
    const first = await seedChannel(e2e, 'Partial One', 'One old');
    const second = await seedChannel(e2e, 'Partial Two', 'Two old');
    const third = await seedChannel(e2e, 'Partial Three', 'Three old');
    const message = 'Tighten three descriptions';
    const sent = await sendMessage(e2e, 'thr_006s3', {
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: first.id, title: 'Partial One' },
    });
    const ctx = turnContext({
      threadId: 'thr_006s3',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'channel.update'),
    });
    await runTool(e2e, ctx, 'channel.update', { channelId: first.id, description: 'One new' });
    await runTool(e2e, ctx, 'channel.update', { channelId: second.id, description: 'Two new' });
    await runTool(e2e, ctx, 'channel.update', { channelId: third.id, description: 'Three new' });

    // Action 2 is the one the owner edited in between; actions 1 and 3 stay untouched.
    advanceClock(e2e, 1_000);
    await http(e2e)
      .patch(`/channels/${second.id}`)
      .send({ channelId: second.id, description: 'Two owner' })
      .expect(200);

    const applied = await applyProposal(e2e, sent.proposalId!);

    expect(applied.proposal.status).toBe('partially_applied');
    expect(
      applied.proposal.actions.map((action) => [action.order, action.status, action.reason]),
    ).toEqual([
      [1, 'applied', null],
      [2, 'refused', 'Changed since proposed'],
      [3, 'skipped', 'Stopped after refused action'],
    ]);
    expect(await actionStatuses(e2e, sent.proposalId!)).toEqual(['applied', 'refused', 'skipped']);
    // Action 1 committed, the owner's value on 2 survived, and 3 was never executed.
    expect((await getChannel(e2e, first.id)).description).toBe('One new');
    expect((await getChannel(e2e, second.id)).description).toBe('Two owner');
    expect((await getChannel(e2e, third.id)).description).toBe('Three old');
  });

  it('[REQ-ai-support-006.S4] applying an applied, stale or discarded proposal is CONFLICT and writes nothing further', async () => {
    const channel = await seedChannel(e2e, 'Non Open', 'Before');
    const message = 'Set the non-open description';
    const sent = await sendMessage(e2e, 'thr_006s4', {
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: channel.id, title: 'Non Open' },
    });
    const ctx = turnContext({
      threadId: 'thr_006s4',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'channel.update'),
    });
    await runTool(e2e, ctx, 'channel.update', { channelId: channel.id, description: 'Applied' });
    await applyProposal(e2e, sent.proposalId!);
    expect(await proposalStatus(e2e, sent.proposalId!)).toBe('applied');

    const applied = await refusal(
      http(e2e).post(`/assistant/proposals/${sent.proposalId}/apply`).send({}),
    );
    expect(applied.status).toBe(409);
    expect(applied.body.message).toBe(`Proposal ${sent.proposalId} is applied`);

    // A discarded proposal answers the same way, and neither call re-executed an action.
    const discardSent = await sendMessage(e2e, 'thr_006s4_discard', {
      message: 'Discard then apply',
      mode: 'propose',
    });
    await discardProposal(e2e, discardSent.proposalId!);
    const discarded = await refusal(
      http(e2e).post(`/assistant/proposals/${discardSent.proposalId}/apply`).send({}),
    );
    expect(discarded.status).toBe(409);
    expect(discarded.body.message).toBe(`Proposal ${discardSent.proposalId} is discarded`);
    expect((await getChannel(e2e, channel.id)).description).toBe('Applied');
  });

  it('[REQ-ai-support-006.S4] two applies of one proposal fired together answer once and refuse the loser with CONFLICT', async () => {
    const channel = await seedChannel(e2e, 'Apply Race', 'Race before');
    const message = 'Apply once';
    const sent = await sendMessage(e2e, 'thr_006s4_race', {
      message,
      mode: 'propose',
      selection: { kind: 'channel', id: channel.id, title: 'Apply Race' },
    });
    const ctx = turnContext({
      threadId: 'thr_006s4_race',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'channel.update'),
    });
    await runTool(e2e, ctx, 'channel.update', { channelId: channel.id, description: 'Race after' });

    const [first, second] = await Promise.all([
      http(e2e).post(`/assistant/proposals/${sent.proposalId}/apply`).send({}),
      http(e2e).post(`/assistant/proposals/${sent.proposalId}/apply`).send({}),
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const winner = first.status === 200 ? first : second;
    const loser = first.status === 409 ? first : second;
    expect((winner.body as { proposal: { status: string } }).proposal.status).toBe('applied');
    expect((loser.body as OrpcErrorBody).code).toBe('CONFLICT');
    expect((loser.body as OrpcErrorBody).message).toBe(`Proposal ${sent.proposalId} is applied`);
    // Exactly one application happened: one applied action row, and one stored description.
    expect(await actionStatuses(e2e, sent.proposalId!)).toEqual(['applied']);
    expect((await getChannel(e2e, channel.id)).description).toBe('Race after');
  });

  // --- YOLO and Undo (REQ-ai-support-007) ---------------------------------

  it('[REQ-ai-support-007.S1] a yolo turn executes immediately through the application service and records an applied card', async () => {
    const channel = await seedChannel(e2e, 'Yolo Watch', 'Before YOLO');
    const message = 'Change the channel description to After YOLO';
    const sent = await sendMessage(e2e, 'thr_007s1', {
      message,
      mode: 'yolo',
      selection: { kind: 'channel', id: channel.id, title: 'Yolo Watch' },
    });

    // A yolo turn holds nothing: it starts without a proposal and executes through the service.
    expect(sent.proposalId).toBeNull();
    expect(sent.turn.status).toBe('queued');
    const ctx = turnContext({
      threadId: 'thr_007s1',
      message,
      mode: 'yolo',
      sent,
      understood: understoodOf(message, 'yolo', 'channel.update'),
    });
    const result = (await runTool(e2e, ctx, 'channel.update', {
      channelId: channel.id,
      description: 'After YOLO',
    })) as ChannelDetail;

    // The write happened without any owner approval, through `ChannelsService.update`.
    expect(result.description).toBe('After YOLO');
    expect((await getChannel(e2e, channel.id)).description).toBe('After YOLO');
    const { proposals } = await listAssistantProposals(e2e, 'thr_007s1');
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ mode: 'yolo', status: 'applied' });
    expect(proposals[0]?.actions.map((action) => [action.status, action.kind])).toEqual([
      ['applied', 'quick-write'],
    ]);
    expect(proposals[0]?.actions[0]?.beforeSnapshot).toMatchObject({ description: 'Before YOLO' });
    expect(proposals[0]?.actions[0]?.afterSnapshot).toMatchObject({ description: 'After YOLO' });
    expect(proposals[0]?.actions[0]?.diff).toEqual([
      { field: 'description', before: 'Before YOLO', after: 'After YOLO' },
    ]);
    // A yolo card is never in the badge list: only `open` proposals are.
    expect((await listOpenProposals(e2e, { channelId: channel.id })).proposals).toEqual([]);
  });

  it('[REQ-ai-support-007.S2] undo restores the beforeSnapshot of an unchanged quick-write and marks it undone', async () => {
    const channel = await seedChannel(e2e, 'Undo Watch', 'Before undo');
    const message = 'Change it to After undo';
    const sent = await sendMessage(e2e, 'thr_007s2', {
      message,
      mode: 'yolo',
      selection: { kind: 'channel', id: channel.id, title: 'Undo Watch' },
    });
    const ctx = turnContext({
      threadId: 'thr_007s2',
      message,
      mode: 'yolo',
      sent,
      understood: understoodOf(message, 'yolo', 'channel.update'),
    });
    await runTool(e2e, ctx, 'channel.update', { channelId: channel.id, description: 'After undo' });
    const { proposals } = await listAssistantProposals(e2e, 'thr_007s2');
    const action = proposals[0]!.actions[0]!;
    expect(action.status).toBe('applied');

    const undone = await undoAction(e2e, action.id);

    expect(undone.action.status).toBe('undone');
    expect(undone.proposal.status).toBe('applied');
    expect((await getChannel(e2e, channel.id)).description).toBe('Before undo');
    // The stored row agrees, and a second undo is a CONFLICT on the non-applied action.
    expect(await actionStatuses(e2e, proposals[0]!.id)).toEqual(['undone']);
    const again = await refusal(http(e2e).post(`/assistant/actions/${action.id}/undo`).send({}));
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(`Action ${action.id} is undone and cannot be undone`);
  });

  it('[REQ-ai-support-007.S3] undo refuses an owner edit, a workflow action and every non-applied action', async () => {
    // (a) The target moved since the apply: `"Changed since"` and the owner's value survives.
    const edited = await seedChannel(e2e, 'Undo Edited', 'Before edit');
    const editSent = await sendMessage(e2e, 'thr_007s3_edit', {
      message: 'Set it to Assistant value',
      mode: 'yolo',
      selection: { kind: 'channel', id: edited.id, title: 'Undo Edited' },
    });
    const editCtx = turnContext({
      threadId: 'thr_007s3_edit',
      message: 'Set it to Assistant value',
      mode: 'yolo',
      sent: editSent,
      understood: understoodOf('Set it to Assistant value', 'yolo', 'channel.update'),
    });
    await runTool(e2e, editCtx, 'channel.update', {
      channelId: edited.id,
      description: 'Assistant value',
    });
    const editedAction = (await listAssistantProposals(e2e, 'thr_007s3_edit')).proposals[0]!
      .actions[0]!;
    advanceClock(e2e, 1_000);
    await http(e2e)
      .patch(`/channels/${edited.id}`)
      .send({ channelId: edited.id, description: 'Owner value' })
      .expect(200);

    const changedSince = await refusal(
      http(e2e).post(`/assistant/actions/${editedAction.id}/undo`).send({}),
    );
    expect(changedSince.status).toBe(409);
    expect(changedSince.body.message).toMatch(/Changed since/);
    expect((await getChannel(e2e, edited.id)).description).toBe('Owner value');
    expect(
      await actionStatuses(
        e2e,
        (await listAssistantProposals(e2e, 'thr_007s3_edit')).proposals[0]!.id,
      ),
    ).toEqual(['applied']);

    // (b) A workflow action is handed off, never undone.
    const channel = await seedChannel(e2e, 'Undo Workflow', 'Workflow desc');
    const series = await seedSeries(e2e, channel.id, 'Undo Series');
    const message = 'Start the series plan';
    const sent = await sendMessage(e2e, 'thr_007s3_workflow', {
      message,
      mode: 'propose',
      selection: { kind: 'series', id: series.id, title: 'Undo Series' },
    });
    const ctx = turnContext({
      threadId: 'thr_007s3_workflow',
      message,
      mode: 'propose',
      sent,
      understood: understoodOf(message, 'propose', 'series.startPlan'),
    });
    await runTool(e2e, ctx, 'series.startPlan', { seriesId: series.id });
    const applied = await applyProposal(e2e, sent.proposalId!);
    const workflowAction = applied.proposal.actions[0]!;
    expect(workflowAction.status).toBe('running');

    const workflowUndo = await refusal(
      http(e2e).post(`/assistant/actions/${workflowAction.id}/undo`).send({}),
    );
    expect(workflowUndo.status).toBe(409);
    expect(workflowUndo.body.message).toBe(`Workflow action ${workflowAction.id} cannot be undone`);
    expect(await actionStatuses(e2e, sent.proposalId!)).toEqual(['running']);

    // (c) A held action, (d) a refused action and (e) a discarded action cannot be undone either.
    const heldChannel = await seedChannel(e2e, 'Undo Held', 'Held desc');
    const heldSent = await sendMessage(e2e, 'thr_007s3_held', {
      message: 'Hold this one',
      mode: 'propose',
      selection: { kind: 'channel', id: heldChannel.id, title: 'Undo Held' },
    });
    const heldCtx = turnContext({
      threadId: 'thr_007s3_held',
      message: 'Hold this one',
      mode: 'propose',
      sent: heldSent,
      understood: understoodOf('Hold this one', 'propose', 'channel.update'),
    });
    const heldAction = (await runTool(e2e, heldCtx, 'channel.update', {
      channelId: heldChannel.id,
      description: 'Held value',
    })) as ProposalAction;
    const heldUndo = await refusal(
      http(e2e).post(`/assistant/actions/${heldAction.id}/undo`).send({}),
    );
    expect(heldUndo.status).toBe(409);
    expect(heldUndo.body.message).toBe(`Action ${heldAction.id} is held and cannot be undone`);

    await discardProposal(e2e, heldSent.proposalId!);
    const discardedAction = (await listAssistantProposals(e2e, 'thr_007s3_held')).proposals[0]!
      .actions[0]!;
    const discardedUndo = await refusal(
      http(e2e).post(`/assistant/actions/${discardedAction.id}/undo`).send({}),
    );
    expect(discardedUndo.status).toBe(409);
    expect(discardedUndo.body.message).toBe(
      `Action ${discardedAction.id} is discarded and cannot be undone`,
    );

    const refusedChannel = await seedChannel(e2e, 'Undo Refused', 'Refused old');
    const refusedSent = await sendMessage(e2e, 'thr_007s3_refused', {
      message: 'Refuse this one',
      mode: 'propose',
      selection: { kind: 'channel', id: refusedChannel.id, title: 'Undo Refused' },
    });
    const refusedCtx = turnContext({
      threadId: 'thr_007s3_refused',
      message: 'Refuse this one',
      mode: 'propose',
      sent: refusedSent,
      understood: understoodOf('Refuse this one', 'propose', 'channel.update'),
    });
    await runTool(e2e, refusedCtx, 'channel.update', {
      channelId: refusedChannel.id,
      description: 'Refused new',
    });
    advanceClock(e2e, 1_000);
    await http(e2e)
      .patch(`/channels/${refusedChannel.id}`)
      .send({ channelId: refusedChannel.id, description: 'Refused owner' })
      .expect(200);
    const refusedApply = await applyProposal(e2e, refusedSent.proposalId!);
    const refusedAction = refusedApply.proposal.actions[0]!;
    expect(refusedAction.status).toBe('refused');
    const refusedUndo = await refusal(
      http(e2e).post(`/assistant/actions/${refusedAction.id}/undo`).send({}),
    );
    expect(refusedUndo.status).toBe(409);
    expect(refusedUndo.body.message).toBe(
      `Action ${refusedAction.id} is refused and cannot be undone`,
    );
    // Every refusal left the domain exactly as the owner or the apply left it.
    expect((await getChannel(e2e, heldChannel.id)).description).toBe('Held desc');
    expect((await getChannel(e2e, refusedChannel.id)).description).toBe('Refused owner');
  });

  // --- Work context (REQ-ai-support-009) ----------------------------------

  it('[REQ-ai-support-009.S1] the hot path answers the stored work context when its revision matches', async () => {
    const service = e2e.app.get<WorkContextService>(WORK_CONTEXT_SERVICE);
    const repository = e2e.app.get<WorkContextRepository>(WORK_CONTEXT_REPOSITORY);
    const revision = String(e2e.clock.now().getTime());
    const entry = {
      stage: 'script',
      agentRole: 'script-writer',
      summary: 'Kept the cold open under 20 seconds',
      rationale: 'Retention holds when the first claim lands early',
      outputRevision: revision,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    await repository.upsertWorkContext(
      { itemKind: 'episode', itemId: 'ep_hot_009s1', outputRevision: revision, entries: [entry] },
      e2e.clock.now(),
    );

    const loaded = await service.loadForItem('episode', 'ep_hot_009s1');

    // The stored entries come back as-is, and the cold-path loader never ran (it would have
    // replaced the entries with its own rebuild).
    expect(loaded.path).toBe('hot');
    expect(loaded.outputRevision).toBe(revision);
    expect(loaded.entries).toEqual([entry]);
    const stored = await repository.getWorkContext('episode', 'ep_hot_009s1');
    expect(stored).toMatchObject({ outputRevision: revision, entries: [entry] });
  });

  it('[REQ-ai-support-009.S2] an owner mutation that moves the revision falls back to the cold path and refreshes the stored context', async () => {
    const service = e2e.app.get<WorkContextService>(WORK_CONTEXT_SERVICE);
    const repository = e2e.app.get<WorkContextRepository>(WORK_CONTEXT_REPOSITORY);
    const channel = await seedChannel(e2e, 'Work Context', 'Before the edit');
    const originalRevision = String(e2e.clock.now().getTime());
    await repository.upsertWorkContext(
      {
        itemKind: 'channel',
        itemId: channel.id,
        outputRevision: originalRevision,
        entries: [
          {
            stage: 'topic',
            agentRole: 'researcher',
            summary: 'Bank liquidity moved first',
            rationale: 'The filings confirmed the turn',
            outputRevision: originalRevision,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      e2e.clock.now(),
    );
    expect((await service.loadForItem('channel', channel.id)).path).toBe('hot');

    // The owner edits the item over HTTP, and the app's revision source moves with that write.
    advanceClock(e2e, 1_000);
    const edited = await http(e2e)
      .patch(`/channels/${channel.id}`)
      .send({ channelId: channel.id, description: 'After the edit' })
      .expect(200);
    expect((edited.body as ChannelDetail).description).toBe('After the edit');
    const newRevision = String(e2e.clock.now().getTime());
    expect(newRevision).not.toBe(originalRevision);

    const loaded = await service.loadForItem('channel', channel.id);

    // The stale hot row fell back to the cold path and `work_contexts` now carries the new revision.
    expect(loaded.path).toBe('cold');
    expect(loaded.outputRevision).toBe(newRevision);
    expect(loaded.entries).toEqual([]);
    const stored = await repository.getWorkContext('channel', channel.id);
    expect(stored?.outputRevision).toBe(newRevision);
  });
});
