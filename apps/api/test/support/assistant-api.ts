import type { AgentEvent, AssistantTurnJobData } from '@aio/agent-events';
import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import type {
  AssistantItemKind,
  AssistantItemRef,
  AssistantThreadDetail,
  AssistantTurn,
  CatalogueActionDescriptor,
  Proposal,
  ProposalActionStatus,
  SendAssistantMessageOutput,
  UnderstoodRequest,
} from '@aio/contract';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type {
  ActionCatalogueService,
  AssistantTool,
  AssistantToolContext,
} from '../../src/application/action-catalogue.service.js';
import { ACTION_CATALOGUE } from '../../src/interface/tokens.js';
import type { ApiE2eApp } from './api-e2e-app.js';
import { http } from './channel-api.js';

/** The outputs the contract declares only as schemas (their inferred types are not exported). */
interface CatalogueOutput {
  actions: CatalogueActionDescriptor[];
}
interface ProposalsOutput {
  proposals: Proposal[];
}
interface OpenProposalsOutput {
  proposals: OpenProposalSummaryRecord[];
}
interface OpenProposalSummaryRecord {
  proposalId: string;
  threadId: string;
  item: AssistantItemRef;
  labels: string[];
  actionCount: number;
  understoodRequest: UnderstoodRequest;
}
interface ApplyOutput {
  proposal: Proposal;
}
interface DiscardOutput {
  proposal: Proposal;
}
interface UndoOutput {
  action: Proposal['actions'][number];
  proposal: Proposal;
}
interface CancelOutput {
  ok: true;
  turn: AssistantTurn;
}

/**
 * Shared Supertest readers and row/job helpers for the AI Support API e2e layer
 * (`specs/changes/ai-support/test-plan.md` §1).
 *
 * The booted app runs no worker, so two things are fed rather than observed:
 * - an assistant turn's own tool calls (Propose holds, YOLO executes) go through the very
 *   `ActionCatalogueService` instance the app wires into `AssistantService`, so the hold/execute
 *   path under test is production code, not a double;
 * - the worker's terminal writes (`AssistantTurnStore.markTurnCompleted` / `appendMessage`) are
 *   seeded with the same rows that store commits, so the API read path is what the assertions
 *   prove. Both are called out where they are used.
 */

// --- HTTP procedures -------------------------------------------------------

interface SendMessageBody {
  message: string;
  mode: 'propose' | 'yolo';
  selection?: AssistantItemRef;
}

/** `assistant.sendMessage` success path: HTTP 200 with `{ turnId, runId, proposalId, turn }`. */
export async function sendMessage(
  e2e: ApiE2eApp,
  threadId: string,
  body: SendMessageBody,
): Promise<SendAssistantMessageOutput> {
  const response = await http(e2e)
    .post(`/assistant/threads/${threadId}/messages`)
    .send(body)
    .expect(200);
  return response.body as SendAssistantMessageOutput;
}

export async function getAssistantThread(
  e2e: ApiE2eApp,
  threadId: string,
): Promise<AssistantThreadDetail> {
  const response = await http(e2e).get(`/assistant/threads/${threadId}`).expect(200);
  return response.body as AssistantThreadDetail;
}

export async function listAssistantProposals(
  e2e: ApiE2eApp,
  threadId: string,
): Promise<ProposalsOutput> {
  const response = await http(e2e).get(`/assistant/threads/${threadId}/proposals`).expect(200);
  return response.body as ProposalsOutput;
}

export async function listOpenProposals(
  e2e: ApiE2eApp,
  filter: { itemKind?: AssistantItemKind; itemId?: string; channelId?: string } = {},
): Promise<OpenProposalsOutput> {
  const query = Object.entries(filter)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join('&');
  const response = await http(e2e)
    .get(`/assistant/proposals/open${query.length > 0 ? `?${query}` : ''}`)
    .expect(200);
  return response.body as OpenProposalsOutput;
}

export async function listCatalogueActions(e2e: ApiE2eApp): Promise<CatalogueActionDescriptor[]> {
  const response = await http(e2e).get('/assistant/catalogue').expect(200);
  return (response.body as CatalogueOutput).actions;
}

export async function applyProposal(e2e: ApiE2eApp, proposalId: string): Promise<ApplyOutput> {
  const response = await http(e2e)
    .post(`/assistant/proposals/${proposalId}/apply`)
    .send({})
    .expect(200);
  return response.body as ApplyOutput;
}

export async function discardProposal(e2e: ApiE2eApp, proposalId: string): Promise<DiscardOutput> {
  const response = await http(e2e)
    .post(`/assistant/proposals/${proposalId}/discard`)
    .send({})
    .expect(200);
  return response.body as DiscardOutput;
}

export async function undoAction(e2e: ApiE2eApp, actionId: string): Promise<UndoOutput> {
  const response = await http(e2e).post(`/assistant/actions/${actionId}/undo`).send({}).expect(200);
  return response.body as UndoOutput;
}

export async function cancelTurn(e2e: ApiE2eApp, turnId: string): Promise<CancelOutput> {
  const response = await http(e2e).post(`/assistant/turns/${turnId}/cancel`).send({}).expect(200);
  return response.body as CancelOutput;
}

// --- Assistant tool calls (Propose holds / YOLO executes) ------------------

/** The app's own catalogue tools for one turn, keyed by action id (the UI's actions, 1-to-1). */
function assistantTools(e2e: ApiE2eApp, ctx: AssistantToolContext): Map<string, AssistantTool> {
  const catalogue = e2e.app.get<ActionCatalogueService>(ACTION_CATALOGUE);
  return new Map(catalogue.buildAssistantTools(ctx).map((tool) => [tool.id, tool]));
}

/** Executes one catalogue tool of the app, the way the assistant calls it during a turn. */
export async function runTool(
  e2e: ApiE2eApp,
  ctx: AssistantToolContext,
  actionId: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const tool = assistantTools(e2e, ctx).get(actionId);
  if (!tool) throw new Error(`The catalogue has no ${actionId} tool`);
  return tool.execute(input);
}

/** The catalogue context of a `sendMessage` answer: the turn's ids, mode, and understood text. */
export function turnContext(input: {
  threadId: string;
  message: string;
  mode: 'propose' | 'yolo';
  sent: Pick<SendAssistantMessageOutput, 'turnId' | 'runId' | 'proposalId'>;
  understood: UnderstoodRequest;
}): AssistantToolContext {
  return {
    threadId: input.threadId,
    turnId: input.sent.turnId,
    mode: input.mode,
    proposalId: input.sent.proposalId,
    understoodRequest: input.understood,
  };
}

/** The `understoodRequest` the deterministic fake model derives from one owner message. */
export function understoodOf(
  message: string,
  mode: 'propose' | 'yolo',
  intent: string,
  targetItem?: AssistantItemRef,
): UnderstoodRequest {
  return {
    summary: message,
    intent,
    mode,
    ...(targetItem ? { targetItem } : {}),
  };
}

// --- Stored rows and the run's event log -----------------------------------

/** The stored `run_events` of one run, in seq order (what a stream would replay). */
export async function storedEvents(
  e2e: ApiE2eApp,
  runId: string,
): Promise<Array<{ seq: number; type: string }>> {
  const result = await e2e.database.pool.query(
    'SELECT seq, type FROM run_events WHERE run_id = $1 ORDER BY seq',
    [runId],
  );
  return result.rows as Array<{ seq: number; type: string }>;
}

export async function runStatus(e2e: ApiE2eApp, runId: string): Promise<string | null> {
  const result = await e2e.database.pool.query('SELECT status FROM runs WHERE id = $1', [runId]);
  return (result.rows[0] as { status: string } | undefined)?.status ?? null;
}

export async function countTurns(e2e: ApiE2eApp, threadId: string): Promise<number> {
  const result = await e2e.database.pool.query(
    'SELECT count(*)::int AS n FROM assistant_turns WHERE thread_id = $1',
    [threadId],
  );
  return (result.rows[0] as { n: number }).n;
}

/** The number of runs and of terminal events the thread's turns own. */
export async function countRunsAndTerminalEvents(
  e2e: ApiE2eApp,
  threadId: string,
): Promise<{ runs: number; terminalEvents: number }> {
  const result = await e2e.database.pool.query(
    `SELECT
       (SELECT count(*)::int FROM runs
         WHERE id IN (SELECT run_id FROM assistant_turns WHERE thread_id = $1)) AS runs,
       (SELECT count(*)::int FROM run_events
         WHERE run_id IN (SELECT run_id FROM assistant_turns WHERE thread_id = $1)
           AND type IN ('completed', 'failed', 'cancelled')) AS terminal_events`,
    [threadId],
  );
  const row = result.rows[0] as { runs: number; terminal_events: number };
  return { runs: row.runs, terminalEvents: row.terminal_events };
}

/** The stored status of every action of one proposal, in `order`. */
export async function actionStatuses(
  e2e: ApiE2eApp,
  proposalId: string,
): Promise<ProposalActionStatus[]> {
  const result = await e2e.database.pool.query(
    'SELECT status FROM assistant_proposal_actions WHERE proposal_id = $1 ORDER BY "order"',
    [proposalId],
  );
  return (result.rows as Array<{ status: ProposalActionStatus }>).map((row) => row.status);
}

/** The stored status of one proposal. */
export async function proposalStatus(e2e: ApiE2eApp, proposalId: string): Promise<string> {
  const result = await e2e.database.pool.query(
    'SELECT status FROM assistant_proposals WHERE id = $1',
    [proposalId],
  );
  return (result.rows[0] as { status: string }).status;
}

/**
 * Marks a turn `running`, the way the worker's claim does: the turn row moves to `running` and a
 * seq-2 `running` event commits with the run in the same step (`AssistantTurnStore.markTurnRunning`).
 */
export async function claimTurnRunning(
  e2e: ApiE2eApp,
  turn: { id: string; runId: string },
): Promise<void> {
  await e2e.database.pool.query(
    `UPDATE assistant_turns SET status = 'running', updated_at = NOW() WHERE id = $1`,
    [turn.id],
  );
  await e2e.database.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM run_events WHERE run_id = $1),
             'running', '{}'::jsonb, $2)`,
    [turn.runId, `trace_${turn.runId}`],
  );
  await e2e.database.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [turn.runId]);
}

/**
 * Seeds the worker's terminal success for one turn: the turn row (`completed` + reply +
 * understood request), the assistant message row, and the run's `completed` event.
 * `AssistantTurnStore` owns exactly these writes (`appendMessage`, `markTurnCompleted`), so the
 * rows are the ones it commits and `getThread` reads a real completed turn. Nothing else is
 * touched: the proposal keeps whatever `beginTurn` created, because the worker writes no proposal
 * column at completion.
 */
export async function completeTurn(
  e2e: ApiE2eApp,
  input: {
    threadId: string;
    turn: AssistantTurn;
    replyText: string;
    understoodRequest: UnderstoodRequest;
  },
): Promise<void> {
  await e2e.database.pool.query(
    `UPDATE assistant_turns
        SET status = 'completed', reply_text = $2, understood_request = $3::jsonb, updated_at = NOW()
      WHERE id = $1`,
    [input.turn.id, input.replyText, JSON.stringify(input.understoodRequest)],
  );
  await e2e.database.pool.query(
    `INSERT INTO assistant_messages (id, thread_id, turn_id, role, content, understood_request)
     VALUES ($1, $2, $3, 'assistant', $4, $5::jsonb)`,
    [
      `msg_${input.turn.id}_assistant`,
      input.threadId,
      input.turn.id,
      input.replyText,
      JSON.stringify(input.understoodRequest),
    ],
  );
  await e2e.database.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM run_events WHERE run_id = $1),
             'completed', '{"output":"Assistant turn completed"}'::jsonb, $2)`,
    [input.turn.runId, `trace_${input.turn.runId}`],
  );
  await e2e.database.pool.query(`UPDATE runs SET status = 'completed' WHERE id = $1`, [
    input.turn.runId,
  ]);
}

// --- Queue and steering reads ----------------------------------------------

/** One stored `assistant:turn` job, as BullMQ holds it (job id = the deterministic key). */
interface AssistantJob {
  jobId: string;
  name: string;
  data: AssistantTurnJobData;
}

/** Every state a `bull:agent-jobs:*` job can sit in while a suite reads the queue. */
const JOB_STATES = [
  'waiting',
  'active',
  'delayed',
  'prioritized',
  'completed',
  'failed',
  'waiting-children',
] as const;

/**
 * Reads the `assistant:turn` jobs BullMQ stored for one turn on the isolated Redis database. The
 * read goes through BullMQ's own `Queue.getJobs`, which walks the queue's state keys and answers
 * only real job hashes (scanning `bull:agent-jobs:*` hits non-hash keys such as the `completed`
 * sorted set). Nothing consumes the queue during an API e2e run, so the job a request enqueued is
 * still there; a job left by another suite on the same database is filtered out by `turnId`.
 */
export async function listAssistantJobs(turnId: string): Promise<AssistantJob[]> {
  const queue = new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: process.env.REDIS_URL as string },
  });
  try {
    const stored = await queue.getJobs([...JOB_STATES], 0, -1);
    return stored
      .filter((job) => (job.data as { turnId?: string }).turnId === turnId)
      .map((job) => ({
        jobId: job.id as string,
        name: job.name,
        data: job.data as AssistantTurnJobData,
      }));
  } finally {
    await queue.close();
  }
}

/** The owner steering messages queued for one run (`runSteeringKey(runId)`), oldest first. */
export async function steeringMessages(runId: string): Promise<string[]> {
  const redis = new Redis(process.env.REDIS_URL as string);
  try {
    return await redis.lrange(`run:${runId}:steering`, 0, -1);
  } finally {
    await redis.quit();
  }
}

/** Publishes one event on a run's Redis channel, the way the worker does mid-turn. */
export async function publishRunEvent(event: AgentEvent): Promise<void> {
  const redis = new Redis(process.env.REDIS_URL as string);
  try {
    await redis.publish(`run:${event.runId}:events`, JSON.stringify(event));
  } finally {
    await redis.quit();
  }
}

/**
 * Stores one event on a run, the way the worker's event store does: the row keeps the type, the
 * seq and the trace id, and the payload holds the event's own fields (`payloadOf` in
 * `drizzle-assistant.repository.ts`). A replay after `afterSeq` reads exactly these rows.
 */
export async function storeRunEvent(e2e: ApiE2eApp, event: AgentEvent): Promise<void> {
  const payload: Record<string, unknown> = { ...event };
  delete payload.runId;
  delete payload.seq;
  delete payload.type;
  delete payload.traceId;
  delete payload.ts;
  await e2e.database.pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [event.runId, event.seq, event.type, JSON.stringify(payload), event.traceId],
  );
}
