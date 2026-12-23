import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { createChannel, http } from '../support/channel-api.js';

const PATH = '/settings/new-item-defaults';

describe('new item defaults HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('stores the sent values and uses them for a channel and series created without them', async () => {
    expect((await http(e2e).get(PATH).expect(200)).body).toEqual({
      language: 'English',
      episodesPerSeries: 5,
    });
    await http(e2e).put(PATH).send({ language: 'French', episodesPerSeries: 7 }).expect(200);

    const channel = await createChannel(e2e, { name: 'Defaulted', niche: 'custom' });
    expect(channel.language).toBe('French');
    const series = await http(e2e)
      .post(`/channels/${channel.id}/series`)
      .send({ title: 'Defaulted' })
      .expect(200);
    expect(series.body.episodeCount).toBe(7);
  });

  it('refuses an empty save and a value outside its range, keeping what is stored', async () => {
    const stored = (await http(e2e).get(PATH).expect(200)).body;
    for (const body of [
      {},
      { episodesPerSeries: 0 },
      { episodesPerSeries: 21 },
      { language: ' ' },
    ]) {
      await http(e2e).put(PATH).send(body).expect(400);
    }
    expect((await http(e2e).get(PATH).expect(200)).body).toEqual(stored);
  });
});
