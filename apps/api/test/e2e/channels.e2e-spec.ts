import { LEAN_DESCRIPTION_ERROR, type ChannelSummary } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  countChannels,
  countChannelsForRequest,
  countFieldValueRows,
  createChannel,
  definitionsOf,
  getChannel,
  advanceClock,
  http,
  listChannels,
  saveDefinitions,
  savePlan,
  setFieldValues,
  type OrpcErrorBody,
} from '../support/channel-api.js';

const DESCRIPTION = 'Plain-English breakdowns of public filings and market mechanics.';
const FINANCE_TYPE_NAMES = [
  'Series plan',
  'Research',
  'Clippings',
  'Script',
  'Disclaimer',
  'Voice-over',
  'Shot list',
  'Moves',
  'Cut renders',
  'Video',
  'Package',
  'Thumbnail A',
  'Thumbnail B',
  'Shorts',
];

/** One channel's summary as `channels.list` reports it (REQ-channel-001.S3, 008.S2). */
function summaryOf(list: ChannelSummary[], channelId: string): ChannelSummary | undefined {
  return list.find((summary) => summary.id === channelId);
}

describe('channels HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-channel-001.S1] POST /channels creates a finance channel and GET /channels/{id} returns it', async () => {
    const created = await createChannel(e2e, {
      name: '  Anon Analyst ',
      niche: 'finance',
      description: DESCRIPTION,
    });

    expect(created).toMatchObject({
      name: 'Anon Analyst',
      niche: 'finance',
      language: 'English',
      description: DESCRIPTION,
      planValidation: { valid: true, refusal: null },
    });
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    // M1: the Finance preset is the 14-type plan in step order, every type with its own id.
    expect(created.outputPlan.types.map((type) => type.name)).toEqual(FINANCE_TYPE_NAMES);
    const typeIds = created.outputPlan.types.map((type) => type.id);
    expect(new Set(typeIds).size).toBe(14);

    const listed = await listChannels(e2e);
    expect(summaryOf(listed, created.id)).toStrictEqual({
      id: created.id,
      name: 'Anon Analyst',
      niche: 'finance',
      description: DESCRIPTION,
      language: 'English',
      outputCount: 14,
      planValid: true,
      planRefusal: null,
      ownerGateCount: 5,
      fullVibe: false,
      fieldCount: 8,
      activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    });

    const fetched = await getChannel(e2e, created.id);
    expect(fetched.fieldDefinitions).toHaveLength(8);
    expect(fetched).toMatchObject({
      id: created.id,
      name: 'Anon Analyst',
      niche: 'finance',
      language: 'English',
      description: DESCRIPTION,
      // Item 1.4: the detail carries the derived review map, the fields and the activity.
      fieldDefinitions: created.fieldDefinitions,
      channelFieldValues: {},
      activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      reviewMap: {
        fullVibe: false,
        steps: [
          { step: 'topic', mode: 'owner', outputCount: 1, ownerApprovedCount: 1 },
          { step: 'investigation', mode: 'owner', outputCount: 2, ownerApprovedCount: 1 },
          { step: 'script', mode: 'owner', outputCount: 4, ownerApprovedCount: 1 },
          { step: 'material', mode: 'owner', outputCount: 2, ownerApprovedCount: 1 },
          { step: 'assembly', mode: 'owner', outputCount: 5, ownerApprovedCount: 1 },
        ],
      },
    });
  });

  it('[REQ-channel-001.S2] POST /channels creates a custom channel with an empty, invalid plan', async () => {
    const created = await createChannel(e2e, { name: 'Lab Channel', niche: 'custom' });

    expect(created.outputPlan).toStrictEqual({ types: [], salvage: 'ai' });
    expect(created.planValidation).toMatchObject({ valid: false, refusal: 'No outputs' });

    const fetched = await getChannel(e2e, created.id);
    expect(fetched.outputPlan.types).toEqual([]);
    expect(fetched.planValidation.refusal).toBe('No outputs');
  });

  it('[REQ-channel-001.S3] POST /channels with a blank name answers 400 with the spec message and creates nothing', async () => {
    const before = await listChannels(e2e);
    const rowsBefore = await countChannels(e2e);

    const rejected = await http(e2e).post('/channels').send({ name: '   ', niche: 'finance' });

    expect(rejected.status).toBe(400);
    expect(rejected.headers['content-type']).toMatch(/^application\/json/);
    // N1: the call is rejected with `"Channel name is required"` (design → API errors).
    expect(rejected.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'Channel name is required',
    });

    // N1: `channels.list` is unchanged and no channel row was added.
    expect(await listChannels(e2e)).toEqual(before);
    expect(await countChannels(e2e)).toBe(rowsBefore);
  });

  it('[REQ-channel-002.S1] PATCH /channels/{id} stores trimmed metadata and advances updatedAt', async () => {
    const created = await createChannel(e2e, { name: 'Before Update', niche: 'custom' });
    advanceClock(e2e, 1_000);

    const response = await http(e2e)
      .patch(`/channels/${created.id}`)
      .send({
        name: '  Macro Brief  ',
        language: ' English ',
        description: '  Weekly macro explainers. Built from primary filings.  ',
      })
      .expect(200);

    expect(response.body).toMatchObject({
      id: created.id,
      name: 'Macro Brief',
      language: 'English',
      description: 'Weekly macro explainers. Built from primary filings.',
    });
    const fetched = await getChannel(e2e, created.id);
    expect(fetched.name).toBe('Macro Brief');
    expect(fetched.description).toBe('Weekly macro explainers. Built from primary filings.');
    // M1: `updatedAt` advances by exactly the time the controllable clock moved.
    expect(fetched.updatedAt).toBe(new Date(Date.parse(created.updatedAt) + 1_000).toISOString());
  });

  it('[REQ-channel-002.S3] PATCH /channels/{id} rejects four or more sentences and changes nothing', async () => {
    const created = await createChannel(e2e, { name: 'Lean Guard', niche: 'custom' });
    const before = await http(e2e)
      .patch(`/channels/${created.id}`)
      .send({ description: 'Short.' })
      .expect(200);

    const rejectedDescriptions = [
      'CPI hit 3.1%. PCE hit 2.8%. GDP grew 2.1%. Jobs beat.',
      'Up? Down! Flat. Again.',
      'They said "buy." We said "sell." Rates fell. Then rose.',
      'Wait… Rates fell. Then rose. Again.',
      'Wait... Rates fell. Then rose. Again.',
    ];

    for (const description of rejectedDescriptions) {
      const response = await http(e2e).patch(`/channels/${created.id}`).send({ description });
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
      expect((response.body as OrpcErrorBody).data?.issues).toContainEqual(
        expect.objectContaining({ path: ['description'], message: LEAN_DESCRIPTION_ERROR }),
      );

      // N4: the stored channel, `updatedAt` included, is unchanged after each call.
      const after = await getChannel(e2e, created.id);
      expect(after).toEqual(before.body);
    }
  });

  it('[REQ-channel-002.S4] PATCH /channels/{id} rejects 501 characters and accepts exactly 500', async () => {
    const created = await createChannel(e2e, { name: 'Char Boundary', niche: 'custom' });
    const before = await getChannel(e2e, created.id);

    const tooLong = await http(e2e)
      .patch(`/channels/${created.id}`)
      .send({ description: 'a'.repeat(501) });
    expect(tooLong.status).toBe(400);
    expect((tooLong.body as OrpcErrorBody).data?.issues).toContainEqual(
      expect.objectContaining({ path: ['description'], message: LEAN_DESCRIPTION_ERROR }),
    );
    expect(await getChannel(e2e, created.id)).toEqual(before);

    const boundary = await http(e2e)
      .patch(`/channels/${created.id}`)
      .send({ description: 'a'.repeat(500) })
      .expect(200);
    expect((boundary.body as { description: string }).description).toHaveLength(500);
    expect((await getChannel(e2e, created.id)).description).toHaveLength(500);
  });

  it('[REQ-channel-002.S5] PATCH /channels/{id} with only language leaves name and description alone', async () => {
    const created = await createChannel(e2e, {
      name: 'Anon Analyst',
      niche: 'custom',
      description: 'Filings explained.',
    });

    const updated = await http(e2e)
      .patch(`/channels/${created.id}`)
      .send({ language: 'German' })
      .expect(200);

    expect(updated.body).toMatchObject({
      language: 'German',
      name: 'Anon Analyst',
      description: 'Filings explained.',
    });
    const fetched = await getChannel(e2e, created.id);
    expect(fetched.name).toBe('Anon Analyst');
    expect(fetched.description).toBe('Filings explained.');
  });

  it('[REQ-channel-002.S6] every channel operation on a nonexistent channel answers 404 NOT_FOUND', async () => {
    const channelsBefore = await countChannels(e2e);
    const valuesBefore = await e2e.database.pool.query(
      'SELECT count(*)::int AS n FROM custom_field_values',
    );

    const responses = [
      await http(e2e).get('/channels/ch_missing'),
      await http(e2e).patch('/channels/ch_missing').send({ name: 'Nowhere' }),
      await http(e2e)
        .put('/channels/ch_missing/output-plan')
        .send({
          types: [],
          basePlan: { types: [], salvage: 'ai' },
        }),
      await http(e2e)
        .put('/channels/ch_missing/review-map/script')
        .send({ step: 'script', mode: 'auto' }),
      await http(e2e)
        .put('/channels/ch_missing/fields/channel')
        .send({ level: 'channel', definitions: [], baseDefinitions: [] }),
      await http(e2e).get('/channels/ch_missing/field-values/channel/ch_missing'),
      await http(e2e)
        .put('/channels/ch_missing/field-values/channel/ch_missing')
        .send({ level: 'channel', entityId: 'ch_missing', values: { tagline: 'x' } }),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.body).toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Channel not found: ch_missing',
      });
    }

    // The delete goes last so it cannot shadow the reads above; it answers NOT_FOUND too.
    const deleted = await http(e2e).delete('/channels/ch_missing');
    expect(deleted.status).toBe(404);
    expect(deleted.body).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Channel not found: ch_missing',
    });

    // M3: no channel and no `custom_field_values` row was created.
    expect(await countChannels(e2e)).toBe(channelsBefore);
    const valuesAfter = await e2e.database.pool.query(
      'SELECT count(*)::int AS n FROM custom_field_values',
    );
    expect(valuesAfter.rows).toEqual(valuesBefore.rows);
  });

  it('[REQ-channel-003.S1] DELETE /channels/{id} removes the channel and its field values', async () => {
    const created = await createChannel(e2e, { name: 'Doomed', niche: 'custom' });
    await saveDefinitions(
      e2e,
      created.id,
      'channel',
      [{ label: 'Tagline', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(created, 'channel'),
    );
    await setFieldValues(e2e, created.id, 'channel', created.id, { tagline: 'Follow the money' });
    expect(await countFieldValueRows(e2e, created.id)).toBe(1);

    const deleted = await http(e2e).delete(`/channels/${created.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toStrictEqual({ ok: true });

    // M1: every later read and the second delete fail with oRPC NOT_FOUND.
    const goneResponses = [
      await http(e2e).get(`/channels/${created.id}`),
      await http(e2e).get(`/channels/${created.id}/field-values/channel/${created.id}`),
      await http(e2e).delete(`/channels/${created.id}`),
    ];
    for (const response of goneResponses) {
      expect(response.status).toBe(404);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.body).toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
        message: `Channel not found: ${created.id}`,
      });
    }
    expect(summaryOf(await listChannels(e2e), created.id)).toBeUndefined();
    expect(await countFieldValueRows(e2e, created.id)).toBe(0);
  });

  it('[REQ-channel-003.S3] DELETE /channels/{id} of a nonexistent channel answers 404 and leaves others alone', async () => {
    const survivor = await createChannel(e2e, { name: 'Survivor', niche: 'custom' });
    const before = await getChannel(e2e, survivor.id);

    const response = await http(e2e).delete('/channels/ch_missing');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Channel not found: ch_missing',
    });
    expect(await getChannel(e2e, survivor.id)).toEqual(before);
  });

  it('[REQ-channel-021.S1] a repeated POST /channels with the same requestId returns the first channel', async () => {
    const first = await createChannel(e2e, {
      name: 'Macro Watch',
      niche: 'finance',
      requestId: 'req-1',
    });
    const repeat = await http(e2e)
      .post('/channels')
      .send({ name: 'Macro Watch', niche: 'finance', requestId: 'req-1' });

    expect(repeat.status).toBe(200);
    expect(repeat.body.id).toBe(first.id);
    expect(await countChannelsForRequest(e2e, 'req-1')).toBe(1);
  });

  it('[REQ-channel-021.S3] the same requestId with a different payload answers 409 CONFLICT', async () => {
    const first = await createChannel(e2e, {
      name: 'Macro Watch',
      niche: 'finance',
      requestId: 'req-3',
    });

    const conflict = await http(e2e)
      .post('/channels')
      .send({ name: 'Other', niche: 'custom', requestId: 'req-3' });

    expect(conflict.status).toBe(409);
    expect(conflict.headers['content-type']).toMatch(/^application\/json/);
    expect(conflict.body).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Request req-3 already created a different channel',
    });
    // N1: still exactly one channel row for req-3, and it is the first one.
    expect(await countChannelsForRequest(e2e, 'req-3')).toBe(1);
    expect(await getChannel(e2e, first.id)).toMatchObject({
      name: 'Macro Watch',
      niche: 'finance',
    });
  });

  it('[REQ-channel-021.S4] different or missing requestIds create separate channels', async () => {
    const created = [
      await createChannel(e2e, { name: 'Twin', niche: 'custom', requestId: 'req-a' }),
      await createChannel(e2e, { name: 'Twin', niche: 'custom', requestId: 'req-b' }),
      await createChannel(e2e, { name: 'Twin', niche: 'custom' }),
      await createChannel(e2e, { name: 'Twin', niche: 'custom' }),
    ];

    const ids = new Set(created.map((channel) => channel.id));
    expect(ids.size).toBe(4);
    const twins = (await listChannels(e2e)).filter((summary) => summary.name === 'Twin');
    expect(twins.map((summary) => summary.id).sort()).toEqual([...ids].sort());
  });

  it('[REQ-channel-007.S5] an invalid plan never shows as ready on GET /channels/{id} or GET /channels', async () => {
    const created = await createChannel(e2e, { name: 'Not Ready', niche: 'finance' });
    const withoutResearch = created.outputPlan.types.filter((type) => type.name !== 'Research');

    const saved = await savePlan(e2e, created.id, {
      types: withoutResearch,
      basePlan: created.outputPlan,
    });
    expect(saved.planValidation.valid).toBe(false);

    const fetched = await getChannel(e2e, created.id);
    expect(fetched.planValidation.valid).toBe(false);
    expect(fetched.planValidation.refusal).toBe('Clippings needs Fact sheet');

    const summary = summaryOf(await listChannels(e2e), created.id);
    expect(summary).toMatchObject({
      planValid: false,
      planRefusal: fetched.planValidation.refusal,
    });
  });
});
