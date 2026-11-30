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
        `Video worker module not implemented yet (${baseWithoutExt}.ts): ${(err as Error).message}`,
        { cause: err },
      );
    }
  }
}

export interface EpisodeProductionStoreInstance {
  markStepRunning(input: Record<string, unknown>): Promise<unknown>;
  saveOutput(input: Record<string, unknown>): Promise<unknown>;
  saveCuts(input: Record<string, unknown>): Promise<unknown>;
  updateCutMove(input: Record<string, unknown>): Promise<unknown>;
  markHeld(input: Record<string, unknown>): Promise<unknown>;
  markDone(input: Record<string, unknown>): Promise<unknown>;
  markFailed(input: Record<string, unknown>): Promise<unknown>;
  sweepDead(input: Record<string, unknown>): Promise<boolean>;
  admitWaiting?(input: Record<string, unknown>): Promise<unknown>;
}

export interface WorkerVideoModules {
  EpisodeProductionStore: new (pool: pg.Pool) => EpisodeProductionStoreInstance;
  handleEpisodeProductionJob: (deps: Record<string, unknown>, job: Record<string, unknown>) => Promise<void>;
  failAbandonedEpisodeRun: (
    deps: Record<string, unknown>,
    jobData: Record<string, unknown>,
    reason: string,
  ) => Promise<void>;
  handleEpisodeAdmitJob: (deps: Record<string, unknown>) => Promise<{ admitted: string[] }>;
  handleEpisodeSweepJob: (deps: Record<string, unknown>) => Promise<{ swept: string[] }>;
  FakeTts: new (options?: { mediaDir?: string }) => {
    synthesize(input: {
      episodeId: string;
      chapterOrder: number;
      spokenText: string;
      voice?: string;
    }): Promise<{
      audioRef: string | null;
      durationSec: number;
      words: Array<{ text: string; startSec: number; endSec: number }>;
    }>;
  };
  FakeRenderer: new (options?: { mediaDir?: string }) => {
    renderDraft(
      props: Record<string, unknown>,
      outPath: string,
    ): Promise<{ path: string; durationSec: number; renderedAt: string }>;
  };
}

export async function loadWorkerVideoModules(): Promise<WorkerVideoModules> {
  const [storeMod, handlerMod, admitMod, sweepMod] = await Promise.all([
    importOptional<{ EpisodeProductionStore: WorkerVideoModules['EpisodeProductionStore'] }>(
      '../episode-production-store',
    ),
    importOptional<{
      handleEpisodeProductionJob: WorkerVideoModules['handleEpisodeProductionJob'];
      failAbandonedEpisodeRun: WorkerVideoModules['failAbandonedEpisodeRun'];
    }>('../episode-production-handler'),
    importOptional<{ handleEpisodeAdmitJob: WorkerVideoModules['handleEpisodeAdmitJob'] }>(
      '../episode-admission',
    ),
    importOptional<{ handleEpisodeSweepJob: WorkerVideoModules['handleEpisodeSweepJob'] }>(
      '../episode-sweeper',
    ),
  ]);
  const domainMod = (await import('@aio/domain-agent')) as unknown as {
    FakeTts?: WorkerVideoModules['FakeTts'];
    FakeRenderer?: WorkerVideoModules['FakeRenderer'];
  };
  if (!domainMod.FakeTts || !domainMod.FakeRenderer) {
    throw new Error('Video domain-agent adapters (FakeTts, FakeRenderer) not implemented yet');
  }
  return {
    EpisodeProductionStore: storeMod.EpisodeProductionStore,
    handleEpisodeProductionJob: handlerMod.handleEpisodeProductionJob,
    failAbandonedEpisodeRun: handlerMod.failAbandonedEpisodeRun,
    handleEpisodeAdmitJob: admitMod.handleEpisodeAdmitJob,
    handleEpisodeSweepJob: sweepMod.handleEpisodeSweepJob,
    FakeTts: domainMod.FakeTts,
    FakeRenderer: domainMod.FakeRenderer,
  };
}

export async function loadDomainAgentVideoModules(): Promise<Record<string, unknown>> {
  const mod = (await import('@aio/domain-agent')) as unknown as Record<string, unknown>;
  if (!mod.buildEpisodeProductionGraph) {
    throw new Error('Video domain-agent graph (buildEpisodeProductionGraph) not implemented yet');
  }
  return mod;
}

export async function loadVideoPackage(): Promise<Record<string, unknown>> {
  const pkgName = '@aio/video';
  try {
    return (await import(/* @vite-ignore */ pkgName)) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Package @aio/video not implemented yet: ${(err as Error).message}`, {
      cause: err,
    });
  }
}

export async function seedVideoBaseInPg(
  pool: pg.Pool,
  options: {
    channelId?: string;
    seriesId?: string;
    episodeId?: string;
    runId?: string;
    threadId?: string;
    episodeStatus?: string;
    runStatus?: string;
    currentStep?: string | null;
    failedTask?: string | null;
    failedError?: string | null;
    lastStepTask?: string;
    lastEventAgeMs?: number;
    seedSteps?: boolean;
    seedOutputs?: Array<{
      id: string;
      outputTypeId: string;
      step: string;
      kind: string;
      name: string;
      approver: 'agent' | 'owner';
      status: string;
      approvedBy?: string | null;
      content?: unknown;
    }>;
  } = {},
): Promise<{ channelId: string; seriesId: string; episodeId: string; runId: string }> {
  const channelId = options.channelId ?? 'ch_vid_1';
  const seriesId = options.seriesId ?? 'se_vid_1';
  const episodeId = options.episodeId ?? 'ep_vid_1';
  const runId = options.runId ?? 'run_vid_1';
  const threadId = options.threadId ?? runId;
  const episodeStatus = options.episodeStatus ?? 'producing';
  const runStatus = options.runStatus ?? 'running';

  await pool.query(
    `INSERT INTO channels (id, name, niche)
     VALUES ($1, 'Macro Watch', 'finance')
     ON CONFLICT (id) DO NOTHING`,
    [channelId],
  );
  await pool.query(
    `INSERT INTO series (id, channel_id, title, plan_status)
     VALUES ($1, $2, 'Credit Cycles', 'approved')
     ON CONFLICT (id) DO NOTHING`,
    [seriesId, channelId],
  );
  await pool.query(
    `INSERT INTO runs (id, status, prompt)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
    [runId, runStatus, `episode-production:${episodeId}`],
  );
  await pool.query(
    `INSERT INTO episodes (
       id, series_id, channel_id, "order", title, question, pitch, status,
       active_run_id, thread_id, current_step, failed_task, failed_error, requested_at
     )
     VALUES ($1, $2, $3, 1, 'The 2008 Liquidity Freeze', 'Why did repo markets freeze?', 'Trace the collateral chain.', $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status,
       active_run_id = EXCLUDED.active_run_id,
       thread_id = EXCLUDED.thread_id,
       current_step = EXCLUDED.current_step,
       failed_task = EXCLUDED.failed_task,
       failed_error = EXCLUDED.failed_error`,
    [
      episodeId,
      seriesId,
      channelId,
      episodeStatus,
      runId,
      threadId,
      options.currentStep ?? 'investigation',
      options.failedTask ?? null,
      options.failedError ?? null,
    ],
  );

  if (options.seedSteps !== false) {
    for (const step of ['investigation', 'script', 'material', 'assembly']) {
      const state =
        step === (options.currentStep ?? 'investigation')
          ? episodeStatus === 'held'
            ? 'held'
            : episodeStatus === 'failed'
              ? 'failed'
              : episodeStatus === 'done'
                ? 'done'
                : 'running'
          : 'waiting';
      await pool.query(
        `INSERT INTO episode_steps (episode_id, step, state, round)
         VALUES ($1, $2, $3, 0)
         ON CONFLICT (episode_id, step) DO UPDATE SET state = EXCLUDED.state`,
        [episodeId, step, state],
      );
    }
  }

  for (const out of options.seedOutputs ?? []) {
    await pool.query(
      `INSERT INTO episode_outputs (
         id, episode_id, output_type_id, step, kind, name, approver, status, approved_by, content
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, approved_by = EXCLUDED.approved_by, content = EXCLUDED.content`,
      [
        out.id,
        episodeId,
        out.outputTypeId,
        out.step,
        out.kind,
        out.name,
        out.approver,
        out.status,
        out.approvedBy ?? null,
        JSON.stringify(out.content ?? {}),
      ],
    );
  }

  const ts = options.lastEventAgeMs
    ? new Date(Date.now() - options.lastEventAgeMs).toISOString()
    : new Date().toISOString();
  await pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
     VALUES ($1, 1, 'queued', $2::jsonb, 'trace_seed', $3)
     ON CONFLICT (run_id, seq) DO NOTHING`,
    [
      runId,
      JSON.stringify({
        startInput: {
          episodeId,
          seriesId,
          channelId,
          fromStep: 'investigation',
          notes: null,
          episodeIdea: {
            title: 'The 2008 Liquidity Freeze',
            question: 'Why did repo markets freeze?',
            pitch: 'Trace the collateral chain.',
          },
          channelBrief: 'Finance channel brief',
          outputPlan: { types: [] },
          maxRounds: 3,
        },
      }),
      ts,
    ],
  );
  if (options.lastStepTask) {
    await pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
       VALUES ($1, 2, 'step', $2::jsonb, 'trace_seed', $3)
       ON CONFLICT (run_id, seq) DO NOTHING`,
      [runId, JSON.stringify({ taskName: options.lastStepTask }), ts],
    );
  }

  return { channelId, seriesId, episodeId, runId };
}
