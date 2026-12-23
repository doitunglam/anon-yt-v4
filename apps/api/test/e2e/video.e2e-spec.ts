import type { ChannelDetail, EpisodeDetail } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  advanceClock,
  createChannel,
  getChannel,
  http,
  savePlan,
  type OrpcErrorBody,
} from '../support/channel-api.js';
import { createSeries, getSeries } from '../support/series-api.js';
import {
  cancelEpisode,
  removeEpisodeAdmit,
  countMoveUses,
  createVideoFixture,
  cutsOfEpisode,
  episodeRow,
  episodeRuns,
  eventTypes,
  getComposition,
  getEpisode,
  getProductionSettings,
  listEpisodeJobs,
  produceEpisode,
  retryEpisode,
  runStatus,
  seedEpisode,
  seedMoveUse,
  stepRows,
  storedStartInput,
  updateProductionSettings,
  approveOutput,
  type VideoFixture,
} from '../support/video-api.js';

/**
 * Every episode job the queue holds right now.
 *
 * Every Video route enqueues the ONE `episode:admit` job (its id is the constant
 * `episode-admit`), and nothing consumes the queue during an API e2e run, so a case clears it,
 * acts, and reads it back. This file is the only Video suite that does so, and Vitest runs the
 * tests of one file in order, so the window belongs to the case that opened it.
 */
async function episodeJobs(e2e: ApiE2eApp) {
  return listEpisodeJobs(e2e);
}

/** A plan type as `PUT /channels/{id}/output-plan` takes it (the stored id kept). */
function planWithout(channel: ChannelDetail, name: string) {
  return channel.outputPlan.types.filter((type) => type.name !== name).map((type) => ({ ...type }));
}

function issuesOf(body: OrpcErrorBody): Array<{ path?: Array<string | number>; message: string }> {
  return body.data?.issues ?? [];
}

/** The four step views an episode reports, as `[step, state, round, outputs]` tuples. */
function stepSummary(episode: EpisodeDetail) {
  return episode.steps.map((step) => [
    step.step,
    step.state,
    step.round,
    step.outputs.map((output) => [output.name, output.status]),
  ]);
}

const UNCHANGED_ROUNDS = {
  seriesPlanReviewRounds: 3,
  playbookMoveReviewRounds: 3,
  episodeReviewRounds: 3,
};

describe('episodes HTTP API', () => {
  let e2e: ApiE2eApp;
  /** The rework cases' shared channel and series; every case still seeds its own episode. */
  let reworkFixture: VideoFixture;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
    reworkFixture = await createVideoFixture(e2e, {
      channelName: 'Rework',
      seriesTitle: 'Rework Series',
    });
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-video-001.S1][REQ-video-002.S1] GET /episodes/{id} returns the full detail with scoped outputs, cuts and linePosition', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Episode Detail',
      seriesTitle: 'Episode Detail Series',
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_detail_1',
      status: 'waiting',
      order: 1,
      requestedAt: new Date('2026-03-01T00:00:00.000Z'),
      steps: [
        { step: 'investigation', state: 'done', round: 0 },
        { step: 'script', state: 'done', round: 1 },
        { step: 'material', state: 'waiting', round: 0 },
        { step: 'assembly', state: 'waiting', round: 0 },
      ],
      outputs: [
        {
          id: 'out_detail_a_research',
          step: 'investigation',
          kind: 'fact-sheet',
          name: 'Research',
          approver: 'owner',
          status: 'approved',
          approvedBy: 'owner',
          note: 'Verified against the 10-K',
        },
        {
          id: 'out_detail_b_clippings',
          step: 'investigation',
          kind: 'clippings',
          name: 'Clippings',
          approver: 'agent',
          status: 'skipped',
          note: 'Not built in Stage 4',
        },
      ],
      cuts: [{ id: 'cut_detail_1', startSec: 0, endSec: 1.2, status: 'planned' }],
    });
    // A second waiting episode asked later, so `ep_detail_1` is first in line.
    await seedEpisode(e2e, fixture, {
      id: 'ep_detail_2',
      status: 'waiting',
      order: 2,
      requestedAt: new Date('2026-03-01T00:00:01.000Z'),
    });

    const detail = await getEpisode(e2e, 'ep_detail_1');

    expect(detail).toMatchObject({
      id: 'ep_detail_1',
      seriesId: fixture.seriesId,
      channelId: fixture.channelId,
      order: 1,
      title: 'Episode ep_detail_1',
      status: 'waiting',
      currentStep: 'investigation',
      linePosition: 1,
      failedTask: null,
      failedError: null,
      checklistExhausted: false,
      topic: { seriesPlanStatus: 'approved' },
    });
    // M1: four steps in order, each carrying only its own outputs.
    expect(detail.steps.map((step) => step.step)).toEqual([
      'investigation',
      'script',
      'material',
      'assembly',
    ]);
    expect(detail.steps.map((step) => [step.step, step.state, step.round])).toEqual([
      ['investigation', 'done', 0],
      ['script', 'done', 1],
      ['material', 'waiting', 0],
      ['assembly', 'waiting', 0],
    ]);
    expect(
      detail.steps.flatMap((step) =>
        step.outputs.map((output) => [
          output.step,
          output.name,
          output.status,
          output.approver,
          output.approvedBy,
          output.note,
        ]),
      ),
    ).toEqual([
      ['investigation', 'Research', 'approved', 'owner', 'owner', 'Verified against the 10-K'],
      ['investigation', 'Clippings', 'skipped', 'agent', null, 'Not built in Stage 4'],
    ]);
    // The cuts come back with their timing and their status.
    expect(detail.cuts).toEqual([
      expect.objectContaining({
        id: 'cut_detail_1',
        chapterOrder: 1,
        order: 0,
        startSec: 0,
        endSec: 1.2,
        narration: 'Narration cut_detail_1',
        status: 'planned',
        moveVersionId: null,
        moveUseId: null,
      }),
    ]);
    // The later asker ranks behind it; a non-waiting episode has no rank.
    expect((await getEpisode(e2e, 'ep_detail_2')).linePosition).toBe(2);

    const missing = await http(e2e).get('/episodes/ep_detail_missing');
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Episode ep_detail_missing not found',
    });
  });

  it('[REQ-video-001.S1] POST /episodes/{id}/produce starts a planned and a cancelled episode, resets requestedAt and enqueues one admission', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Produce Success',
      seriesTitle: 'Produce Success Series',
    });
    await seedEpisode(e2e, fixture, { id: 'ep_001s1_planned', status: 'planned' });
    await seedEpisode(e2e, fixture, {
      id: 'ep_001s1_cancelled',
      status: 'cancelled',
      requestedAt: new Date('2025-12-01T00:00:00.000Z'),
    });
    await removeEpisodeAdmit(e2e);

    const produced = await produceEpisode(e2e, 'ep_001s1_planned');

    // M1: `{ runId, episode }` with the episode `waiting` on the new run.
    expect(produced.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(produced.episode).toMatchObject({
      id: 'ep_001s1_planned',
      seriesId: fixture.seriesId,
      channelId: fixture.channelId,
      status: 'waiting',
      activeRunId: produced.runId,
      linePosition: 1,
      currentStep: 'investigation',
      failedTask: null,
      failedError: null,
      checklistExhausted: false,
      topic: { seriesPlanStatus: 'approved' },
      cuts: [],
    });
    // M1: the four steps exist in order, each `waiting` with nothing built yet.
    expect(stepSummary(produced.episode)).toEqual([
      ['investigation', 'waiting', 0, []],
      ['script', 'waiting', 0, []],
      ['material', 'waiting', 0, []],
      ['assembly', 'waiting', 0, []],
    ]);

    // `episodes.get` serves exactly the state the write committed, and the run's seq-1 event
    // carries the start input the worker runs from.
    expect(await getEpisode(e2e, 'ep_001s1_planned')).toEqual(produced.episode);
    expect(await runStatus(e2e, produced.runId)).toBe('queued');
    expect(await eventTypes(e2e, produced.runId)).toEqual(['queued']);
    expect(await storedStartInput(e2e, produced.runId)).toMatchObject({
      episodeId: 'ep_001s1_planned',
      seriesId: fixture.seriesId,
      channelId: fixture.channelId,
      fromStep: 'investigation',
      notes: null,
      episodeIdea: { title: 'Episode ep_001s1_planned' },
      maxRounds: 3,
    });
    // M1: exactly one admission was enqueued (the deterministic job id keeps it one).
    expect(await episodeJobs(e2e)).toEqual([
      {
        jobId: 'episode-admit',
        name: 'episode:admit',
        data: expect.objectContaining({ kind: 'episode:admit' }) as unknown,
      },
    ]);

    // M2: re-producing a `cancelled` episode resets `requestedAt` to now and starts a fresh run.
    advanceClock(e2e, 5_000);
    const now = e2e.clock.now();
    await removeEpisodeAdmit(e2e);
    const reproduced = await produceEpisode(e2e, 'ep_001s1_cancelled');

    expect(reproduced.episode).toMatchObject({
      status: 'waiting',
      activeRunId: reproduced.runId,
      linePosition: 2,
      currentStep: 'investigation',
    });
    expect(reproduced.episode.topic.seriesPlanStatus).toBe('approved');
    const reproducedRow = await episodeRow(e2e, 'ep_001s1_cancelled');
    expect(reproducedRow.requested_at?.getTime()).toBe(now.getTime());
    expect(stepSummary(reproduced.episode)).toEqual([
      ['investigation', 'waiting', 0, []],
      ['script', 'waiting', 0, []],
      ['material', 'waiting', 0, []],
      ['assembly', 'waiting', 0, []],
    ]);
    expect(await runStatus(e2e, reproduced.runId)).toBe('queued');
    expect(await episodeJobs(e2e)).toHaveLength(1);
  });

  it('[REQ-video-001.S2] POST /episodes/{id}/produce answers 400 with the channel refusal and 409 for an unapproved series, creating no run', async () => {
    // A channel whose plan lost `Research`, so downstream kinds lose their prerequisite.
    const broken = await createChannel(e2e, { name: 'Broken Plan', niche: 'finance' });
    const saved = await savePlan(e2e, broken.id, {
      types: planWithout(broken, 'Research'),
      basePlan: broken.outputPlan,
    });
    expect(saved.planValidation.valid).toBe(false);
    const refusal = saved.planValidation.refusal;
    expect(refusal).toBe('Clippings needs Fact sheet');

    const brokenSeries = await createSeries(e2e, broken.id, { title: 'Broken Plan Series' });
    await e2e.database.pool.query("UPDATE series SET plan_status = 'approved' WHERE id = $1", [
      brokenSeries.id,
    ]);
    const brokenFixture: VideoFixture = { channelId: broken.id, seriesId: brokenSeries.id };
    await seedEpisode(e2e, brokenFixture, { id: 'ep_001s2_broken', status: 'planned' });

    const unapproved = await createVideoFixture(e2e, {
      channelName: 'Unapproved Plan',
      seriesTitle: 'Unapproved Plan Series',
      planStatus: 'proposed',
    });
    await seedEpisode(e2e, unapproved, { id: 'ep_001s2_unapproved', status: 'planned' });
    await removeEpisodeAdmit(e2e);

    const refusedPlan = await http(e2e).post('/episodes/ep_001s2_broken/produce').send({});
    expect(refusedPlan.status).toBe(400);
    expect(refusedPlan.headers['content-type']).toMatch(/^application\/json/);
    // M3: the refusal is the channel's own `planValidation.refusal`.
    expect(refusedPlan.body as OrpcErrorBody).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: refusal,
    });

    const refusedSeries = await http(e2e).post('/episodes/ep_001s2_unapproved/produce').send({});
    expect(refusedSeries.status).toBe(409);
    expect(refusedSeries.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Series plan must be approved before producing',
    });

    // N1: both episodes stay `planned`, no run was created, and nothing was enqueued.
    expect((await episodeRow(e2e, 'ep_001s2_broken')).status).toBe('planned');
    expect((await episodeRow(e2e, 'ep_001s2_unapproved')).status).toBe('planned');
    expect(await episodeRuns(e2e, 'ep_001s2_broken')).toEqual([]);
    expect(await episodeRuns(e2e, 'ep_001s2_unapproved')).toEqual([]);
    expect(await episodeJobs(e2e)).toEqual([]);
    expect(await getEpisode(e2e, 'ep_001s2_broken')).toMatchObject({
      status: 'planned',
      activeRunId: null,
      linePosition: null,
      steps: [
        { step: 'investigation', state: 'waiting', outputs: [] },
        { step: 'script', state: 'waiting', outputs: [] },
        { step: 'material', state: 'waiting', outputs: [] },
        { step: 'assembly', state: 'waiting', outputs: [] },
      ],
    });
  });

  it('[REQ-video-001.S3] POST /episodes/{id}/produce answers 409 for every non-producible status and 404 for a missing episode', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Produce Refusals',
      seriesTitle: 'Produce Refusals Series',
    });
    const statuses = ['waiting', 'producing', 'held', 'failed', 'done'] as const;
    for (const status of statuses) {
      await seedEpisode(e2e, fixture, {
        id: `ep_001s3_${status}`,
        status,
        currentStep: 'script',
        failedTask: status === 'failed' ? 'episode.script.voice-over' : null,
      });
    }
    // A first successful produce leaves the episode `waiting`, so a second one is the duplicate.
    await seedEpisode(e2e, fixture, { id: 'ep_001s3_twice', status: 'planned' });
    const first = await produceEpisode(e2e, 'ep_001s3_twice');
    await removeEpisodeAdmit(e2e);

    const duplicate = await http(e2e).post('/episodes/ep_001s3_twice/produce').send({});
    expect(duplicate.status).toBe(409);
    expect(duplicate.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Episode ep_001s3_twice cannot be produced from status waiting',
    });
    // N2: the refused duplicate created no second run.
    expect((await episodeRuns(e2e, 'ep_001s3_twice')).map((run) => run.id)).toEqual([first.runId]);

    for (const status of statuses) {
      const refused = await http(e2e).post(`/episodes/ep_001s3_${status}/produce`).send({});
      expect(refused.status, status).toBe(409);
      expect(refused.body as OrpcErrorBody, status).toMatchObject({
        code: 'CONFLICT',
        status: 409,
        message: `Episode ep_001s3_${status} cannot be produced from status ${status}`,
      });
      expect(await episodeRuns(e2e, `ep_001s3_${status}`), status).toHaveLength(1);
    }

    const missing = await http(e2e).post('/episodes/ep_001s3_missing/produce').send({});
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Episode ep_001s3_missing not found',
    });
    // N1: no refused call enqueued an admission.
    expect(await episodeJobs(e2e)).toEqual([]);
  });

  it('[REQ-video-001.S3] two concurrent POSTs /episodes/{id}/produce create one run and the loser answers CONFLICT', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Concurrent Produce',
      seriesTitle: 'Concurrent Produce Series',
    });
    await seedEpisode(e2e, fixture, { id: 'ep_001s3_race', status: 'planned' });
    await removeEpisodeAdmit(e2e);

    const [a, b] = await Promise.all([
      http(e2e).post('/episodes/ep_001s3_race/produce').send({}),
      http(e2e).post('/episodes/ep_001s3_race/produce').send({}),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    expect(loser.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Episode ep_001s3_race cannot be produced from status waiting',
    });
    // N1, N2: exactly one run exists, on the winner's id, and one admission was enqueued.
    const runs = await episodeRuns(e2e, 'ep_001s3_race');
    expect(runs).toHaveLength(1);
    expect(runs[0]!.id).toBe((winner.body as { runId: string }).runId);
    expect(runs[0]!.status).toBe('queued');
    expect((await episodeRow(e2e, 'ep_001s3_race')).active_run_id).toBe(runs[0]!.id);
    expect(await episodeJobs(e2e)).toHaveLength(1);
  });

  it('[REQ-video-002.S1] waiting episodes queue in requestedAt order with a 1-based linePosition and none is admitted past the cap', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Queue Order',
      seriesTitle: 'Queue Order Series',
    });
    // The cap is 1 and `ep_002s1_1` already occupies the slot.
    await seedEpisode(e2e, fixture, {
      id: 'ep_002s1_1',
      status: 'producing',
      currentStep: 'script',
    });
    await seedEpisode(e2e, fixture, { id: 'ep_002s1_2', status: 'planned' });
    await seedEpisode(e2e, fixture, { id: 'ep_002s1_3', status: 'planned' });

    // Producing through the route is what sets `requestedAt` in ask order.
    const firstAsk = await produceEpisode(e2e, 'ep_002s1_2');
    advanceClock(e2e, 1_000);
    const secondAsk = await produceEpisode(e2e, 'ep_002s1_3');

    // M2: the first asker ranks ahead of the later one, 1-based, and a non-waiting episode has
    // no rank at all (the rank counts every waiting episode of the throwaway database).
    expect(firstAsk.episode.linePosition).toBeGreaterThanOrEqual(1);
    expect(secondAsk.episode.linePosition).toBe(firstAsk.episode.linePosition! + 1);
    expect((await getEpisode(e2e, 'ep_002s1_2')).linePosition).toBe(firstAsk.episode.linePosition);
    expect((await getEpisode(e2e, 'ep_002s1_3')).linePosition).toBe(secondAsk.episode.linePosition);
    expect((await getEpisode(e2e, 'ep_002s1_1')).linePosition).toBeNull();

    // N1: nothing was admitted — the cap holder is untouched and the askers stay `waiting`.
    const statuses = await Promise.all(
      ['ep_002s1_1', 'ep_002s1_2', 'ep_002s1_3'].map(
        async (id) => (await episodeRow(e2e, id)).status,
      ),
    );
    expect(statuses).toEqual(['producing', 'waiting', 'waiting']);
  });

  it('[REQ-video-002.S1] series.get lists waiting episodes in ask order and episodes.get ranks them 1-based', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Queue Order Series',
      seriesTitle: 'Queue Order Series Detail',
    });
    // The waiting line is database-wide (REQ-video-002 M2), so a case that asserts exact ranks
    // starts from an empty line: every other waiting episode is moved out of the way first.
    await e2e.database.pool.query(
      "UPDATE episodes SET status = 'cancelled', pending_action = NULL WHERE status = 'waiting'",
    );
    await seedEpisode(e2e, fixture, {
      id: 'ep_002s1_series_1',
      status: 'waiting',
      order: 1,
      requestedAt: new Date('2026-02-01T00:00:00.000Z'),
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_002s1_series_2',
      status: 'waiting',
      order: 2,
      requestedAt: new Date('2026-02-01T00:00:01.000Z'),
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_002s1_series_done',
      status: 'done',
      order: 3,
      requestedAt: new Date('2026-02-01T00:00:02.000Z'),
    });

    // This fixture's series is the only one with waiting episodes in the whole suite, so its
    // episodes hold ranks 1 and 2 of the throwaway database's waiting line.
    const series = await getSeries(e2e, fixture.seriesId);

    // M2: `series.get` reports each waiting episode's 1-based rank in ask order and `null` for a
    // non-waiting one, which is what the episode cards' `Waiting · 1st in line` label reads
    // (REQ-video-018 M3).
    expect(
      series.episodes.map((episode) => [episode.id, episode.status, episode.linePosition]),
    ).toEqual([
      ['ep_002s1_series_1', 'waiting', 1],
      ['ep_002s1_series_2', 'waiting', 2],
      ['ep_002s1_series_done', 'done', null],
    ]);
    // The series and `episodes.get` agree on every rank.
    expect(
      await Promise.all(
        series.episodes.map(async (episode) => (await getEpisode(e2e, episode.id)).linePosition),
      ),
    ).toEqual([1, 2, null]);
  });

  it('[REQ-video-002.S3] PUT /production/settings stores the cap within 1..10, enqueues admission and refuses anything else', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Cap Settings',
      seriesTitle: 'Cap Settings Series',
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_002s3_1',
      status: 'producing',
      currentStep: 'script',
    });
    await seedEpisode(e2e, fixture, { id: 'ep_002s3_2', status: 'waiting' });

    // M4: the stored cap is 1 until the owner raises it.
    expect(await getProductionSettings(e2e)).toEqual({
      episodesInProduction: 1,
      ...UNCHANGED_ROUNDS,
    });

    await removeEpisodeAdmit(e2e);
    expect(await updateProductionSettings(e2e, 2)).toEqual({
      episodesInProduction: 2,
      ...UNCHANGED_ROUNDS,
    });
    // M4: raising the cap enqueues admission immediately.
    expect(await episodeJobs(e2e)).toEqual([
      {
        jobId: 'episode-admit',
        name: 'episode:admit',
        data: expect.objectContaining({ kind: 'episode:admit' }) as unknown,
      },
    ]);
    expect(await getProductionSettings(e2e)).toEqual({
      episodesInProduction: 2,
      ...UNCHANGED_ROUNDS,
    });

    // N3: 0, 11 and a non-integer are refused, and the stored cap stays 2.
    const refused = [
      { label: 'zero', body: { episodesInProduction: 0 } },
      { label: 'eleven', body: { episodesInProduction: 11 } },
      { label: 'fraction', body: { episodesInProduction: 2.5 } },
      { label: 'words', body: { episodesInProduction: 'two' } },
    ];
    for (const testCase of refused) {
      const response = await http(e2e).put('/production/settings').send(testCase.body);
      expect(response.status, testCase.label).toBe(400);
      const body = response.body as OrpcErrorBody;
      expect(body, testCase.label).toMatchObject({
        code: 'BAD_REQUEST',
        status: 400,
        message: 'Input validation failed',
      });
      expect(
        issuesOf(body).map((issue) => issue.path),
        testCase.label,
      ).toContainEqual(['episodesInProduction']);
      expect(await getProductionSettings(e2e), testCase.label).toEqual({
        episodesInProduction: 2,
        ...UNCHANGED_ROUNDS,
      });
    }

    // The boundary values are accepted and stored.
    expect(await updateProductionSettings(e2e, 10)).toEqual({
      episodesInProduction: 10,
      ...UNCHANGED_ROUNDS,
    });
    expect(await updateProductionSettings(e2e, 1)).toEqual({
      episodesInProduction: 1,
      ...UNCHANGED_ROUNDS,
    });
  });

  it('[REQ-video-006.S1] approving the first of two proposed outputs keeps the hold; approving the last releases the gate', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Approve Gate',
      seriesTitle: 'Approve Gate Series',
    });
    const seeded = await seedEpisode(e2e, fixture, {
      id: 'ep_006s1',
      status: 'held',
      currentStep: 'script',
      steps: [
        { step: 'investigation', state: 'done' },
        { step: 'script', state: 'held' },
        { step: 'material', state: 'waiting' },
        { step: 'assembly', state: 'waiting' },
      ],
      outputs: [
        {
          id: 'out_006s1_script',
          step: 'script',
          kind: 'script',
          name: 'Script',
          status: 'proposed',
        },
        {
          id: 'out_006s1_vo',
          step: 'script',
          kind: 'voice-over',
          name: 'Voice-over',
          status: 'proposed',
        },
      ],
    });
    const requestedAt = (await episodeRow(e2e, 'ep_006s1')).requested_at;
    await removeEpisodeAdmit(e2e);

    const partial = await approveOutput(e2e, 'ep_006s1', 'out_006s1_script', 'Great pacing');

    // M1: the output is approved by the owner with its note, and N1: the hold stays.
    expect(partial.ok).toBe(true);
    expect(partial.episode.status).toBe('held');
    expect(stepSummary(partial.episode)).toEqual([
      ['investigation', 'done', 0, []],
      [
        'script',
        'held',
        0,
        [
          ['Script', 'approved'],
          ['Voice-over', 'proposed'],
        ],
      ],
      ['material', 'waiting', 0, []],
      ['assembly', 'waiting', 0, []],
    ]);
    const scriptOutput = partial.episode.steps[1]!.outputs[0]!;
    expect(scriptOutput).toMatchObject({ approvedBy: 'owner', note: 'Great pacing' });
    expect(await episodeJobs(e2e)).toEqual([]);
    expect((await episodeRow(e2e, 'ep_006s1')).pending_action).toBeNull();

    const released = await approveOutput(e2e, 'ep_006s1', 'out_006s1_vo');

    // M2: the last owner output releases the gate into `waiting` on a resume action.
    expect(released.ok).toBe(true);
    expect(released.episode.status).toBe('waiting');
    expect(stepSummary(released.episode)).toEqual([
      ['investigation', 'done', 0, []],
      [
        'script',
        'waiting',
        0,
        [
          ['Script', 'approved'],
          ['Voice-over', 'approved'],
        ],
      ],
      ['material', 'waiting', 0, []],
      ['assembly', 'waiting', 0, []],
    ]);
    const row = await episodeRow(e2e, 'ep_006s1');
    expect(row.pending_action).toEqual({ kind: 'resume' });
    // The episode keeps its slot in line: the resume never resets `requestedAt`.
    expect(row.requested_at?.getTime()).toBe(requestedAt?.getTime());
    expect(row.active_run_id).toBe(seeded.runId);
    expect(await episodeJobs(e2e)).toEqual([
      {
        jobId: 'episode-admit',
        name: 'episode:admit',
        data: expect.objectContaining({ kind: 'episode:admit' }) as unknown,
      },
    ]);
  });

  it('[REQ-video-006.S2] approving a non-proposed output or an invalid episode status answers 409, and an earlier-step approval changes only that output', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Approve Refusals',
      seriesTitle: 'Approve Refusals Series',
    });
    const outputStatuses = ['drafting', 'approved', 'outdated', 'skipped', 'failed'] as const;
    await seedEpisode(e2e, fixture, {
      id: 'ep_006s2_outputs',
      status: 'held',
      currentStep: 'script',
      outputs: outputStatuses.map((status) => ({
        id: `out_006s2_${status}`,
        step: 'script' as const,
        kind: 'script',
        name: `Output ${status}`,
        status,
      })),
    });

    for (const status of outputStatuses) {
      const refused = await http(e2e)
        .post(`/episodes/ep_006s2_outputs/outputs/out_006s2_${status}/approve`)
        .send({});
      expect(refused.status, status).toBe(409);
      expect(refused.body as OrpcErrorBody, status).toMatchObject({
        code: 'CONFLICT',
        status: 409,
        message: `Output out_006s2_${status} is ${status}, expected proposed`,
      });
    }
    // N2: nothing was modified by any refused call.
    expect(await stepRows(e2e, 'ep_006s2_outputs')).toEqual([
      { step: 'assembly', state: 'waiting', round: 0 },
      { step: 'investigation', state: 'done', round: 0 },
      { step: 'material', state: 'waiting', round: 0 },
      { step: 'script', state: 'held', round: 0 },
    ]);

    const episodeStatuses = ['planned', 'failed', 'cancelled'] as const;
    for (const status of episodeStatuses) {
      await seedEpisode(e2e, fixture, {
        id: `ep_006s2_${status}`,
        status,
        currentStep: 'script',
        outputs: [
          {
            id: `out_006s2_ep_${status}`,
            step: 'script',
            kind: 'script',
            name: 'Script',
            status: 'proposed',
          },
        ],
      });
      const refused = await http(e2e)
        .post(`/episodes/ep_006s2_${status}/outputs/out_006s2_ep_${status}/approve`)
        .send({});
      expect(refused.status, status).toBe(409);
      expect(refused.body as OrpcErrorBody, status).toMatchObject({
        code: 'CONFLICT',
        status: 409,
        message: `Cannot approve output while episode ep_006s2_${status} is ${status}`,
      });
    }

    // M3: an earlier step's `proposed` output is approved alone; the hold stays where it is.
    await seedEpisode(e2e, fixture, {
      id: 'ep_006s2_early',
      status: 'held',
      currentStep: 'material',
      steps: [
        { step: 'investigation', state: 'done' },
        { step: 'script', state: 'done' },
        { step: 'material', state: 'held' },
        { step: 'assembly', state: 'waiting' },
      ],
      outputs: [
        {
          id: 'out_006s2_disclaimer',
          step: 'script',
          kind: 'document',
          name: 'Disclaimer',
          status: 'proposed',
        },
        {
          id: 'out_006s2_moves',
          step: 'material',
          kind: 'moves',
          name: 'Moves',
          status: 'proposed',
        },
      ],
    });
    await removeEpisodeAdmit(e2e);
    const early = await approveOutput(e2e, 'ep_006s2_early', 'out_006s2_disclaimer');

    expect(early.ok).toBe(true);
    expect(early.episode.status).toBe('held');
    expect(stepSummary(early.episode)).toEqual([
      ['investigation', 'done', 0, []],
      ['script', 'done', 0, [['Disclaimer', 'approved']]],
      ['material', 'held', 0, [['Moves', 'proposed']]],
      ['assembly', 'waiting', 0, []],
    ]);
    // M3: no admission was enqueued for an earlier-step approval.
    expect(await episodeJobs(e2e)).toEqual([]);
    expect((await episodeRow(e2e, 'ep_006s2_early')).status).toBe('held');

    // NOT_FOUND for a missing episode and a missing output.
    const missingEpisode = await http(e2e)
      .post('/episodes/ep_006s2_missing/outputs/out_x/approve')
      .send({});
    expect(missingEpisode.status).toBe(404);
    expect(missingEpisode.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Episode ep_006s2_missing not found',
    });
    const missingOutput = await http(e2e)
      .post('/episodes/ep_006s2_early/outputs/out_missing/approve')
      .send({});
    expect(missingOutput.status).toBe(404);
    expect(missingOutput.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Output out_missing not found',
    });
  });

  it('[REQ-video-006.S2] two concurrent approvals of one proposed output let one win and the loser answers CONFLICT', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Concurrent Approve',
      seriesTitle: 'Concurrent Approve Series',
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_006s2_race',
      status: 'held',
      currentStep: 'investigation',
      outputs: [
        {
          id: 'out_006s2_race',
          step: 'investigation',
          kind: 'fact-sheet',
          name: 'Research',
          status: 'proposed',
        },
      ],
    });
    await removeEpisodeAdmit(e2e);

    const [a, b] = await Promise.all([
      http(e2e).post('/episodes/ep_006s2_race/outputs/out_006s2_race/approve').send({ note: 'A' }),
      http(e2e).post('/episodes/ep_006s2_race/outputs/out_006s2_race/approve').send({ note: 'B' }),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    const loserBody = loser.body as OrpcErrorBody;
    expect(loserBody).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect(loserBody.message).toBe('Output out_006s2_race is approved, expected proposed');
    // N1: one approval is stored and exactly one admission was enqueued.
    const winnerNote = (winner.body as { episode: EpisodeDetail }).episode.steps[0]!.outputs[0]!
      .note;
    expect(['A', 'B']).toContain(winnerNote);
    expect(await episodeJobs(e2e)).toHaveLength(1);
    expect((await episodeRow(e2e, 'ep_006s2_race')).status).toBe('waiting');
  });

  it('[REQ-video-008.S1] POST /episodes/{id}/retry starts a new run on the same thread and leaves the failed run failed', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Retry Task',
      seriesTitle: 'Retry Task Series',
    });
    const failed = await seedEpisode(e2e, fixture, {
      id: 'ep_008s1',
      status: 'failed',
      currentStep: 'script',
      failedTask: 'episode.script.voice-over',
      failedError: 'TTS timeout',
    });
    const failedRunId = failed.runId!;
    const failedStartInput = await storedStartInput(e2e, failedRunId);
    const failedThreadId = (await episodeRow(e2e, 'ep_008s1')).thread_id;
    await removeEpisodeAdmit(e2e);

    const retried = await retryEpisode(e2e, 'ep_008s1');

    // M2: a fresh run id, the exact failed task, and `waiting` on a retry action.
    expect(retried.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(retried.runId).not.toBe(failedRunId);
    expect(retried.failedTask).toBe('episode.script.voice-over');
    const row = await episodeRow(e2e, 'ep_008s1');
    expect(row).toMatchObject({
      status: 'waiting',
      active_run_id: retried.runId,
      thread_id: failedThreadId,
      retry_count: 1,
      failed_task: null,
      failed_error: null,
      pending_action: { kind: 'retry', failedTask: 'episode.script.voice-over' },
    });
    // M2: the failed run is left immutably `failed`, and the retry copies its start input.
    expect(await runStatus(e2e, failedRunId)).toBe('failed');
    expect(await eventTypes(e2e, failedRunId)).toEqual(['queued', 'running', 'failed']);
    expect(await runStatus(e2e, retried.runId)).toBe('queued');
    expect(await eventTypes(e2e, retried.runId)).toEqual(['queued']);
    expect(await storedStartInput(e2e, retried.runId)).toEqual(failedStartInput);
    // M1/M2: the slot is requested again, so admission is enqueued.
    expect(await episodeJobs(e2e)).toEqual([
      {
        jobId: 'episode-admit',
        name: 'episode:admit',
        data: expect.objectContaining({ kind: 'episode:admit' }) as unknown,
      },
    ]);
    expect((await getEpisode(e2e, 'ep_008s1')).steps.map((step) => step.state)).toEqual([
      'done',
      'failed',
      'waiting',
      'waiting',
    ]);
  });

  it('[REQ-video-008.S2] POST /episodes/{id}/retry answers 409 on a checklist-exhausted failure or any non-failed episode and 404 when missing', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Retry Refusals',
      seriesTitle: 'Retry Refusals Series',
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_008s2_exhausted',
      status: 'failed',
      currentStep: 'investigation',
      failedTask: 'episode.investigation.fact-sheet',
      failedError: 'The checklist did not pass after all rounds.',
      checklistExhausted: true,
    });
    const statuses = ['planned', 'waiting', 'producing', 'held', 'cancelled', 'done'] as const;
    for (const status of statuses) {
      await seedEpisode(e2e, fixture, {
        id: `ep_008s2_${status}`,
        status,
        currentStep: 'script',
        failedTask: status === 'planned' ? null : 'episode.script.voice-over',
      });
    }
    await removeEpisodeAdmit(e2e);

    const exhausted = await http(e2e).post('/episodes/ep_008s2_exhausted/retry').send({});
    expect(exhausted.status).toBe(409);
    expect(exhausted.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Episode ep_008s2_exhausted cannot be retried',
    });
    // N2: a blind retry never increments the count or enqueues a job.
    expect((await episodeRow(e2e, 'ep_008s2_exhausted')).retry_count).toBe(0);
    expect(await episodeRuns(e2e, 'ep_008s2_exhausted')).toHaveLength(1);

    for (const status of statuses) {
      const refused = await http(e2e).post(`/episodes/ep_008s2_${status}/retry`).send({});
      expect(refused.status, status).toBe(409);
      expect(refused.body as OrpcErrorBody, status).toMatchObject({
        code: 'CONFLICT',
        status: 409,
        message: `Episode ep_008s2_${status} cannot be retried`,
      });
      expect((await episodeRow(e2e, `ep_008s2_${status}`)).retry_count, status).toBe(0);
    }

    const missing = await http(e2e).post('/episodes/ep_008s2_missing/retry').send({});
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Episode ep_008s2_missing not found',
    });
    expect(await episodeJobs(e2e)).toEqual([]);
  });

  it('[REQ-video-019.S5] cancel closes a waiting, producing or held episode, refuses every other state and lets one of two concurrent cancels win', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Cancel States',
      seriesTitle: 'Cancel States Series',
    });
    const states = ['waiting', 'held'] as const;
    for (const status of states) {
      const seeded = await seedEpisode(e2e, fixture, {
        id: `ep_019s5_${status}`,
        status,
        currentStep: 'script',
      });
      const cancelled = await cancelEpisode(e2e, `ep_019s5_${status}`);
      expect(cancelled.ok).toBe(true);
      expect(cancelled.episode).toMatchObject({
        status: 'cancelled',
        linePosition: null,
      });
      expect((await episodeRow(e2e, `ep_019s5_${status}`)).pending_action).toBeNull();
      // M2: the active run is closed with its terminal `cancelled` event.
      expect(await runStatus(e2e, seeded.runId!)).toBe('cancelled');
      expect(await eventTypes(e2e, seeded.runId!)).toEqual(['queued', 'running', 'cancelled']);
    }

    // M1/M2: a producing episode gives one winner; the loser gets CONFLICT.
    const producing = await seedEpisode(e2e, fixture, {
      id: 'ep_019s5_race',
      status: 'producing',
      currentStep: 'script',
    });
    const [a, b] = await Promise.all([
      http(e2e).post('/episodes/ep_019s5_race/cancel').send({}),
      http(e2e).post('/episodes/ep_019s5_race/cancel').send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Episode ep_019s5_race cannot be cancelled from status cancelled',
    });
    const run = await runStatus(e2e, producing.runId!);
    expect(run).toBe('cancelled');
    expect((await eventTypes(e2e, producing.runId!)).at(-1)).toBe('cancelled');
    const cancelledEvent = await e2e.database.pool.query(
      "SELECT payload FROM run_events WHERE run_id = $1 AND type = 'cancelled'",
      [producing.runId],
    );
    expect(cancelledEvent.rows[0]?.payload).toMatchObject({ reason: 'owner' });

    // The refused states: planned, done, failed and an already cancelled episode.
    await seedEpisode(e2e, fixture, { id: 'ep_019s5_planned', status: 'planned' });
    await seedEpisode(e2e, fixture, {
      id: 'ep_019s5_done',
      status: 'done',
      currentStep: 'assembly',
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_019s5_failed',
      status: 'failed',
      currentStep: 'script',
      failedTask: 'episode.script.voice-over',
    });
    await seedEpisode(e2e, fixture, { id: 'ep_019s5_cancelled', status: 'cancelled' });
    for (const status of ['planned', 'done', 'failed', 'cancelled'] as const) {
      const refused = await http(e2e).post(`/episodes/ep_019s5_${status}/cancel`).send({});
      expect(refused.status, status).toBe(409);
      expect(refused.body as OrpcErrorBody, status).toMatchObject({
        code: 'CONFLICT',
        status: 409,
        message: `Episode ep_019s5_${status} cannot be cancelled from status ${status}`,
      });
      expect((await episodeRow(e2e, `ep_019s5_${status}`)).status, status).toBe(status);
    }

    const missing = await http(e2e).post('/episodes/ep_019s5_missing/cancel').send({});
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Episode ep_019s5_missing not found',
    });
  });

  it('[REQ-video-008.S2] two concurrent POSTs /episodes/{id}/retry create one new run and the loser answers CONFLICT', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Concurrent Retry',
      seriesTitle: 'Concurrent Retry Series',
    });
    const failed = await seedEpisode(e2e, fixture, {
      id: 'ep_008s2_race',
      status: 'failed',
      currentStep: 'script',
      failedTask: 'episode.script.voice-over',
      failedError: 'TTS timeout',
    });
    await removeEpisodeAdmit(e2e);

    const [a, b] = await Promise.all([
      http(e2e).post('/episodes/ep_008s2_race/retry').send({}),
      http(e2e).post('/episodes/ep_008s2_race/retry').send({}),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    expect(loser.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Episode ep_008s2_race cannot be retried',
    });
    // N1: one retry run exists, the failed attempt stays failed, and the count moved once.
    const runs = await episodeRuns(e2e, 'ep_008s2_race');
    expect(runs).toHaveLength(2);
    expect(runs.map((run) => run.id)).toContain((winner.body as { runId: string }).runId);
    expect(await runStatus(e2e, failed.runId!)).toBe('failed');
    expect((await episodeRow(e2e, 'ep_008s2_race')).retry_count).toBe(1);
    expect((await episodeRow(e2e, 'ep_008s2_race')).active_run_id).toBe(
      (winner.body as { runId: string }).runId,
    );
    expect(await episodeJobs(e2e)).toHaveLength(1);
  });

  it('[REQ-video-007.S2] channels.get and channels.list count producing, held and waiting episodes', async () => {
    const busy = await createVideoFixture(e2e, {
      channelName: 'Activity Busy',
      seriesTitle: 'Activity Busy Series',
    });
    await seedEpisode(e2e, busy, { id: 'ep_007s2_held', status: 'held', currentStep: 'script' });
    await seedEpisode(e2e, busy, {
      id: 'ep_007s2_producing',
      status: 'producing',
      currentStep: 'script',
    });
    await seedEpisode(e2e, busy, { id: 'ep_007s2_waiting', status: 'waiting' });
    await seedEpisode(e2e, busy, { id: 'ep_007s2_done', status: 'done', currentStep: 'assembly' });
    const idle = await createVideoFixture(e2e, {
      channelName: 'Activity Idle',
      seriesTitle: 'Activity Idle Series',
    });
    await seedEpisode(e2e, idle, {
      id: 'ep_007s2_idle_done',
      status: 'done',
      currentStep: 'assembly',
    });

    // M3: a producing episode makes the channel producing, a held one waits, and the
    // `waiting | producing | held` episodes make up the active count.
    const channel = await getChannel(e2e, busy.channelId);
    expect(channel.activity).toEqual({ producing: true, waitingCount: 1, activeItemsCount: 3 });

    const list = await http(e2e).get('/channels').expect(200);
    const summaries = list.body as Array<{ id: string; activity: unknown }>;
    expect(summaries.find((summary) => summary.id === busy.channelId)?.activity).toEqual({
      producing: true,
      waitingCount: 1,
      activeItemsCount: 3,
    });
    expect(summaries.find((summary) => summary.id === idle.channelId)?.activity).toEqual({
      producing: false,
      waitingCount: 0,
      activeItemsCount: 0,
    });
    expect((await getChannel(e2e, idle.channelId)).activity).toEqual({
      producing: false,
      waitingCount: 0,
      activeItemsCount: 0,
    });
  });

  it('[REQ-video-016.S1] GET /episodes/{id}/composition returns 30 fps props after cut-renders and null before them', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Composition',
      seriesTitle: 'Composition Series',
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_016s1',
      status: 'done',
      currentStep: 'assembly',
      outputs: [
        {
          id: 'out_016s1_vo',
          step: 'script',
          kind: 'voice-over',
          name: 'Voice-over',
          status: 'approved',
          content: {
            chapters: [
              {
                chapterOrder: 1,
                audioRef: '/media/episodes/ep_016s1/chapter-1.wav',
                durationSec: 2.2,
                words: [
                  { text: 'Leases', startSec: 0, endSec: 0.4 },
                  { text: 'hide', startSec: 0.4, endSec: 0.8 },
                  { text: 'leverage', startSec: 0.8, endSec: 1.2 },
                  { text: '$3.4B', startSec: 1.2, endSec: 1.6 },
                ],
              },
            ],
          },
        },
        {
          id: 'out_016s1_renders',
          step: 'material',
          kind: 'cut-renders',
          name: 'Cut renders',
          status: 'approved',
          content: {
            cuts: [
              { cutId: 'cut_016s1_a', startFrame: 0, durationFrames: 36 },
              { cutId: 'cut_016s1_b', startFrame: 36, durationFrames: 30 },
            ],
          },
        },
      ],
      cuts: [
        { id: 'cut_016s1_a', startSec: 0, endSec: 1.2, order: 0, status: 'composed' },
        { id: 'cut_016s1_b', startSec: 1.2, endSec: 2.2, order: 1, status: 'composed' },
      ],
    });
    for (const cutId of ['cut_016s1_a', 'cut_016s1_b']) {
      const use = await seedMoveUse(e2e, { episodeId: 'ep_016s1', cutRef: cutId });
      await e2e.database.pool.query(
        'UPDATE cuts SET move_version_id = $2, move_use_id = $3 WHERE id = $1',
        [cutId, use.moveVersionId, use.moveUseId],
      );
    }
    // An episode whose `cut-renders` output has not been built yet.
    await seedEpisode(e2e, fixture, {
      id: 'ep_016s1_early',
      status: 'producing',
      currentStep: 'material',
    });

    const props = await getComposition(e2e, 'ep_016s1');

    // M1: 30 fps frames straight from the composed cuts and their narration.
    expect(props).toMatchObject({
      fps: 30,
      width: 640,
      height: 360,
      durationInFrames: 66,
      chapters: [
        {
          order: 1,
          audioRef: '/media/episodes/ep_016s1/chapter-1.wav',
          startFrame: 0,
          words: [
            { text: 'Leases', startFrame: 0 },
            { text: 'hide', startFrame: 12 },
            { text: 'leverage', startFrame: 24 },
            { text: '$3.4B', startFrame: 36 },
          ],
        },
      ],
    });
    expect(props?.cuts.map((cut) => [cut.cutId, cut.startFrame, cut.durationFrames])).toEqual([
      ['cut_016s1_a', 0, 36],
      ['cut_016s1_b', 36, 30],
    ]);
    // The player's fills and beat anchors come from the pinned version and its use.
    expect(props?.cuts[1]?.version).toMatchObject({
      slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
      variants: ['default'],
      beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
    });
    expect(props?.cuts[1]?.use).toEqual({
      variant: 'default',
      fills: [{ slot: 'value', kind: 'figure', text: '$3.4B', refs: [] }],
      anchors: [{ beat: 'land', wordIndex: 3 }],
    });

    // M1: before `cut-renders` exists the answer is JSON `null`.
    const early = await http(e2e).get('/episodes/ep_016s1_early/composition').expect(200);
    expect(early.headers['content-type']).toMatch(/^application\/json/);
    expect(early.body).toBeNull();

    const missing = await http(e2e).get('/episodes/ep_016s1_missing/composition');
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Episode ep_016s1_missing not found',
    });
  });

  it('[REQ-video-010.S2] POST /episodes/{id}/steps/material/rework resets cuts and MoveUses and keeps earlier steps', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Rework Material',
      seriesTitle: 'Rework Material Series',
    });
    await seedEpisode(e2e, fixture, {
      id: 'ep_010s2',
      status: 'done',
      currentStep: 'assembly',
      steps: [
        { step: 'investigation', state: 'done' },
        { step: 'script', state: 'done' },
        { step: 'material', state: 'done' },
        { step: 'assembly', state: 'done' },
      ],
      outputs: [
        {
          id: 'out_010s2_research',
          step: 'investigation',
          kind: 'fact-sheet',
          name: 'Research',
          status: 'approved',
          approvedBy: 'agent',
        },
        {
          id: 'out_010s2_script',
          step: 'script',
          kind: 'script',
          name: 'Script',
          status: 'approved',
          approvedBy: 'owner',
        },
        {
          id: 'out_010s2_video',
          step: 'assembly',
          kind: 'video',
          name: 'Video',
          status: 'approved',
          approvedBy: 'owner',
        },
      ],
      cuts: [
        { id: 'cut_010s2_a', startSec: 0, endSec: 1.2, status: 'composed' },
        { id: 'cut_010s2_b', startSec: 1.2, endSec: 2.2, order: 1, status: 'composed' },
      ],
    });
    for (const cutId of ['cut_010s2_a', 'cut_010s2_b']) {
      const use = await seedMoveUse(e2e, { episodeId: 'ep_010s2', cutRef: cutId });
      await e2e.database.pool.query(
        'UPDATE cuts SET move_version_id = $2, move_use_id = $3 WHERE id = $1',
        [cutId, use.moveVersionId, use.moveUseId],
      );
    }
    expect(await countMoveUses(e2e, 'ep_010s2')).toBe(2);
    await removeEpisodeAdmit(e2e);

    const reworked = await http(e2e)
      .post('/episodes/ep_010s2/steps/material/rework')
      .send({ step: 'material', notes: 'Use cleaner chart moves' })
      .expect(200);
    const body = reworked.body as { runId: string; episode: EpisodeDetail };

    // M2: the episode restarts at `material` on a new run.
    expect(body.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.episode).toMatchObject({
      status: 'waiting',
      currentStep: 'material',
      activeRunId: body.runId,
    });
    // M2: the cuts survive with their moves reset, and their MoveUses are gone.
    expect(await countMoveUses(e2e, 'ep_010s2')).toBe(0);
    expect(await cutsOfEpisode(e2e, 'ep_010s2')).toEqual([
      { id: 'cut_010s2_a', status: 'planned', move_version_id: null, move_use_id: null },
      { id: 'cut_010s2_b', status: 'planned', move_version_id: null, move_use_id: null },
    ]);
    // M2: later steps and outputs are outdated; earlier steps and outputs are untouched.
    expect(stepSummary(body.episode)).toEqual([
      ['investigation', 'done', 0, [['Research', 'approved']]],
      ['script', 'done', 0, [['Script', 'approved']]],
      ['material', 'waiting', 1, []],
      ['assembly', 'outdated', 0, [['Video', 'outdated']]],
    ]);
    // The new run starts at `material` with the owner's notes.
    expect(await storedStartInput(e2e, body.runId)).toMatchObject({
      fromStep: 'material',
      notes: 'Use cleaner chart moves',
    });
    expect((await episodeRow(e2e, 'ep_010s2')).pending_action).toEqual({
      kind: 'rework',
      fromStep: 'material',
      notes: 'Use cleaner chart moves',
    });
    expect(await episodeJobs(e2e)).toEqual([
      {
        jobId: 'episode-admit',
        name: 'episode:admit',
        data: expect.objectContaining({ kind: 'episode:admit' }) as unknown,
      },
    ]);
  });

  it('[REQ-video-010.S1] POST /episodes/{id}/steps/script/rework closes the run, outdates later work and passes the notes to a new run', async () => {
    const seeded = await seedEpisode(e2e, reworkFixture, {
      id: 'ep_010s1',
      status: 'held',
      currentStep: 'material',
      steps: [
        { step: 'investigation', state: 'done' },
        { step: 'script', state: 'done' },
        { step: 'material', state: 'held' },
        { step: 'assembly', state: 'waiting' },
      ],
      outputs: [
        {
          id: 'out_010s1_research',
          step: 'investigation',
          kind: 'fact-sheet',
          name: 'Research',
          status: 'approved',
          approvedBy: 'owner',
        },
        {
          id: 'out_010s1_script',
          step: 'script',
          kind: 'script',
          name: 'Script',
          status: 'approved',
          approvedBy: 'owner',
        },
        {
          id: 'out_010s1_moves',
          step: 'material',
          kind: 'moves',
          name: 'Moves',
          status: 'proposed',
        },
      ],
      cuts: [
        { id: 'cut_010s1_a', startSec: 0, endSec: 1.2, status: 'composed' },
        { id: 'cut_010s1_b', startSec: 1.2, endSec: 2.2, order: 1, status: 'composed' },
      ],
    });
    const oldRunId = seeded.runId!;
    for (const cutId of ['cut_010s1_a', 'cut_010s1_b']) {
      const use = await seedMoveUse(e2e, { episodeId: 'ep_010s1', cutRef: cutId });
      await e2e.database.pool.query(
        'UPDATE cuts SET move_version_id = $2, move_use_id = $3 WHERE id = $1',
        [cutId, use.moveVersionId, use.moveUseId],
      );
    }
    expect(await countMoveUses(e2e, 'ep_010s1')).toBe(2);
    await removeEpisodeAdmit(e2e);

    const reworked = await http(e2e)
      .post('/episodes/ep_010s1/steps/script/rework')
      .send({ step: 'script', notes: 'Open on the 2008 crash' })
      .expect(200);
    const body = reworked.body as { runId: string; episode: EpisodeDetail };

    // M1: the episode restarts at `script` on a new run, and the old one is closed.
    expect(body.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.runId).not.toBe(oldRunId);
    expect(body.episode).toMatchObject({
      status: 'waiting',
      currentStep: 'script',
      activeRunId: body.runId,
    });
    expect(await runStatus(e2e, oldRunId)).toBe('cancelled');
    expect(await eventTypes(e2e, oldRunId)).toEqual(['queued', 'running', 'cancelled']);
    expect(await runStatus(e2e, body.runId)).toBe('queued');
    // N1: the closed run is never left non-terminal.
    expect(
      await e2e.database.pool.query('SELECT status FROM runs WHERE id = $1', [oldRunId]),
    ).toMatchObject({
      rows: [{ status: 'cancelled' }],
    });

    // M1: the step's round advanced, later steps and their outputs are outdated and earlier
    // steps are untouched (N2).
    expect(stepSummary(body.episode)).toEqual([
      ['investigation', 'done', 0, [['Research', 'approved']]],
      ['script', 'waiting', 1, [['Script', 'outdated']]],
      ['material', 'outdated', 0, [['Moves', 'outdated']]],
      ['assembly', 'outdated', 0, []],
    ]);
    // M1: the cuts and their MoveUses are gone.
    expect(await cutsOfEpisode(e2e, 'ep_010s1')).toEqual([]);
    expect(await countMoveUses(e2e, 'ep_010s1')).toBe(0);
    // M1: the new run starts at `script` with the owner's notes, and admission is enqueued.
    expect(await storedStartInput(e2e, body.runId)).toMatchObject({
      fromStep: 'script',
      notes: 'Open on the 2008 crash',
    });
    expect((await episodeRow(e2e, 'ep_010s1')).pending_action).toEqual({
      kind: 'rework',
      fromStep: 'script',
      notes: 'Open on the 2008 crash',
    });
    expect(await listEpisodeJobs(e2e)).toEqual([
      {
        jobId: 'episode-admit',
        name: 'episode:admit',
        data: expect.objectContaining({ kind: 'episode:admit' }) as unknown,
      },
    ]);
  });

  it('[REQ-video-010.S1] POST /episodes/{id}/steps/investigation/rework restarts at the first step and outdates every later one', async () => {
    await seedEpisode(e2e, reworkFixture, {
      id: 'ep_010s1_investigation',
      status: 'held',
      currentStep: 'investigation',
      steps: [
        { step: 'investigation', state: 'held' },
        { step: 'script', state: 'waiting' },
        { step: 'material', state: 'waiting' },
        { step: 'assembly', state: 'waiting' },
      ],
      outputs: [
        {
          id: 'out_010s1_inv_research',
          step: 'investigation',
          kind: 'fact-sheet',
          name: 'Research',
          status: 'proposed',
        },
      ],
    });

    const reworked = await http(e2e)
      .post('/episodes/ep_010s1_investigation/steps/investigation/rework')
      .send({ step: 'investigation', notes: 'Dig into the footnotes' })
      .expect(200);
    const body = reworked.body as { runId: string; episode: EpisodeDetail };

    expect(stepSummary(body.episode)).toEqual([
      ['investigation', 'waiting', 1, [['Research', 'outdated']]],
      ['script', 'outdated', 0, []],
      ['material', 'outdated', 0, []],
      ['assembly', 'outdated', 0, []],
    ]);
    expect(await storedStartInput(e2e, body.runId)).toMatchObject({
      fromStep: 'investigation',
      notes: 'Dig into the footnotes',
    });
  });

  it('[REQ-video-010.S3] POST /episodes/{id}/steps/{step}/rework answers 409 when busy or not started and 400 for topic or blank notes', async () => {
    const notStarted = await seedEpisode(e2e, reworkFixture, {
      id: 'ep_010s3_notstarted',
      status: 'held',
      currentStep: 'investigation',
      steps: [
        { step: 'investigation', state: 'held' },
        { step: 'script', state: 'waiting' },
        { step: 'material', state: 'waiting' },
        { step: 'assembly', state: 'waiting' },
      ],
    });
    const producing = await seedEpisode(e2e, reworkFixture, {
      id: 'ep_010s3_busy',
      status: 'producing',
      currentStep: 'script',
    });
    const waiting = await seedEpisode(e2e, reworkFixture, {
      id: 'ep_010s3_waiting',
      status: 'waiting',
      currentStep: 'script',
    });
    const rowsBefore = await Promise.all(
      ['ep_010s3_notstarted', 'ep_010s3_busy', 'ep_010s3_waiting'].map((id) => stepRows(e2e, id)),
    );
    const runsBefore = await e2e.database.pool.query(
      "SELECT id FROM runs WHERE prompt LIKE 'episode-production:ep_010s3_%' ORDER BY id",
    );
    await removeEpisodeAdmit(e2e);

    for (const id of ['ep_010s3_busy', 'ep_010s3_waiting']) {
      const refused = await http(e2e)
        .post(`/episodes/${id}/steps/script/rework`)
        .send({ step: 'script', notes: 'Tighter opening' });
      expect(refused.status, id).toBe(409);
      expect(refused.body as OrpcErrorBody, id).toMatchObject({
        code: 'CONFLICT',
        status: 409,
        message: 'Episode is busy',
      });
    }

    const notStartedRefusal = await http(e2e)
      .post('/episodes/ep_010s3_notstarted/steps/assembly/rework')
      .send({ step: 'assembly', notes: 'New ending' });
    expect(notStartedRefusal.status).toBe(409);
    expect(notStartedRefusal.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Step has not started',
    });

    // `topic` is not a producible step, and blank notes carry no instruction.
    const topic = await http(e2e)
      .post('/episodes/ep_010s3_notstarted/steps/topic/rework')
      .send({ step: 'topic', notes: 'Rewrite the plan' });
    expect(topic.status).toBe(400);
    expect(topic.body as OrpcErrorBody).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'Input validation failed',
    });
    expect((topic.body as OrpcErrorBody).data?.issues?.map((issue) => issue.path)).toContainEqual([
      'step',
    ]);

    const blank = await http(e2e)
      .post('/episodes/ep_010s3_notstarted/steps/investigation/rework')
      .send({ step: 'investigation', notes: '   ' });
    expect(blank.status).toBe(400);
    expect(blank.body as OrpcErrorBody).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'Input validation failed',
    });
    expect((blank.body as OrpcErrorBody).data?.issues?.map((issue) => issue.path)).toContainEqual([
      'notes',
    ]);

    const missing = await http(e2e)
      .post('/episodes/ep_010s3_missing/steps/script/rework')
      .send({ step: 'script', notes: 'Tighter opening' });
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Episode ep_010s3_missing not found',
    });

    // Zero runs were created, no rows were modified, and nothing was enqueued.
    const rowsAfter = await Promise.all(
      ['ep_010s3_notstarted', 'ep_010s3_busy', 'ep_010s3_waiting'].map((id) => stepRows(e2e, id)),
    );
    expect(rowsAfter).toEqual(rowsBefore);
    const runsAfter = await e2e.database.pool.query(
      "SELECT id FROM runs WHERE prompt LIKE 'episode-production:ep_010s3_%' ORDER BY id",
    );
    expect(runsAfter.rows).toEqual(runsBefore.rows);
    expect(await listEpisodeJobs(e2e)).toEqual([]);
    expect((await episodeRow(e2e, 'ep_010s3_busy')).active_run_id).toBe(producing.runId);
    expect((await episodeRow(e2e, 'ep_010s3_waiting')).active_run_id).toBe(waiting.runId);
    expect((await episodeRow(e2e, 'ep_010s3_notstarted')).active_run_id).toBe(notStarted.runId);
  });

  it('[REQ-video-010.S3] two concurrent POSTs /episodes/{id}/steps/script/rework create one new run and the loser answers CONFLICT', async () => {
    await seedEpisode(e2e, reworkFixture, {
      id: 'ep_010s3_race',
      status: 'held',
      currentStep: 'script',
      steps: [
        { step: 'investigation', state: 'done' },
        { step: 'script', state: 'held' },
        { step: 'material', state: 'waiting' },
        { step: 'assembly', state: 'waiting' },
      ],
    });
    await removeEpisodeAdmit(e2e);

    const [a, b] = await Promise.all([
      http(e2e)
        .post('/episodes/ep_010s3_race/steps/script/rework')
        .send({ step: 'script', notes: 'Tighter opening' }),
      http(e2e)
        .post('/episodes/ep_010s3_race/steps/script/rework')
        .send({ step: 'script', notes: 'Longer runway' }),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    const winnerBody = winner.body as { runId: string; episode: EpisodeDetail };
    const loserBody = loser.body as OrpcErrorBody;
    // N1: the loser sees the winner's committed `waiting` state, so it is refused as busy.
    expect(loserBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Episode is busy',
    });

    // Exactly one new run exists, on the winner's id and notes, with one admission enqueued.
    const runs = await e2e.database.pool.query(
      "SELECT id FROM runs WHERE prompt = 'episode-production:ep_010s3_race' ORDER BY created_at, id",
    );
    expect(runs.rows).toHaveLength(2);
    expect((runs.rows as Array<{ id: string }>).map((row) => row.id)).toContain(winnerBody.runId);
    // The winner's own notes are the ones the new run carries (each call commits under the lock).
    const winnerNotes = winner === a ? 'Tighter opening' : 'Longer runway';
    expect(await storedStartInput(e2e, winnerBody.runId)).toMatchObject({
      fromStep: 'script',
      notes: winnerNotes,
    });
    expect(await listEpisodeJobs(e2e)).toHaveLength(1);
    expect((await episodeRow(e2e, 'ep_010s3_race')).active_run_id).toBe(winnerBody.runId);
  });
});
