import {
  SERIES_EPISODE_COUNT_DEFAULT,
  SERIES_EPISODE_COUNT_MAX,
  SERIES_EPISODE_COUNT_MIN,
  SERIES_TITLE_MAX_CHARS,
  SERIES_TOPIC_MAX_CHARS,
  type ChannelDetail,
  type SeriesDetail,
  type SeriesSummary,
} from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  advanceClock,
  createChannel,
  definitionsOf,
  http,
  saveDefinitions,
  setFieldValues,
  type OrpcErrorBody,
} from '../support/channel-api.js';
import {
  countEpisodes,
  countRowsWhere,
  countSeries,
  createSeries,
  getSeries,
  listSeries,
  seedSeriesState,
  updateSeries,
} from '../support/series-api.js';

/** One series' summary as `series.list` reports it. */
function summaryOf(list: SeriesSummary[], seriesId: string): SeriesSummary | undefined {
  return list.find((summary) => summary.id === seriesId);
}

/** The stored rows a refused write must not change. */
async function snapshot(e2e: ApiE2eApp, seriesId: string) {
  return getSeries(e2e, seriesId);
}

describe('series HTTP API', () => {
  let e2e: ApiE2eApp;
  let finance: ChannelDetail;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
    finance = await createChannel(e2e, { name: 'Series Mgmt', niche: 'finance' });
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-series-001.S1] POST /channels/{id}/series creates, GET lists it and PATCH stores new metadata', async () => {
    const created = await createSeries(e2e, finance.id, {
      title: '  Hidden Balance Sheets  ',
      topic: '  How off-balance-sheet leases distort leverage ratios  ',
      episodeCount: 4,
    });

    expect(created).toMatchObject({
      channelId: finance.id,
      title: 'Hidden Balance Sheets',
      topic: 'How off-balance-sheet leases distort leverage ratios',
      episodeCount: 4,
      planStatus: 'none',
      plan: null,
      reviewRun: null,
      activeRunId: null,
      failedTask: null,
      failedError: null,
      episodes: [],
      fieldDefinitions: [
        expect.objectContaining({ key: 'core-thesis' }),
        expect.objectContaining({ key: 'key-tickers' }),
      ],
      fieldValues: {},
    });
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);

    // M2: the list carries the summary, and a fetch carries the stored detail.
    const listed = summaryOf(await listSeries(e2e, finance.id), created.id);
    expect(listed).toMatchObject({
      title: 'Hidden Balance Sheets',
      episodeCount: 4,
      planStatus: 'none',
      plannedEpisodeCount: 0,
      activeRunId: null,
      failedTask: null,
    });
    expect(await getSeries(e2e, created.id)).toEqual(created);

    advanceClock(e2e, 1_000);
    const updated = await updateSeries(e2e, created.id, {
      title: '  Balance Sheet Traps ',
      episodeCount: 6,
    });

    expect(updated).toMatchObject({
      id: created.id,
      title: 'Balance Sheet Traps',
      topic: 'How off-balance-sheet leases distort leverage ratios',
      episodeCount: 6,
    });
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(created.updatedAt));
    expect(await getSeries(e2e, created.id)).toEqual(updated);
  });

  it('[REQ-series-001.S1] POST /channels/{id}/series trims what it stores and defaults the episode count to 5', async () => {
    const created = await createSeries(e2e, finance.id, {
      title: '   Default Count   ',
      topic: '   ',
    });

    expect(created).toMatchObject({
      title: 'Default Count',
      topic: '',
      episodeCount: SERIES_EPISODE_COUNT_DEFAULT,
      planStatus: 'none',
      plan: null,
      reviewRun: null,
      activeRunId: null,
      episodes: [],
      fieldValues: {},
    });
  });

  it('[REQ-series-001.S2] POST /channels/{missing}/series answers 404 and stores no series row', async () => {
    const rowsBefore = await countSeries(e2e, finance.id);

    const rejected = await http(e2e)
      .post('/channels/ch_missing/series')
      .send({ title: 'Orphan Series' });

    expect(rejected.status).toBe(404);
    expect(rejected.headers['content-type']).toMatch(/^application\/json/);
    expect(rejected.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Channel not found: ch_missing',
    });
    // N1: nothing was stored for the missing channel and the finance channel is untouched.
    expect(await countSeries(e2e, finance.id)).toBe(rowsBefore);
    const orphans = await e2e.database.pool.query(
      'SELECT count(*)::int AS n FROM series WHERE channel_id = $1',
      ['ch_missing'],
    );
    expect(orphans.rows).toEqual([{ n: 0 }]);
  });

  it('[REQ-series-001.S2] GET /channels/{missing}/series answers 404 NOT_FOUND', async () => {
    const response = await http(e2e).get('/channels/ch_missing/series');

    expect(response.status).toBe(404);
    expect(response.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Channel not found: ch_missing',
    });
  });

  it('[REQ-series-001.S1][REQ-series-002.S1] GET /series/{id} returns metadata, plan, review run, ordered episodes and failures', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Full Detail', episodeCount: 3 });
    const runId = await seedSeriesState(e2e, created.id, 'approved');
    // The materialize the worker commits writes the episodes, out of order in the table.
    await e2e.database.pool.query(
      `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
       VALUES ('ep_detail_3', $1, $2, 3, 'Third', 'Q3?', 'P3', 'planned'),
              ('ep_detail_1', $1, $2, 1, 'First', 'Q1?', 'P1', 'planned'),
              ('ep_detail_2', $1, $2, 2, 'Second', 'Q2?', 'P2', 'planned')`,
      [created.id, finance.id],
    );

    const detail = await getSeries(e2e, created.id);

    expect(detail).toMatchObject({
      id: created.id,
      channelId: finance.id,
      title: 'Full Detail',
      episodeCount: 3,
      planStatus: 'approved',
      activeRunId: runId,
      failedTask: null,
      failedError: null,
      fieldDefinitions: [
        expect.objectContaining({ key: 'core-thesis' }),
        expect.objectContaining({ key: 'key-tickers' }),
      ],
      fieldValues: {},
    });
    expect(detail.plan).toMatchObject({ premise: 'Leases hide leverage' });
    expect(detail.reviewRun?.passed).toBe(true);
    // M2: the episodes come back ordered, whatever order the rows were written in.
    expect(
      detail.episodes.map((episode) => [episode.order, episode.title, episode.status]),
    ).toEqual([
      [1, 'First', 'planned'],
      [2, 'Second', 'planned'],
      [3, 'Third', 'planned'],
    ]);

    // The list's planned count matches the detail's episodes.
    expect(summaryOf(await listSeries(e2e, finance.id), created.id)).toMatchObject({
      planStatus: 'approved',
      plannedEpisodeCount: 3,
    });
  });

  it('[REQ-series-001.S1] GET /series/{id} reports the failure columns of a failed plan', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Failed Detail' });
    await seedSeriesState(e2e, created.id, 'failed-checklist');

    const detail = await getSeries(e2e, created.id);

    expect(detail).toMatchObject({
      planStatus: 'failed',
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
      episodes: [],
    });
    expect(detail.reviewRun?.passed).toBe(false);
    expect(summaryOf(await listSeries(e2e, finance.id), created.id)).toMatchObject({
      failedTask: 'series.plan.review',
      plannedEpisodeCount: 0,
    });
  });

  it('[REQ-series-001.S3] GET /channels/{id}/series no longer lists a deleted series', async () => {
    const doomed = await createSeries(e2e, finance.id, { title: 'Short Lived' });
    const survivor = await createSeries(e2e, finance.id, { title: 'Survivor' });

    const deleted = await http(e2e).delete(`/series/${doomed.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toStrictEqual({ ok: true });

    const listed = await listSeries(e2e, finance.id);
    expect(summaryOf(listed, doomed.id)).toBeUndefined();
    expect(summaryOf(listed, survivor.id)).toMatchObject({ title: 'Survivor' });
    // M2/N3: the deleted series answers NOT_FOUND with the stored id named.
    const fetched = await http(e2e).get(`/series/${doomed.id}`);
    expect(fetched.status).toBe(404);
    expect(fetched.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: `Series ${doomed.id} not found`,
    });
  });

  it('[REQ-series-001.S3] DELETE /series/{id} cascades the episodes and every custom field value row', async () => {
    const doomed = await createSeries(e2e, finance.id, { title: 'Cascade Me', episodeCount: 3 });
    // Episodes are the job's writes; seed them the way a materialize leaves them.
    await seedSeriesState(e2e, doomed.id, 'approved');
    const seeded = await e2e.database.pool.query(
      `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
       VALUES
         ('ep_casc_1', $1, $2, 1, 'One', 'Q1?', 'P1', 'planned'),
         ('ep_casc_2', $1, $2, 2, 'Two', 'Q2?', 'P2', 'planned'),
         ('ep_casc_3', $1, $2, 3, 'Three', 'Q3?', 'P3', 'planned')`,
      [doomed.id, finance.id],
    );
    expect(seeded.rowCount).toBe(3);
    await e2e.database.pool.query(
      `INSERT INTO custom_field_values (id, channel_id, entity_level, entity_id, values)
       VALUES ('cfv_series', $1, 'series', $2, '{"tag":"x"}'),
              ('cfv_episode', $1, 'episode', 'ep_casc_1', '{"tag":"y"}')`,
      [finance.id, doomed.id],
    );
    expect(await countEpisodes(e2e, doomed.id)).toBe(3);
    expect(await countRowsWhere(e2e, 'custom_field_values', 'entity_id', doomed.id)).toBe(1);
    expect(await countRowsWhere(e2e, 'custom_field_values', 'entity_id', 'ep_casc_1')).toBe(1);

    const deleted = await http(e2e).delete(`/series/${doomed.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toStrictEqual({ ok: true });

    // N3: nothing of the series is left, and its detail answers NOT_FOUND.
    const fetched = await http(e2e).get(`/series/${doomed.id}`);
    expect(fetched.status).toBe(404);
    expect(fetched.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: `Series ${doomed.id} not found`,
    });
    expect(await countEpisodes(e2e, doomed.id)).toBe(0);
    expect(await countRowsWhere(e2e, 'custom_field_values', 'entity_id', doomed.id)).toBe(0);
    expect(await countRowsWhere(e2e, 'custom_field_values', 'entity_id', 'ep_casc_1')).toBe(0);
    expect(await countRowsWhere(e2e, 'series', 'id', doomed.id)).toBe(0);
  });

  it('[REQ-series-001.S3] DELETE /series/{id} of a nonexistent or already-deleted series answers 404', async () => {
    const doomed = await createSeries(e2e, finance.id, { title: 'Delete Twice' });

    expect((await http(e2e).delete(`/series/${doomed.id}`)).status).toBe(200);
    const twice = await http(e2e).delete(`/series/${doomed.id}`);
    expect(twice.status).toBe(404);
    expect(twice.body as OrpcErrorBody).toMatchObject({ code: 'NOT_FOUND', status: 404 });

    const missing = await http(e2e).delete('/series/ser_missing');
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  it('[REQ-series-001.S4] blank titles and out-of-range counts answer 400 naming the limit and create nothing', async () => {
    const seriesBefore = await countSeries(e2e, finance.id);

    const blank = await http(e2e).post(`/channels/${finance.id}/series`).send({ title: '    ' });
    expect(blank.status).toBe(400);
    const blankBody = blank.body as OrpcErrorBody;
    expect(blankBody).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect(blankBody.data?.issues).toContainEqual(
      expect.objectContaining({ path: ['title'], message: expect.stringContaining('>=1') }),
    );

    for (const episodeCount of [SERIES_EPISODE_COUNT_MIN - 1, SERIES_EPISODE_COUNT_MAX + 1]) {
      const response = await http(e2e)
        .post(`/channels/${finance.id}/series`)
        .send({ title: 'Out of range', episodeCount });
      expect(response.status).toBe(400);
      const body = response.body as OrpcErrorBody;
      expect(body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
      expect(body.data?.issues).toContainEqual(
        expect.objectContaining({
          path: ['episodeCount'],
          message: expect.stringContaining(String(episodeCount < 1 ? 1 : SERIES_EPISODE_COUNT_MAX)),
        }),
      );
    }

    const longTopic = await http(e2e)
      .post(`/channels/${finance.id}/series`)
      .send({ title: 'Long topic', topic: 'a'.repeat(SERIES_TOPIC_MAX_CHARS + 1) });
    expect(longTopic.status).toBe(400);
    expect((longTopic.body as OrpcErrorBody).data?.issues).toContainEqual(
      expect.objectContaining({
        path: ['topic'],
        message: expect.stringContaining(String(SERIES_TOPIC_MAX_CHARS)),
      }),
    );

    const longTitle = await http(e2e)
      .post(`/channels/${finance.id}/series`)
      .send({ title: 'a'.repeat(SERIES_TITLE_MAX_CHARS + 1) });
    expect(longTitle.status).toBe(400);
    expect((longTitle.body as OrpcErrorBody).data?.issues).toContainEqual(
      expect.objectContaining({
        path: ['title'],
        message: expect.stringContaining(String(SERIES_TITLE_MAX_CHARS)),
      }),
    );

    // N4: no refused create wrote a row.
    expect(await countSeries(e2e, finance.id)).toBe(seriesBefore);
  });

  it('[REQ-series-001.S4] PATCH with an out-of-range count answers 400 and leaves the stored series unchanged', async () => {
    const kept = await createSeries(e2e, finance.id, {
      title: 'Kept',
      topic: 'Stored topic',
      episodeCount: 4,
    });
    const before = await snapshot(e2e, kept.id);

    for (const { body: bodyOf, field, limit } of [
      {
        body: () => ({ episodeCount: SERIES_EPISODE_COUNT_MAX + 1 }),
        field: 'episodeCount',
        limit: SERIES_EPISODE_COUNT_MAX,
      },
      {
        body: () => ({ episodeCount: SERIES_EPISODE_COUNT_MIN - 1 }),
        field: 'episodeCount',
        limit: SERIES_EPISODE_COUNT_MIN,
      },
      { body: () => ({ title: '   ' }), field: 'title', limit: 1 },
      {
        body: () => ({ title: 'a'.repeat(SERIES_TITLE_MAX_CHARS + 1) }),
        field: 'title',
        limit: SERIES_TITLE_MAX_CHARS,
      },
      {
        body: () => ({ topic: 'a'.repeat(SERIES_TOPIC_MAX_CHARS + 1) }),
        field: 'topic',
        limit: SERIES_TOPIC_MAX_CHARS,
      },
    ]) {
      const response = await http(e2e).patch(`/series/${kept.id}`).send(bodyOf());
      expect(response.status).toBe(400);
      const body = response.body as OrpcErrorBody;
      expect(body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
      // M5: the rejection names the limit it exceeded, on the field the caller sent.
      expect(body.data?.issues).toContainEqual(
        expect.objectContaining({
          path: [field],
          message: expect.stringContaining(String(limit)),
        }),
      );
      // N4: the stored series (updatedAt included) is unchanged after each refused call.
      expect(await snapshot(e2e, kept.id)).toEqual(before);
    }
  });

  it('[REQ-series-001.S5] PATCH writes only the metadata it names and keeps plan and run state', async () => {
    const created = await createSeries(e2e, finance.id, {
      title: 'Original Title',
      topic: 'Original topic',
      episodeCount: 3,
    });
    const runId = await seedSeriesState(e2e, created.id, 'drafting');
    expect(runId).not.toBeNull();
    const before = await getSeries(e2e, created.id);

    advanceClock(e2e, 1_000);
    const updated = await updateSeries(e2e, created.id, { title: 'Renamed' });

    expect(updated.title).toBe('Renamed');
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
    // N2: every non-metadata field is the stored one, unchanged.
    expect(updated).toMatchObject({
      planStatus: 'drafting',
      plan: before.plan,
      reviewRun: before.reviewRun,
      activeRunId: before.activeRunId,
      failedTask: before.failedTask,
      failedError: before.failedError,
      topic: 'Original topic',
      episodeCount: 3,
      episodes: before.episodes,
    });
  });

  it('[REQ-series-001.S5] PATCH keeps the failure columns of a failed series when only the title changes', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Failed Title' });
    await seedSeriesState(e2e, created.id, 'failed-task');
    const before = await getSeries(e2e, created.id);
    expect(before).toMatchObject({
      planStatus: 'failed',
      failedTask: 'series.plan.review',
      failedError: 'Model timeout',
    });

    const updated = await updateSeries(e2e, created.id, { title: 'Renamed Failed' });

    expect(updated).toMatchObject({
      title: 'Renamed Failed',
      planStatus: 'failed',
      failedTask: 'series.plan.review',
      failedError: 'Model timeout',
      activeRunId: before.activeRunId,
      plan: before.plan,
      reviewRun: before.reviewRun,
    });
  });

  it('[REQ-series-017.S13] PATCH a nonexistent or deleted series answers 404 NOT_FOUND and writes nothing', async () => {
    const missing = await http(e2e).patch('/series/ser_missing').send({ title: 'Nowhere' });
    expect(missing.status).toBe(404);
    expect(missing.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Series ser_missing not found',
    });

    const doomed = await createSeries(e2e, finance.id, { title: 'Gone Soon' });
    const survivor = await createSeries(e2e, finance.id, { title: 'Neighbour' });
    const survivorBefore = await getSeries(e2e, survivor.id);
    await http(e2e).delete(`/series/${doomed.id}`).expect(200);

    const afterDelete = await http(e2e)
      .patch(`/series/${doomed.id}`)
      .send({ title: 'Resurrected' });
    expect(afterDelete.status).toBe(404);
    expect(afterDelete.body as OrpcErrorBody).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(await countRowsWhere(e2e, 'series', 'id', doomed.id)).toBe(0);
    expect(await getSeries(e2e, survivor.id)).toEqual(survivorBefore);
  });

  it('[REQ-series-017.S3] every plan action on a nonexistent series answers 404 NOT_FOUND and writes nothing', async () => {
    const responses = [
      await http(e2e).get('/series/ser_missing'),
      await http(e2e).patch('/series/ser_missing').send({ title: 'Nowhere' }),
      await http(e2e).delete('/series/ser_missing'),
      await http(e2e).post('/series/ser_missing/plan').send({}),
      await http(e2e).post('/series/ser_missing/plan/approve').send({}),
      await http(e2e).post('/series/ser_missing/plan/rework').send({ notes: 'Retry it' }),
      await http(e2e).post('/series/ser_missing/plan/retry').send({}),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.body as OrpcErrorBody).toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Series ser_missing not found',
      });
    }
  });

  it('[REQ-series-002.S1] GET /series/{id} returns the active series-level definitions and the saved values', async () => {
    const channel = await createChannel(e2e, { name: 'Fielded', niche: 'finance' });
    const withFields = await saveDefinitions(
      e2e,
      channel.id,
      'series',
      [
        ...definitionsOf(channel, 'series'),
        { label: 'Target Audience', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
        { label: 'Old Note', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      definitionsOf(channel, 'series'),
    );
    const definitions = definitionsOf(withFields, 'series');
    expect(definitions.map((definition) => definition.key)).toEqual([
      'core-thesis',
      'key-tickers',
      'target-audience-2',
      'old-note',
    ]);

    const series = await createSeries(e2e, channel.id, { title: 'Fielded Series' });
    await setFieldValues(e2e, channel.id, 'series', series.id, {
      'target-audience-2': 'Retail investors',
    });

    const detail = await getSeries(e2e, series.id);
    expect(detail.fieldDefinitions.map((definition) => definition.key)).toEqual([
      'core-thesis',
      'key-tickers',
      'target-audience-2',
      'old-note',
    ]);
    expect(detail.fieldDefinitions.every((definition) => definition.level === 'series')).toBe(true);
    expect(detail.fieldValues).toEqual({ 'target-audience-2': 'Retail investors' });

    // N1: a soft-removed definition is never returned, and its value stays stored.
    await saveDefinitions(e2e, channel.id, 'series', [], definitions);
    const afterRemove = await getSeries(e2e, series.id);
    expect(afterRemove.fieldDefinitions).toEqual([]);
    expect(afterRemove.fieldValues).toEqual({ 'target-audience-2': 'Retail investors' });
  });

  it('[REQ-series-002.S1] GET /series/{id} exposes only active series-level definitions, never another level', async () => {
    const channel = await createChannel(e2e, { name: 'Levels', niche: 'finance' });
    const withChannel = await saveDefinitions(
      e2e,
      channel.id,
      'channel',
      [
        ...definitionsOf(channel, 'channel'),
        { label: 'Tagline', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      definitionsOf(channel, 'channel'),
    );
    const withSeries = await saveDefinitions(
      e2e,
      channel.id,
      'series',
      [
        ...definitionsOf(channel, 'series'),
        { label: 'Series Angle', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      definitionsOf(channel, 'series'),
    );
    expect(definitionsOf(withChannel, 'channel').map((definition) => definition.key)).toEqual([
      'target-audience',
      'disclaimer-tagline',
      'house-tone',
      'tagline',
    ]);
    expect(definitionsOf(withSeries, 'series').map((definition) => definition.key)).toEqual([
      'core-thesis',
      'key-tickers',
      'series-angle',
    ]);

    const series: SeriesDetail = await createSeries(e2e, channel.id, { title: 'Level Scoped' });
    const detail = await getSeries(e2e, series.id);

    expect(detail.fieldDefinitions.map((definition) => [definition.key, definition.level])).toEqual(
      [
        ['core-thesis', 'series'],
        ['key-tickers', 'series'],
        ['series-angle', 'series'],
      ],
    );
    expect(detail.fieldValues).toEqual({});
  });
});
