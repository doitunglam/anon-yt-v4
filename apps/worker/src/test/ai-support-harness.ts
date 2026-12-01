import type pg from 'pg';

async function importOptional<T>(baseWithoutExt: string): Promise<T> {
  const jsUrl = new URL(`${baseWithoutExt}.js`, import.meta.url).href;
  try {
    return (await import(/* @vite-ignore */ jsUrl)) as T;
  } catch {
    const tsUrl = new URL(`${baseWithoutExt}.ts`, import.meta.url).href;
    try {
      return (await import(/* @vite-ignore */ tsUrl)) as T;
    } catch (err) {
      throw new Error(
        `AI Support worker module not implemented yet (${baseWithoutExt}.ts): ${(err as Error).message}`,
        { cause: err },
      );
    }
  }
}

export interface AssistantTurnStoreLike {
  markTurnRunning(input: { turnId: string; runId: string }): Promise<void>;
  appendMessage(input: {
    threadId: string;
    turnId: string;
    runId: string;
    content: string;
    understoodRequest: Record<string, unknown>;
  }): Promise<void>;
  recordProposalAction(input: Record<string, unknown>): Promise<void>;
  markTurnCompleted(input: {
    turnId: string;
    runId: string;
    replyText: string;
    understoodRequest: Record<string, unknown>;
  }): Promise<{ event: Record<string, unknown> } | void>;
  markTurnFailed(input: {
    turnId: string;
    runId: string;
    error: string;
  }): Promise<{ event: Record<string, unknown> } | void>;
  failAbandonedTurn(input: {
    turnId: string;
    runId: string;
    reason: string;
  }): Promise<{ failedEvent: Record<string, unknown> | null } | void>;
}

export interface WorkerAssistantModules {
  /**
   * The real store. `publish` is a required constructor dependency: a store wired without one would
   * commit every write and drop every stream event, so the type (and the store itself) refuse it.
   * A test that only cares about the writes passes an explicit no-op.
   */
  AssistantTurnStore: new (
    pool: pg.Pool,
    publish: (event: { type?: string; runId?: string }) => Promise<void>,
  ) => AssistantTurnStoreLike;
  handleAssistantTurnJob: (
    deps: Record<string, unknown>,
    job: Record<string, unknown>,
  ) => Promise<void>;
  failAbandonedTurn: (
    deps: Record<string, unknown>,
    jobData: Record<string, unknown>,
    reason: string,
  ) => Promise<void>;
  FakeAssistantModel: new (options?: Record<string, unknown>) => {
    generate(
      input: Record<string, unknown>,
      options?: { signal?: AbortSignal },
    ): Promise<Record<string, unknown>>;
  };
  CallBuilder: {
    compose(
      contract: {
        role: string;
        contractVersion: string;
        allowedBlocks: string[];
        maxSteps?: number;
      },
      blocks: Record<string, { tier: 'stable' | 'entity' | 'turn'; content: string }>,
    ): {
      systemPrefix: string;
      userMessage: string;
      manifest: {
        role: string;
        contractVersion: string;
        blocks: string[];
        systemChars: number;
        userChars: number;
      };
    };
  };
  buildAssistantTurnGraph: (deps: Record<string, unknown>) => {
    invoke(
      input: Record<string, unknown>,
      config?: Record<string, unknown>,
    ): Promise<Record<string, unknown>>;
  };
  InMemoryAgentSessionPort: new () => {
    saveCheckpoint(input: {
      itemKind: string;
      itemId: string;
      stage: string;
      summary: string;
    }): Promise<void>;
    askAgent(input: {
      itemKind: string;
      itemId: string;
      targetStage: string;
      question: string;
    }): Promise<{ answer: string; targetStage: string }>;
    activeLeases(): number;
  };
}

export async function loadWorkerAssistantModules(): Promise<WorkerAssistantModules> {
  const [storeMod, handlerMod] = await Promise.all([
    importOptional<{ AssistantTurnStore: WorkerAssistantModules['AssistantTurnStore'] }>(
      '../assistant-turn-store',
    ),
    importOptional<{
      handleAssistantTurnJob: WorkerAssistantModules['handleAssistantTurnJob'];
      failAbandonedTurn: WorkerAssistantModules['failAbandonedTurn'];
    }>('../assistant-turn-handler'),
  ]);

  const domainMod =
    (await import('@aio/domain-agent')) as unknown as Partial<WorkerAssistantModules>;
  if (
    !domainMod.FakeAssistantModel ||
    !domainMod.CallBuilder ||
    !domainMod.buildAssistantTurnGraph ||
    !domainMod.InMemoryAgentSessionPort
  ) {
    throw new Error(
      'AI Support domain-agent exports (FakeAssistantModel, CallBuilder, buildAssistantTurnGraph, InMemoryAgentSessionPort) not implemented yet',
    );
  }

  return {
    AssistantTurnStore: storeMod.AssistantTurnStore,
    handleAssistantTurnJob: handlerMod.handleAssistantTurnJob,
    failAbandonedTurn: handlerMod.failAbandonedTurn,
    FakeAssistantModel: domainMod.FakeAssistantModel,
    CallBuilder: domainMod.CallBuilder,
    buildAssistantTurnGraph: domainMod.buildAssistantTurnGraph,
    InMemoryAgentSessionPort: domainMod.InMemoryAgentSessionPort,
  };
}

export async function seedAssistantBaseInPg(
  pool: pg.Pool,
  opts: {
    threadId?: string;
    turnId?: string;
    runId?: string;
    proposalId?: string;
    turnStatus?: string;
    runStatus?: string;
    proposalStatus?: string;
  } = {},
): Promise<{ threadId: string; turnId: string; runId: string; proposalId: string }> {
  const threadId = opts.threadId ?? 'thr_w_1';
  const turnId = opts.turnId ?? 'turn_w_1';
  const runId = opts.runId ?? 'run_w_1';
  const proposalId = opts.proposalId ?? 'prop_w_1';
  const turnStatus = opts.turnStatus ?? 'running';
  const runStatus = opts.runStatus ?? 'running';
  const proposalStatus = opts.proposalStatus ?? 'open';

  await pool.query(
    `INSERT INTO runs (id, status, prompt)
     VALUES ($1, $2, 'assistant turn')
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
    [runId, runStatus],
  );
  await pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
     VALUES ($1, 1, 'queued', $2::jsonb, $3)
     ON CONFLICT (run_id, seq) DO NOTHING`,
    [runId, JSON.stringify({ type: 'queued', runId, seq: 1 }), `trace_${runId}`],
  );
  if (runStatus === 'running' || runStatus === 'completed' || runStatus === 'failed' || runStatus === 'cancelled') {
    await pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 2, 'running', $2::jsonb, $3)
       ON CONFLICT (run_id, seq) DO NOTHING`,
      [runId, JSON.stringify({ type: 'running', runId, seq: 2 }), `trace_${runId}`],
    );
  }
  if (runStatus === 'completed' || runStatus === 'failed' || runStatus === 'cancelled') {
    await pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 3, $2, $3::jsonb, $4)
       ON CONFLICT (run_id, seq) DO NOTHING`,
      [
        runId,
        runStatus,
        JSON.stringify({ type: runStatus, runId, seq: 3 }),
        `trace_${runId}`,
      ],
    );
  }
  await pool.query(
    `INSERT INTO assistant_threads (id)
     VALUES ($1)
     ON CONFLICT (id) DO NOTHING`,
    [threadId],
  );
  await pool.query(
    `INSERT INTO assistant_turns (id, thread_id, run_id, mode, status, user_message, proposal_id)
     VALUES ($1, $2, $3, 'propose', $4, 'Update channel', $5)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
    [turnId, threadId, runId, turnStatus, proposalId],
  );
  await pool.query(
    `INSERT INTO assistant_proposals (id, thread_id, turn_id, mode, status, understood_request)
     VALUES ($1, $2, $3, 'propose', $4, $5::jsonb)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
    [
      proposalId,
      threadId,
      turnId,
      proposalStatus,
      JSON.stringify({ summary: 'Update channel', intent: 'channel.update', mode: 'propose' }),
    ],
  );

  return { threadId, turnId, runId, proposalId };
}
