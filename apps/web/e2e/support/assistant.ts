import type { APIRequestContext, Locator, Page, WebSocketRoute } from '@playwright/test';
import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import type {
  AssistantItemRef,
  AssistantThreadDetail,
  AssistantTurn,
  OpenProposalSummary,
  Proposal,
  SendAssistantMessageOutput,
} from '@aio/contract';
import { Queue } from 'bullmq';
import { expect } from './fixtures.js';
import { TID, UI } from '../../src/shared/ui/lib/test-ids.js';
import { e2eSlot } from './stack.js';

/**
 * Fixtures and locators shared by the AI Support journeys
 * (`specs/changes/ai-support/test-plan.md` §2).
 *
 * Everything here drives the real stack: the channel is seeded over the API of the isolation slot,
 * the assistant conversation is opened from the item page the way the owner opens it, and the
 * assistant's turns are read back from the same API the panel reads. Nothing mocks a server state
 * transition and no helper waits on a clock.
 *
 * The one thing a journey gates is the worker: `holdAssistantQueue()` pauses the real BullMQ queue
 * the assistant job is enqueued onto, so the turn stays `queued` until the journey resumes it. That
 * is queue state in Redis, not a sleep.
 */

/** The shared thread id the root layout mounts the single assistant panel on. */
export const ASSISTANT_THREAD_ID = 'assistant';

/**
 * The assistant queue of the isolation slot, the one the API enqueues `assistant:turn` onto.
 *
 * `queuePrefix` is deliberately not set: the slot's own Redis database (`redis://…/<slot>`) already
 * separates stacks, and the API/worker of this run open the queue with BullMQ's default prefix.
 */
function assistantQueue(): Queue {
  return new Queue(AGENT_JOBS_QUEUE, {
    connection: { url: e2eSlot().redisUrl, maxRetriesPerRequest: null },
  });
}

/** A paused assistant queue that a journey has not released (yet). */
export interface AssistantQueueHold {
  release(): Promise<void>;
}

/**
 * Pauses the assistant queue through BullMQ's own API, so a turn the API enqueues from now on stays
 * `queued` in Redis until `release()` resumes the queue for the real worker.
 *
 * The panel only shows its `Cancel` button (and a journey only sees a turn that is still active)
 * while `activeTurn` is `queued` or `running`. On a fast machine the worker finishes a turn almost
 * before a journey can read the intermediate state, so a journey that needs it holds the queue: real
 * queue state in the slot's Redis, never a sleep on the clock.
 *
 * `pause()` returns only once Redis holds the pause and `resume()` moves the waiting jobs back, so
 * nothing here waits on a wall clock. Always release the hold — a `finally` in the journey — because
 * the pause lives in Redis, not in the browser that ends.
 */
export async function holdAssistantQueue(): Promise<AssistantQueueHold> {
  const queue = assistantQueue();
  await queue.pause();

  let released = false;
  return {
    async release() {
      if (released) {
        return;
      }
      released = true;
      try {
        await queue.resume();
      } finally {
        await queue.close();
      }
    },
  };
}

/**
 * Resumes the assistant queue if an earlier run left it paused. A journey that failed between
 * `holdAssistantQueue()` and its `finally` can leave the pause in the slot's Redis, which would stall
 * every later journey in the slot: their turns would never be picked up.
 *
 * Run once before a web e2e suite. It is a no-op on a queue that is not paused, and it never pauses.
 */
export async function resumeStaleAssistantQueue(): Promise<void> {
  const queue = assistantQueue();
  try {
    if (!(await queue.isPaused())) {
      return;
    }
    await queue.resume();
    console.log(`[web-e2e] resumed the assistant queue a previous run left paused`);
  } finally {
    await queue.close();
  }
}

/** The mode key the panel persists in `localStorage` (REQ-ai-support-001 M2). */
export const ASSISTANT_MODE_STORAGE_KEY = 'assistant-mode';

/** Base URL of the API the web app under test talks to. */
export function assistantApiUrl(): string {
  return e2eSlot().apiUrl;
}

// --- HTTP port (seed + read the server's truth) ---------------------------

async function send<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST',
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await request.fetch(`${assistantApiUrl()}${path}`, {
    method,
    ...(data === undefined ? {} : { data }),
  });
  if (!response.ok()) {
    throw new Error(`${method} ${path} failed: ${response.status()} ${await response.text()}`);
  }
  return (await response.json()) as T;
}

/** Creates a channel over the real API, the way the owner's own channel page would. */
export async function createChannel(
  request: APIRequestContext,
  input: { name: string; description: string; niche?: 'finance' | 'custom' },
): Promise<{ id: string; name: string; description: string }> {
  return send(request, 'POST', '/channels', {
    requestId: crypto.randomUUID(),
    name: input.name,
    niche: input.niche ?? 'finance',
    description: input.description,
  });
}

/** Reads a channel's live description, so a journey never trusts the browser alone. */
export async function readDescription(
  request: APIRequestContext,
  channelId: string,
): Promise<string> {
  const channel = await send<{ description: string }>(request, 'GET', `/channels/${channelId}`);
  return channel.description;
}

/** Reads the whole thread the panel is mounted on (messages, turns, proposals). */
export async function readThread(
  request: APIRequestContext,
  threadId = ASSISTANT_THREAD_ID,
): Promise<AssistantThreadDetail> {
  return send<AssistantThreadDetail>(request, 'GET', `/assistant/threads/${threadId}`);
}

/** Reads the open proposals targeting one item, which is what the badge asks the server for. */
export async function readOpenProposals(
  request: APIRequestContext,
  item: Pick<AssistantItemRef, 'kind' | 'id'>,
): Promise<OpenProposalSummary[]> {
  const result = await send<{ proposals: OpenProposalSummary[] }>(
    request,
    'GET',
    `/assistant/proposals/open?itemKind=${item.kind}&itemId=${item.id}`,
  );
  return result.proposals;
}

/** The item ref an item page hands the panel when its Ask Assistant button opens it. */
export function channelItem(channel: { id: string; name: string }): AssistantItemRef {
  return { kind: 'channel', id: channel.id, title: channel.name };
}

/** The most recent turn on a thread, which is the one the panel just ran. */
export function lastTurn(thread: AssistantThreadDetail): AssistantTurn | undefined {
  return thread.turns.at(-1);
}

/** The proposals of one thread that the panel renders as cards. */
export async function readProposals(
  request: APIRequestContext,
  threadId = ASSISTANT_THREAD_ID,
): Promise<Proposal[]> {
  const result = await send<{ proposals: Proposal[] }>(
    request,
    'GET',
    `/assistant/threads/${threadId}/proposals`,
  );
  return result.proposals;
}

/**
 * One proposal by id, so a journey asserts on the proposal its own turn produced rather than on
 * whatever happens to be first in the shared thread's list.
 */
export async function readProposal(
  request: APIRequestContext,
  proposalId: string,
  threadId = ASSISTANT_THREAD_ID,
): Promise<Proposal | undefined> {
  const proposals = await readProposals(request, threadId);
  return proposals.find((proposal) => proposal.id === proposalId);
}

/**
 * Sends one owner message over the same contract procedure the panel calls, so a journey can put
 * the server in a state (an open proposal, a running turn) without spending the browser's one
 * click on it. The turn itself is still the worker's: nothing here fabricates a proposal.
 */
export async function sendMessage(
  request: APIRequestContext,
  input: {
    message: string;
    mode: 'propose' | 'yolo';
    selection?: AssistantItemRef;
    threadId?: string;
  },
): Promise<SendAssistantMessageOutput> {
  const threadId = input.threadId ?? ASSISTANT_THREAD_ID;
  return send<SendAssistantMessageOutput>(
    request,
    'POST',
    `/assistant/threads/${threadId}/messages`,
    {
      threadId,
      message: input.message,
      mode: input.mode,
      ...(input.selection ? { selection: input.selection } : {}),
    },
  );
}

/** Cancels one turn through the procedure the panel's Cancel button calls. */
export async function cancelTurn(
  request: APIRequestContext,
  turnId: string,
): Promise<{ ok: true; turn: AssistantTurn }> {
  return send(request, 'POST', `/assistant/turns/${turnId}/cancel`, { turnId });
}

/**
 * Waits until the thread has no `queued`/`running` turn, so a journey that only needs the turn's
 * outcome never races the worker. It polls the API the panel itself polls after a mutation; it does
 * not sleep on a wall clock and it fails loudly instead of hanging.
 */
export async function awaitSettledTurn(
  request: APIRequestContext,
  threadId = ASSISTANT_THREAD_ID,
): Promise<AssistantThreadDetail> {
  let latest: AssistantThreadDetail | undefined;
  await expect
    .poll(
      async () => {
        latest = await readThread(request, threadId);
        const active = latest.activeTurn;
        return active === null || !['queued', 'running'].includes(active.status);
      },
      { message: 'the assistant turn never reached a terminal status', timeout: 25_000 },
    )
    .toBe(true);
  if (!latest) throw new Error('the assistant thread was never read');
  return latest;
}

/** One turn the panel committed, as its own `sendMessage` answered. */
export interface SentTurn {
  turnId: string;
  runId: string;
  proposalId: string | null;
}

/**
 * Waits for the `sendMessage` the owner's click sends, and returns the turn the server committed.
 *
 * The panel's `Send` does not return a value to the page, so a journey that must assert on *its own*
 * turn cannot infer it from the shared thread: every journey writes to the same thread `assistant`,
 * and a turn another journey left in `queued` would be indicted instead of this one. Starting the
 * wait before the click (so the response can never be missed) and reading `{ turnId, runId,
 * proposalId }` from it scopes every later poll to the turn this journey just created
 * (REQ-ai-support-002 M1). A 404 is impossible here: the response is the committed turn.
 */
export async function sendFromPanel(page: Page, message?: string): Promise<SentTurn> {
  const sent = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === `/assistant/threads/${ASSISTANT_THREAD_ID}/messages`,
  );
  if (message !== undefined) {
    await composer(page).fill(message);
  }
  await sendButton(page).click();
  const response = await sent;
  expect(response.status()).toBe(200);
  return (await response.json()) as SentTurn;
}

/**
 * Waits until the given turn is terminal, then returns the whole thread so a journey can read its
 * own turn and proposal without racing the worker.
 *
 * Polling the turn — not "the thread is idle" — is what makes the shared thread safe: another
 * journey's `queued` turn is never this journey's answer, and the API answers `NOT_FOUND` for a turn
 * it has not committed yet (`REQ-ai-support-014` S2, ai-support-concurrency spec M2), so the poll
 * tolerates that one status instead of failing on it.
 */
export async function awaitSettledTurnById(
  request: APIRequestContext,
  turnId: string,
  threadId = ASSISTANT_THREAD_ID,
): Promise<AssistantThreadDetail> {
  let latest: AssistantThreadDetail | undefined;
  await expect
    .poll(
      async () => {
        latest = await readThread(request, threadId);
        const turn = latest.turns.find((candidate) => candidate.id === turnId);
        return turn !== undefined && !['queued', 'running'].includes(turn.status);
      },
      { message: `turn ${turnId} never reached a terminal status`, timeout: 25_000 },
    )
    .toBe(true);
  if (!latest) throw new Error('the assistant thread was never read');
  return latest;
}

/** The messages one turn produced, owner message first (its own, never the shared thread's). */
export function messagesOfTurn(
  thread: AssistantThreadDetail,
  turnId: string,
): AssistantThreadDetail['messages'] {
  return thread.messages.filter((message) => message.turnId === turnId);
}

/** The turn with this id, or `undefined` when the thread does not hold it. */
export function turnById(thread: AssistantThreadDetail, turnId: string): AssistantTurn | undefined {
  return thread.turns.find((turn) => turn.id === turnId);
}

/** The proposal this turn produced (a YOLO turn's card is minted from its first action). */
export function proposalOfTurn(
  proposals: readonly Proposal[],
  turnId: string,
): Proposal | undefined {
  return proposals.find((proposal) => proposal.turnId === turnId);
}

// --- Panel locators (what the owner sees) --------------------------------

/** The single root-mounted assistant panel (REQ-ai-support-001 N1). */
export function assistantPanel(page: Page): Locator {
  return page.getByRole(UI.assistantPanel.role, { name: UI.assistantPanel.name });
}

/** The `Ask assistant` button of the item page the owner is on. */
export function askAssistantButton(page: Page): Locator {
  return page.getByRole(UI.askAssistantButton.role, {
    name: UI.askAssistantButton.name,
    exact: true,
  });
}

/** The panel's `Propose` mode button. */
export function proposeModeButton(page: Page): Locator {
  return assistantPanel(page)
    .getByRole(UI.assistantModeGroup.role, { name: UI.assistantModeGroup.name })
    .getByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name, exact: true });
}

/** The panel's `YOLO` mode button. */
export function yoloModeButton(page: Page): Locator {
  return assistantPanel(page)
    .getByRole(UI.assistantModeGroup.role, { name: UI.assistantModeGroup.name })
    .getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name, exact: true });
}

/** The panel's message composer. */
export function composer(page: Page): Locator {
  return assistantPanel(page).getByRole(UI.assistantComposer.role, {
    name: UI.assistantComposer.name,
  });
}

/** The panel's `Send` button. */
export function sendButton(page: Page): Locator {
  return assistantPanel(page).getByRole(UI.assistantSendButton.role, {
    name: UI.assistantSendButton.name,
    exact: true,
  });
}

/** The panel's `Cancel` button, shown only while a turn is streaming. */
export function cancelButton(page: Page): Locator {
  return assistantPanel(page).getByRole(UI.assistantCancelButton.role, {
    name: UI.assistantCancelButton.name,
    exact: true,
  });
}

/** The panel's close button. */
export function closeAssistantButton(page: Page): Locator {
  return assistantPanel(page).getByRole(UI.assistantCloseButton.role, {
    name: UI.assistantCloseButton.name,
    exact: true,
  });
}

/** The `Proposed change` badge rendered on an item that has an open proposal. */
export function proposedBadge(page: Page): Locator {
  return page.getByTestId(TID.proposedBadge);
}

/** One proposal card in the panel, matched by its heading. */
export function proposalCard(page: Page, heading: string | RegExp): Locator {
  return page
    .getByRole(UI.proposalCardRegion.role, { name: UI.proposalCardRegion.name })
    .filter({ has: page.getByRole('heading', { name: heading }) });
}

/**
 * One proposal card, identified by the request it answers.
 *
 * Every journey writes to the same thread `assistant`, so the panel legitimately renders the cards
 * of earlier journeys too. The thread's proposals are rendered oldest first, so this journey's own
 * card — the one its turn just created — is the last match. The request text still has to match, so
 * a card for another item's identical sentence is never picked over this journey's newest one.
 */
export function proposalCardFor(page: Page, summary: string): Locator {
  return page
    .getByRole(UI.proposalCardRegion.role, { name: UI.proposalCardRegion.name })
    .filter({ has: page.getByTestId(TID.proposalUnderstoodSummary).filter({ hasText: summary }) })
    .last();
}

/** The `Apply (n)` button of one proposal card. */
export function applyButton(card: Locator): Locator {
  return card.getByRole('button', { name: /^Apply \(/ });
}

/** The `Discard` button of one proposal card. */
export function discardButton(card: Locator): Locator {
  return card.getByRole(UI.proposalDiscardButton.role, {
    name: UI.proposalDiscardButton.name,
    exact: true,
  });
}

/** Every `Undo` button inside one proposal card. */
export function undoButtons(card: Locator): Locator {
  return card.getByRole(UI.proposalUndoButton.role, {
    name: UI.proposalUndoButton.name,
    exact: true,
  });
}

/**
 * The `What it understood it was asked` block that sits beside one assistant reply or proposal.
 * Scoped to its container so a journey proves the text is beside *that* output, not merely present.
 */
export function understoodBlock(container: Locator): Locator {
  return container.getByText('What it understood it was asked', { exact: true });
}

/** The exact summary text of one `What it understood it was asked` block. */
export function understoodSummary(container: Locator): Locator {
  return container
    .getByTestId(TID.assistantUnderstoodSummary)
    .or(container.getByTestId(TID.proposalUnderstoodSummary));
}

/** The assistant reply that carries one exact text. */
export function assistantReply(page: Page, text: string | RegExp): Locator {
  return assistantPanel(page).getByTestId(TID.assistantMessage).filter({ hasText: text });
}

/**
 * The assistant reply the panel renders for one exact `Understood: …` text.
 *
 * The panel renders the whole shared thread's history, so a journey that ran an identical request
 * earlier in the suite has an earlier reply with the same sentence. The reply this journey's turn
 * just appended is the newest one, so the assertion reads that one and still requires its exact
 * text (`REQ-ai-support-002` M1, M4). Nothing about the text itself is loosened.
 */
export function assistantReplyOf(page: Page, summary: string): Locator {
  return assistantPanel(page)
    .getByTestId(TID.assistantMessage)
    .filter({ hasText: `Understood: ${summary}` })
    .last();
}

/**
 * Opens the assistant from the item page the owner is on and waits for the shared panel.
 *
 * This is the journey's setup step for every test plan journey: click the item's Ask Assistant
 * button, then the panel is open with that item selected and the optional request prefilled.
 */
export async function openAssistantFromItem(page: Page, request?: string): Promise<Locator> {
  const ask = askAssistantButton(page);
  await expect(ask).toBeVisible();
  await ask.click();
  const panel = assistantPanel(page);
  await expect(panel).toBeVisible();
  if (request !== undefined) {
    await expect(composer(page)).toHaveValue(request);
  }
  return panel;
}

/** Reopens the panel from a `Proposed change` badge's `Open in assistant` action. */
export async function openInAssistantFromBadge(page: Page): Promise<void> {
  await proposedBadge(page)
    .getByRole(UI.openInAssistantButton.role, { name: UI.openInAssistantButton.name })
    .click();
  await expect(assistantPanel(page)).toBeVisible();
}

// --- The single oRPC WebSocket the live reply must stream over --------------

/** One RPC call the browser sent over the assistant WebSocket, as the wire carried it. */
export interface AssistantStreamCall {
  /** The oRPC procedure path, e.g. `assistant.stream`. */
  path: string;
  /** The decoded input, so a reconnect is proven by its `afterSeq`. */
  input: Record<string, unknown>;
}

/**
 * Records every WebSocket the page opens and every `assistant.stream` call it sends, so a journey
 * can assert that the live reply really travels over the single oRPC WebSocket stack
 * (REQ-ai-support-002 M2, N1) and that a reconnect resumes from the last applied `seq` (N2).
 *
 * It observes the production client's traffic; it never stands in for the server.
 */
export interface AssistantWebSocketRecorder {
  /** URLs the page opened, in order. */
  readonly sockets: string[];
  /** `assistant.stream` calls the page sent, in order, across every connection. */
  readonly calls: AssistantStreamCall[];
  /** The `seq` of every stream event handed to the page; a dropped client can resume from these. */
  readonly deliveredSeqs: number[];
  /**
   * Closes the browser side of the open assistant socket once, the way a lost connection does, so
   * the client has to reconnect. Resolves only after the routed socket really closed.
   */
  dropConnection(): Promise<void>;
}

/**
 * Extracts the `assistant.stream` inputs out of the JSON-RPC frames a page sent.
 *
 * oRPC's WebSocket frames carry the procedure path at `p.u` (`/assistant/stream`) and the decoded
 * input at `p.b.json`; a request batch is an array of the same frames. The shape is read from the
 * wire, so a frame this journey does not send contributes nothing instead of a false match.
 */
function streamCallsIn(payload: string): AssistantStreamCall[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return [];
  }
  const calls: AssistantStreamCall[] = [];
  const visit = (frame: unknown): void => {
    if (Array.isArray(frame)) {
      for (const entry of frame) visit(entry);
      return;
    }
    if (frame === null || typeof frame !== 'object') return;
    const record = frame as {
      u?: unknown;
      method?: unknown;
      p?: { u?: unknown; b?: { json?: unknown } };
      params?: unknown;
    };
    // The procedure path: `p.u` on oRPC's own frames, `method` on a plain JSON-RPC frame.
    const path = typeof record.p?.u === 'string' ? record.p.u : record.u;
    const method = typeof record.method === 'string' ? record.method : path;
    if (typeof method !== 'string') return;
    if (!method.endsWith('/assistant/stream')) return;
    const wireInput = record.p?.b?.json;
    const params = record.params;
    const input =
      wireInput !== null && typeof wireInput === 'object'
        ? (wireInput as Record<string, unknown>)
        : params !== null && typeof params === 'object'
          ? ((params as { input?: Record<string, unknown> }).input ??
            (params as Record<string, unknown>))
          : {};
    // Normalized to the contract's own procedure path (`assistant.stream`), so a journey asserts on
    // the procedure rather than on whichever wire spelling the transport happened to use.
    calls.push({ path: 'assistant.stream', input });
  };
  visit(parsed);
  return calls;
}

/**
 * Routes the assistant WebSocket so the journey can both observe the real traffic and drop the
 * connection deterministically. The route keeps the production server connection
 * (`connectToServer()`), so every event still comes from the API; `dropConnection()` then closes
 * only the browser side, which is exactly what a lost connection looks like to the panel.
 */
export async function recordAssistantWebSocket(page: Page): Promise<AssistantWebSocketRecorder> {
  const sockets: string[] = [];
  const calls: AssistantStreamCall[] = [];
  const deliveredSeqs: number[] = [];
  const routes: WebSocketRoute[] = [];

  // The page also opens Vite's own HMR socket in dev. That is the dev server, not an application
  // transport, so it is excluded by origin: every socket this recorder keeps is one the app itself
  // opened, and `every(url => url.endsWith('/ws'))` still proves there is no second app stack (N1).
  const webOrigin = new URL(e2eSlot().webUrl).host;
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).host === webOrigin) return;
    sockets.push(socket.url());
  });

  await page.routeWebSocket(
    (url) => url.pathname === '/ws',
    (route) => {
      routes.push(route);
      const server = route.connectToServer();
      route.onMessage((message) => {
        if (typeof message === 'string') calls.push(...streamCallsIn(message));
        server.send(message);
      });
      server.onMessage((message) => {
        route.send(message);
        const frame = typeof message === 'string' ? message : message.toString('utf8');
        for (const [, seq] of frame.matchAll(/"seq":(\d+)/g)) deliveredSeqs.push(Number(seq));
      });
      route.onClose((code, reason) => {
        // The page lost its connection: close the server side too, so the next connection is new.
        void server.close({ code, reason }).catch(() => undefined);
      });
    },
  );

  return {
    sockets,
    calls,
    deliveredSeqs,
    async dropConnection() {
      const open = routes.at(-1);
      if (!open) {
        throw new Error('the page never opened the assistant WebSocket, so it cannot be dropped');
      }
      await open.close({ code: 1012, reason: 'e2e dropped connection' });
    },
  };
}
