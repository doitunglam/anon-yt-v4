import type { APIRequestContext, Locator, Page, WebSocketRoute } from '@playwright/test';
import type {
  AssistantItemRef,
  AssistantThreadDetail,
  AssistantTurn,
  OpenProposalSummary,
  Proposal,
  SendAssistantMessageOutput,
} from '@aio/contract';
import { expect } from './fixtures.js';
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

// --- Panel locators (what the owner sees) --------------------------------

/** The single root-mounted assistant panel (REQ-ai-support-001 N1). */
export function assistantPanel(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Assistant' });
}

/** The `Ask Assistant` button of the item page the owner is on. */
export function askAssistantButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Ask Assistant', exact: true });
}

/** The panel's `Propose` mode button. */
export function proposeModeButton(page: Page): Locator {
  return assistantPanel(page)
    .getByRole('group', { name: 'Assistant mode' })
    .getByRole('button', { name: 'Propose', exact: true });
}

/** The panel's `YOLO` mode button. */
export function yoloModeButton(page: Page): Locator {
  return assistantPanel(page)
    .getByRole('group', { name: 'Assistant mode' })
    .getByRole('button', { name: 'YOLO', exact: true });
}

/** The panel's message composer. */
export function composer(page: Page): Locator {
  return assistantPanel(page).getByRole('textbox', { name: 'Message to the assistant' });
}

/** The panel's `Send` button. */
export function sendButton(page: Page): Locator {
  return assistantPanel(page).getByRole('button', { name: 'Send', exact: true });
}

/** The panel's `Cancel` button, shown only while a turn is streaming. */
export function cancelButton(page: Page): Locator {
  return assistantPanel(page).getByRole('button', { name: 'Cancel', exact: true });
}

/** The panel's close button. */
export function closeAssistantButton(page: Page): Locator {
  return assistantPanel(page).getByRole('button', { name: 'Close assistant', exact: true });
}

/** The `Proposed change` badge rendered on an item that has an open proposal. */
export function proposedBadge(page: Page): Locator {
  return page.locator('.proposed-badge');
}

/** One proposal card in the panel, matched by its heading. */
export function proposalCard(page: Page, heading: string | RegExp): Locator {
  return page
    .getByRole('region', { name: 'Proposed changes' })
    .filter({ has: page.getByRole('heading', { name: heading }) });
}

/** The `Apply (n)` button of one proposal card. */
export function applyButton(card: Locator): Locator {
  return card.getByRole('button', { name: /^Apply \(/ });
}

/** The `Discard` button of one proposal card. */
export function discardButton(card: Locator): Locator {
  return card.getByRole('button', { name: 'Discard', exact: true });
}

/** Every `Undo` button inside one proposal card. */
export function undoButtons(card: Locator): Locator {
  return card.getByRole('button', { name: 'Undo', exact: true });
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
  return container.locator('.assistant-panel__understood-summary, .proposal-card__understood-summary');
}

/** The assistant reply that carries one exact text. */
export function assistantReply(page: Page, text: string | RegExp): Locator {
  return assistantPanel(page)
    .locator('.assistant-panel__message--assistant')
    .filter({ hasText: text });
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
  await proposedBadge(page).getByRole('button', { name: 'Open in assistant' }).click();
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
  /**
   * Closes the browser side of the open assistant socket once, the way a lost connection does, so
   * the client has to reconnect. Resolves only after the routed socket really closed.
   */
  dropConnection(): Promise<void>;
}

/** Extracts the `assistant.stream` inputs out of the JSON-RPC frames a page sent. */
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
    const record = frame as { method?: unknown; params?: unknown };
    const params = record.params;
    if (typeof record.method !== 'string') return;
    // oRPC sends the procedure path as `method`; a request batch wraps the same shape.
    if (!record.method.endsWith('assistant.stream')) return;
    calls.push({
      path: record.method,
      input:
        params !== null && typeof params === 'object'
          ? ((params as { input?: Record<string, unknown> }).input ??
            (params as Record<string, unknown>))
          : {},
    });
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
  const routes: WebSocketRoute[] = [];

  page.on('websocket', (socket) => {
    sockets.push(socket.url());
  });

  await page.routeWebSocket(/\/ws(\?|$)/, (route) => {
    routes.push(route);
    const server = route.connectToServer();
    route.onMessage((message) => {
      if (typeof message === 'string') calls.push(...streamCallsIn(message));
      server.send(message);
    });
    route.onClose((code, reason) => {
      // The page lost its connection: close the server side too, so the next connection is new.
      void server.close({ code, reason }).catch(() => undefined);
    });
  });

  return {
    sockets,
    calls,
    async dropConnection() {
      const open = routes.at(-1);
      if (!open) {
        throw new Error('the page never opened the assistant WebSocket, so it cannot be dropped');
      }
      await open.close({ code: 1012, reason: 'e2e dropped connection' });
    },
  };
}
