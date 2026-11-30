import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from './support/api-e2e-app.js';

const DESCRIPTION = 'Plain-English breakdowns of public filings and market mechanics.';

describe('channels HTTP API', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-channel-001.S1] POST /channels creates a finance channel and GET /channels/{id} returns it', async () => {
    const created = await request(e2e.app.getHttpServer())
      .post('/channels')
      .send({ name: '  Anon Analyst ', niche: 'finance', description: DESCRIPTION });

    expect(created.status).toBe(200);
    expect(created.headers['content-type']).toMatch(/^application\/json/);
    expect(created.body).toMatchObject({
      name: 'Anon Analyst',
      niche: 'finance',
      language: 'English',
      description: DESCRIPTION,
      planValidation: { valid: true, refusal: null },
    });
    expect(created.body.id).toMatch(/^[0-9a-f-]{36}$/);
    // M1: the Finance preset gives every output type its own id.
    const typeIds: string[] = created.body.outputPlan.types.map((type: { id: string }) => type.id);
    expect(typeIds.length).toBeGreaterThan(1);
    expect(new Set(typeIds).size).toBe(typeIds.length);

    const listed = await request(e2e.app.getHttpServer()).get('/channels').expect(200);
    expect(listed.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: created.body.id, name: 'Anon Analyst' }),
      ]),
    );

    const fetched = await request(e2e.app.getHttpServer())
      .get(`/channels/${created.body.id}`)
      .expect(200);
    expect(fetched.body).toMatchObject({
      id: created.body.id,
      name: 'Anon Analyst',
      niche: 'finance',
      language: 'English',
    });
  });

  it('[REQ-channel-001.S3] POST /channels with a blank name answers 400 and creates nothing', async () => {
    const before = await request(e2e.app.getHttpServer()).get('/channels').expect(200);

    const rejected = await request(e2e.app.getHttpServer())
      .post('/channels')
      .send({ name: '   ', niche: 'finance' });

    expect(rejected.status).toBe(400);
    expect(rejected.headers['content-type']).toMatch(/^application\/json/);
    expect(rejected.body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    // The rejection is reported on the `name` field (the message differs by layer; see worker
    // report: the HTTP schema rejects before the domain check that owns the spec's wording).
    expect(rejected.body.data.issues).toContainEqual(expect.objectContaining({ path: ['name'] }));

    // N1: `channels.list` is unchanged.
    const after = await request(e2e.app.getHttpServer()).get('/channels').expect(200);
    expect(after.body).toEqual(before.body);
  });

  it('[REQ-channel-002.S6] GET /channels/{channelId} answers 404 NOT_FOUND for a channel that does not exist', async () => {
    const response = await request(e2e.app.getHttpServer()).get('/channels/ch_missing');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.body).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Channel not found: ch_missing',
    });
  });
});
