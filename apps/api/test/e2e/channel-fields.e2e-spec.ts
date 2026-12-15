import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  createChannel,
  definitionsOf,
  getChannel,
  advanceClock,
  getFieldValues,
  http,
  saveDefinitions,
  setFieldValues,
  type OrpcErrorBody,
} from '../support/channel-api.js';

const TEXT_FIELD = { kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] } as const;

async function seedEpisode(
  e2e: ApiE2eApp,
  channelId: string,
  episodeId = 'ep_1',
  seriesId?: string,
): Promise<void> {
  let targetSeriesId = seriesId;
  if (!targetSeriesId) {
    const res = await http(e2e)
      .post(`/channels/${channelId}/series`)
      .send({ title: 'Episode fixture series' })
      .expect(200);
    targetSeriesId = (res.body as { id: string }).id;
  }
  await e2e.database.pool.query(
    `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
     VALUES ($1, $2, $3, 1, 'Episode', 'Q?', 'P', 'planned')
     ON CONFLICT (id) DO UPDATE SET series_id = EXCLUDED.series_id, channel_id = EXCLUDED.channel_id`,
    [episodeId, targetSeriesId, channelId],
  );
}

function definitionOf(detail: ChannelDetail, level: string, key: string): FieldDefinition {
  const found = definitionsOf(detail, level as FieldDefinition['level']).find(
    (definition) => definition.key === key,
  );
  if (!found) throw new Error(`the ${level} level has no field ${key}`);
  return found;
}

describe('channel custom fields and values HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-channel-009.S1] PUT fields/{level} slugifies keys and keeps them unique across levels', async () => {
    const created = await createChannel(e2e, { name: 'Slug Keys', niche: 'finance' });

    const withChannel = await saveDefinitions(
      e2e,
      created.id,
      'channel',
      [
        {
          label: 'Viewer Segment',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Who watches',
          givenTo: [],
        },
      ],
      definitionsOf(created, 'channel'),
    );
    expect(definitionOf(withChannel, 'channel', 'viewer-segment')).toMatchObject({
      label: 'Viewer Segment',
      instruction: 'Who watches',
      removed: false,
    });

    const withSeries = await saveDefinitions(
      e2e,
      created.id,
      'series',
      [{ label: 'Viewer Segment', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(withChannel, 'series'),
    );
    expect(definitionOf(withSeries, 'series', 'viewer-segment-2')).toMatchObject({
      label: 'Viewer Segment',
      removed: false,
    });
    expect(
      definitionsOf(withSeries, 'channel')
        .filter((definition) => !definition.removed)
        .map((definition) => definition.key),
    ).toEqual(['viewer-segment']);
  });

  it('[REQ-channel-009.S2] PUT fields/channel rejects an AI-filled definition and changes nothing', async () => {
    const created = await createChannel(e2e, { name: 'Channel Owner Only', niche: 'finance' });
    const withField = await saveDefinitions(
      e2e,
      created.id,
      'channel',
      [{ label: 'Tagline', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(created, 'channel'),
    );
    const before = await getChannel(e2e, created.id);

    const response = await http(e2e)
      .put(`/channels/${created.id}/fields/channel`)
      .send({
        level: 'channel',
        definitions: [
          {
            key: 'tagline',
            label: 'Tagline',
            kind: 'text',
            filledBy: 'ai',
            instruction: '',
            givenTo: [],
          },
        ],
        baseDefinitions: definitionsOf(withField, 'channel'),
      });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'Channel fields are filled by you',
    });

    // N2: definitions and `updatedAt` are unchanged.
    expect(await getChannel(e2e, created.id)).toEqual(before);
  });

  it('[REQ-channel-009.S3] PUT fields/{level} rejects a givenTo that names no output type', async () => {
    const created = await createChannel(e2e, { name: 'No Such Output', niche: 'finance' });
    const before = await getChannel(e2e, created.id);

    const response = await http(e2e)
      .put(`/channels/${created.id}/fields/episode`)
      .send({
        level: 'episode',
        definitions: [
          {
            label: 'Clip Hook',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: ['nonexistent-output-id'],
          },
        ],
        baseDefinitions: definitionsOf(created, 'episode'),
      });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'No output nonexistent-output-id',
    });
    expect((await getChannel(e2e, created.id)).fieldDefinitions).toEqual(before.fieldDefinitions);
  });

  it('[REQ-channel-009.S4] PUT fields/{level} rejects a key listed twice, active, removed or new', async () => {
    const created = await createChannel(e2e, { name: 'Duplicate Keys', niche: 'finance' });
    const twoFields = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        { label: 'Hook', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
        { label: 'Old Hook', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      definitionsOf(created, 'episode'),
    );
    expect(
      definitionsOf(twoFields, 'episode')
        .filter((definition) => !definition.removed)
        .map((definition) => definition.key),
    ).toEqual(['hook', 'old-hook']);

    const softRemoved = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        {
          key: 'hook',
          label: 'Hook',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
      definitionsOf(twoFields, 'episode'),
    );
    expect(definitionOf(softRemoved, 'episode', 'old-hook').removed).toBe(true);
    const before = await getChannel(e2e, created.id);

    const payloads: Array<{ key: string; definitions: Array<Record<string, unknown>> }> = [
      {
        key: 'hook',
        definitions: [
          { key: 'hook', label: 'Hook', ...TEXT_FIELD },
          { key: 'hook', label: 'Hook copy', ...TEXT_FIELD },
        ],
      },
      {
        key: 'old-hook',
        definitions: [
          { key: 'old-hook', label: 'Old Hook', ...TEXT_FIELD },
          { key: 'old-hook', label: 'Old Hook copy', ...TEXT_FIELD },
        ],
      },
      {
        key: 'fresh',
        definitions: [
          { key: 'fresh', label: 'Fresh', ...TEXT_FIELD },
          { key: 'fresh', label: 'Fresh copy', ...TEXT_FIELD },
        ],
      },
    ];

    for (const payload of payloads) {
      const response = await http(e2e)
        .put(`/channels/${created.id}/fields/episode`)
        .send({
          level: 'episode',
          definitions: payload.definitions,
          baseDefinitions: definitionsOf(before, 'episode'),
        });
      expect(response.status).toBe(400);
      expect((response.body as OrpcErrorBody).message).toBe(`Field ${payload.key} listed twice`);
      // N2: nothing changed after each rejected call.
      expect(await getChannel(e2e, created.id)).toEqual(before);
    }
  });

  it('[REQ-channel-010.S1] omitting a definition soft-removes it and restoring keeps the stored value', async () => {
    const created = await createChannel(e2e, { name: 'Soft Remove', niche: 'finance' });
    const withTagline = await saveDefinitions(
      e2e,
      created.id,
      'channel',
      [{ label: 'Tagline', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(created, 'channel'),
    );
    await setFieldValues(e2e, created.id, 'channel', created.id, { tagline: 'Follow the money' });

    const removedOnce = await saveDefinitions(
      e2e,
      created.id,
      'channel',
      [],
      definitionsOf(withTagline, 'channel'),
    );
    const removedTwice = await saveDefinitions(
      e2e,
      created.id,
      'channel',
      [],
      definitionsOf(removedOnce, 'channel'),
    );
    expect(definitionOf(removedTwice, 'channel', 'tagline').removed).toBe(true);

    // N1: the value is preserved while the definition is removed.
    expect((await getFieldValues(e2e, created.id, 'channel', created.id)).values).toEqual({
      tagline: 'Follow the money',
    });

    const restored = await saveDefinitions(
      e2e,
      created.id,
      'channel',
      [
        {
          key: 'tagline',
          label: 'Channel Tagline',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
      definitionsOf(removedTwice, 'channel'),
    );

    expect(definitionOf(restored, 'channel', 'tagline')).toMatchObject({
      label: 'Channel Tagline',
      removed: false,
    });
    expect(restored.channelFieldValues).toEqual({ tagline: 'Follow the money' });
    expect((await getFieldValues(e2e, created.id, 'channel', created.id)).values).toEqual({
      tagline: 'Follow the money',
    });
  });

  it('[REQ-channel-011.S1] GET/PUT field-values merges named keys and null clears one on every level', async () => {
    const created = await createChannel(e2e, { name: 'Values Lifecycle', niche: 'finance' });
    await saveDefinitions(
      e2e,
      created.id,
      'channel',
      [{ label: 'Voice Tone', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(created, 'channel'),
    );
    await saveDefinitions(
      e2e,
      created.id,
      'series',
      [{ label: 'Arc', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(created, 'series'),
    );
    await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        { label: 'Stock Tickers', kind: 'lines', filledBy: 'owner', instruction: '', givenTo: [] },
        { label: 'Angle', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      definitionsOf(created, 'episode'),
    );

    const channelValues = await setFieldValues(e2e, created.id, 'channel', created.id, {
      'voice-tone': 'Dry, analytical',
    });
    // M1/M5: the body names the channel, the level and the entity, and carries the stored map.
    expect(channelValues).toStrictEqual({
      channelId: created.id,
      level: 'channel',
      entityId: created.id,
      values: { 'voice-tone': 'Dry, analytical' },
    });

    const seriesRes = await http(e2e)
      .post(`/channels/${created.id}/series`)
      .send({ title: 'Arc series' })
      .expect(200);
    const seriesId = (seriesRes.body as { id: string }).id;
    await seedEpisode(e2e, created.id, 'ep_1', seriesId);

    const seriesValues = await setFieldValues(e2e, created.id, 'series', seriesId, {
      arc: 'Regulatory fallout',
    });
    expect(seriesValues).toStrictEqual({
      channelId: created.id,
      level: 'series',
      entityId: seriesId,
      values: { arc: 'Regulatory fallout' },
    });

    const episodeValues = await setFieldValues(e2e, created.id, 'episode', 'ep_1', {
      'stock-tickers': ['NVDA', 'MSFT'],
      angle: 'Margins',
    });
    expect(episodeValues).toStrictEqual({
      channelId: created.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { 'stock-tickers': ['NVDA', 'MSFT'], angle: 'Margins' },
    });

    expect(await getFieldValues(e2e, created.id, 'channel', created.id)).toStrictEqual({
      channelId: created.id,
      level: 'channel',
      entityId: created.id,
      values: { 'voice-tone': 'Dry, analytical' },
    });
    expect(await getFieldValues(e2e, created.id, 'series', seriesId)).toStrictEqual({
      channelId: created.id,
      level: 'series',
      entityId: seriesId,
      values: { arc: 'Regulatory fallout' },
    });
    expect(await getFieldValues(e2e, created.id, 'episode', 'ep_1')).toStrictEqual({
      channelId: created.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { 'stock-tickers': ['NVDA', 'MSFT'], angle: 'Margins' },
    });

    // M2, N3: clearing one key touches only that key, on that entity.
    const cleared = await setFieldValues(e2e, created.id, 'episode', 'ep_1', {
      'stock-tickers': null,
    });
    expect(cleared).toStrictEqual({
      channelId: created.id,
      level: 'episode',
      entityId: 'ep_1',
      values: { angle: 'Margins' },
    });
    expect((await getFieldValues(e2e, created.id, 'episode', 'ep_1')).values).toStrictEqual({
      angle: 'Margins',
    });
    // Another level and another entity of the same level are untouched.
    expect((await getFieldValues(e2e, created.id, 'series', seriesId)).values).toStrictEqual({
      arc: 'Regulatory fallout',
    });
    expect((await getFieldValues(e2e, created.id, 'channel', created.id)).values).toStrictEqual({
      'voice-tone': 'Dry, analytical',
    });
    // M5: `channels.get` reports the channel-level entity's stored values.
    expect((await getChannel(e2e, created.id)).channelFieldValues).toStrictEqual({
      'voice-tone': 'Dry, analytical',
    });
  });

  it('[REQ-channel-011.S2] PUT field-values rejects a wrong value kind and an unknown key', async () => {
    const created = await createChannel(e2e, { name: 'Value Kinds', niche: 'finance' });
    await seedEpisode(e2e, created.id);
    await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [{ label: 'Stock Tickers', kind: 'lines', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(created, 'episode'),
    );

    const wrongKind = await http(e2e)
      .put(`/channels/${created.id}/field-values/episode/ep_1`)
      .send({ level: 'episode', entityId: 'ep_1', values: { 'stock-tickers': 'NVDA' } });
    expect(wrongKind.status).toBe(400);
    expect(wrongKind.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'Stock Tickers takes lines',
    });

    const unknownKey = await http(e2e)
      .put(`/channels/${created.id}/field-values/episode/ep_1`)
      .send({ level: 'episode', entityId: 'ep_1', values: { 'unknown-key': 'x' } });
    expect(unknownKey.status).toBe(400);
    expect(unknownKey.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'No field unknown-key',
    });

    expect((await getFieldValues(e2e, created.id, 'episode', 'ep_1')).values).toEqual({});
  });

  it('[REQ-channel-011.S3] a patch with one bad key stores none of its keys', async () => {
    const created = await createChannel(e2e, { name: 'Atomic Patch', niche: 'finance' });
    await seedEpisode(e2e, created.id);
    await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        { label: 'Stock Tickers', kind: 'lines', filledBy: 'owner', instruction: '', givenTo: [] },
        { label: 'Angle', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      definitionsOf(created, 'episode'),
    );
    await setFieldValues(e2e, created.id, 'episode', 'ep_1', { angle: 'Margins' });

    const response = await http(e2e)
      .put(`/channels/${created.id}/field-values/episode/ep_1`)
      .send({
        level: 'episode',
        entityId: 'ep_1',
        values: { angle: 'Costs', 'stock-tickers': 'NVDA' },
      });

    expect(response.status).toBe(400);
    expect((response.body as OrpcErrorBody).message).toBe('Stock Tickers takes lines');
    // N1: the whole patch is rejected, so `angle` keeps its stored value.
    expect((await getFieldValues(e2e, created.id, 'episode', 'ep_1')).values).toEqual({
      angle: 'Margins',
    });
  });

  it('[REQ-channel-011.S4] a soft-removed definition takes no value', async () => {
    const created = await createChannel(e2e, { name: 'Removed Field', niche: 'finance' });
    await seedEpisode(e2e, created.id);
    const both = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        { label: 'Stock Tickers', kind: 'lines', filledBy: 'owner', instruction: '', givenTo: [] },
        { label: 'Angle', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      definitionsOf(created, 'episode'),
    );
    await setFieldValues(e2e, created.id, 'episode', 'ep_1', {
      'stock-tickers': ['NVDA'],
      angle: 'Margins',
    });

    const withoutAngle = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        {
          key: 'stock-tickers',
          label: 'Stock Tickers',
          kind: 'lines',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
      definitionsOf(both, 'episode'),
    );
    expect(definitionOf(withoutAngle, 'episode', 'angle').removed).toBe(true);
    const before = await getFieldValues(e2e, created.id, 'episode', 'ep_1');

    const response = await http(e2e)
      .put(`/channels/${created.id}/field-values/episode/ep_1`)
      .send({ level: 'episode', entityId: 'ep_1', values: { angle: 'Costs' } });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
      message: 'No field angle',
    });
    expect((await getFieldValues(e2e, created.id, 'episode', 'ep_1')).values).toEqual(
      before.values,
    );
  });

  it('[REQ-channel-023.S1] a stale definitions save answers 409, other levels still save, a refetch retry succeeds', async () => {
    const created = await createChannel(e2e, { name: 'Stale Definitions', niche: 'finance' });
    const withHook = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [{ label: 'Hook', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(created, 'episode'),
    );
    const withArc = await saveDefinitions(
      e2e,
      created.id,
      'series',
      [{ label: 'Arc', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(withHook, 'series'),
    );
    const e0 = definitionsOf(withHook, 'episode');
    const s0 = definitionsOf(withArc, 'series');

    // Tab A relabels the episode field.
    await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        {
          key: 'hook',
          label: 'Opening Hook',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
      ],
      e0,
    );

    // Tab B saves on the level it read before that relabel.
    const stale = await http(e2e)
      .put(`/channels/${created.id}/fields/episode`)
      .send({
        level: 'episode',
        definitions: [
          {
            key: 'hook',
            label: 'Hook',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          { label: 'Angle', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
        ],
        baseDefinitions: e0,
      });

    expect(stale.status).toBe(409);
    expect(stale.headers['content-type']).toMatch(/^application\/json/);
    expect(stale.body).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Field definitions changed elsewhere',
    });

    // N1, N2: the relabel stands and no `angle` definition was added.
    const afterConflict = await getChannel(e2e, created.id);
    expect(definitionsOf(afterConflict, 'episode').filter((d) => !d.removed)).toEqual([
      expect.objectContaining({ key: 'hook', label: 'Opening Hook', removed: false }),
    ]);

    // Only the targeted level is compared, so the series save on S0 still succeeds.
    const seriesSave = await saveDefinitions(
      e2e,
      created.id,
      'series',
      [
        { key: 'arc', label: 'Arc', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
        { label: 'Season', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      s0,
    );
    expect(
      definitionsOf(seriesSave, 'series')
        .filter((definition) => !definition.removed)
        .map((definition) => definition.key)
        .sort(),
    ).toEqual(['arc', 'season']);

    // A refetch and retry on the current level succeeds.
    const e1 = definitionsOf(afterConflict, 'episode');
    const retried = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [
        {
          key: 'hook',
          label: 'Opening Hook',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
        },
        { label: 'Angle', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
      ],
      e1,
    );
    expect(
      definitionsOf(retried, 'episode')
        .filter((definition) => !definition.removed)
        .map((definition) => definition.key)
        .sort(),
    ).toEqual(['angle', 'hook']);
    expect(
      definitionsOf(retried, 'episode')
        .filter((definition) => ['angle', 'hook'].includes(definition.key))
        .every((definition) => !definition.removed),
    ).toBe(true);
  });

  it('[REQ-channel-023.S1] two simultaneous definitions saves on the same base let exactly one win', async () => {
    const created = await createChannel(e2e, { name: 'Concurrent Definitions', niche: 'finance' });
    const baseEpisode = definitionsOf(created, 'episode');

    // Two requests in flight on the same base: whichever commits second must see the level moved
    // and answer CONFLICT. This proves the HTTP contract for an in-flight pair; the controlled
    // interleaving races themselves are the IT layer's job (spec-standard §3).
    const [hookSave, angleSave] = await Promise.all([
      http(e2e)
        .put(`/channels/${created.id}/fields/episode`)
        .send({
          level: 'episode',
          definitions: [
            { label: 'Hook', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
          ],
          baseDefinitions: baseEpisode,
        }),
      http(e2e)
        .put(`/channels/${created.id}/fields/episode`)
        .send({
          level: 'episode',
          definitions: [
            { label: 'Angle', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
          ],
          baseDefinitions: baseEpisode,
        }),
    ]);

    expect([hookSave.status, angleSave.status].sort()).toEqual([200, 409]);
    const conflict = hookSave.status === 409 ? hookSave : angleSave;
    expect(conflict.body).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Field definitions changed elsewhere',
    });

    // N2: only the winning save is stored, once; the rejected one added nothing.
    const stored = await getChannel(e2e, created.id);
    const episodeKeys = definitionsOf(stored, 'episode')
      .filter((definition) => !definition.removed)
      .map((definition) => definition.key);
    expect(episodeKeys).toEqual([hookSave.status === 200 ? 'hook' : 'angle']);
    expect(new Set(episodeKeys).size).toBe(episodeKeys.length);
  });

  it('[REQ-channel-023.S6] PUT fields/{level} without baseDefinitions answers 400 and writes nothing', async () => {
    const created = await createChannel(e2e, { name: 'No Base Definitions', niche: 'finance' });
    const withHook = await saveDefinitions(
      e2e,
      created.id,
      'episode',
      [{ label: 'Hook', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] }],
      definitionsOf(created, 'episode'),
    );
    advanceClock(e2e, 1_000);
    const before = await getChannel(e2e, created.id);

    const response = await http(e2e)
      .put(`/channels/${created.id}/fields/episode`)
      .send({
        level: 'episode',
        definitions: [
          {
            key: 'hook',
            label: 'Opening Hook',
            kind: 'text',
            filledBy: 'owner',
            instruction: '',
            givenTo: [],
          },
          { label: 'Angle', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [] },
        ],
      });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect((response.body as OrpcErrorBody).data?.issues).toContainEqual(
      expect.objectContaining({ path: ['baseDefinitions'] }),
    );

    // N4: the episode level is still exactly `hook`; no `angle` exists and no label changed.
    const stored = await getChannel(e2e, created.id);
    expect(definitionsOf(stored, 'episode')).toEqual(definitionsOf(withHook, 'episode'));
    expect(
      definitionsOf(stored, 'episode')
        .filter((definition) => !definition.removed)
        .map((definition) => definition.label),
    ).toEqual(['Hook']);
    expect(stored.updatedAt).toBe(before.updatedAt);
  });

  it('[REQ-channel-031.S2] POST /channels seeds niche custom-field presets with slugged keys and keeps plan valid', async () => {
    const finance = await createChannel(e2e, { name: 'Macro Brief', niche: 'finance' });
    expect(finance.planValidation.valid).toBe(true);
    expect(finance.fieldDefinitions.map((d) => [d.level, d.key, d.label])).toEqual([
      ['channel', 'target-audience', 'Target audience'],
      ['channel', 'disclaimer-tagline', 'Disclaimer tagline'],
      ['channel', 'house-tone', 'House tone'],
      ['series', 'core-thesis', 'Core thesis'],
      ['series', 'key-tickers', 'Key tickers'],
      ['episode', 'episode-angle', 'Episode angle'],
      ['episode', 'primary-sources', 'Primary sources'],
      ['episode', 'key-numbers', 'Key numbers'],
    ]);
    expect(
      finance.fieldDefinitions.every(
        (d) => d.filledBy === 'owner' && d.givenTo.length === 0 && d.removed === false,
      ),
    ).toBe(true);

    const custom = await createChannel(e2e, { name: 'Lab Channel', niche: 'custom' });
    expect(custom.fieldDefinitions.map((d) => [d.level, d.key, d.label])).toEqual([
      ['channel', 'target-audience', 'Target audience'],
      ['channel', 'house-tone', 'House tone'],
      ['series', 'series-premise', 'Series premise'],
      ['episode', 'episode-focus', 'Episode focus'],
    ]);
    expect(
      custom.fieldDefinitions.every(
        (d) => d.filledBy === 'owner' && d.givenTo.length === 0 && d.removed === false,
      ),
    ).toBe(true);
  });
});
