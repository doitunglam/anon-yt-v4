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

export interface WorkerVideoModules {
  EpisodeProductionStore: new (pool: pg.Pool) => Record<string, (...args: unknown[]) => Promise<unknown>>;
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
    episodeStatus?: string;
    runStatus?: string;
    lastStepTask?: string;
    lastEventAgeMs?: number;
  } = {},
): Promise<{ channelId: string; seriesId: string; episodeId: string; runId: string }> {
  const channelId = options.channelId ?? 'ch_vid_1';
  const seriesId = options.seriesId ?? 'se_vid_1';
  const episodeId = options.episodeId ?? 'ep_vid_1';
  const runId = options.runId ?? 'run_vid_1';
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
     VALUES ($1, $2, 'episode-production:test')
     ON CONFLICT (id) DO NOTHING`,
    [runId, runStatus],
  );
  await pool.query(
    `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
     VALUES ($1, $2, $3, 1, 'The 2008 Liquidity Freeze', 'Why did repo markets freeze?', 'Trace the collateral chain.', $4)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
    [episodeId, seriesId, channelId, episodeStatus],
  );

  const ts = options.lastEventAgeMs
    ? new Date(Date.now() - options.lastEventAgeMs).toISOString()
    : new Date().toISOString();
  await pool.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
     VALUES ($1, 1, 'queued', '{}'::jsonb, 'trace_seed', $2)
     ON CONFLICT (run_id, seq) DO NOTHING`,
    [runId, ts],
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
