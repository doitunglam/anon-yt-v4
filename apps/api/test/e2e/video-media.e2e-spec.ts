import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeMediaE2eApp,
  createMediaE2eApp,
  writeMedia,
  type MediaE2eApp,
} from '../support/video-media.js';

/**
 * `src/main.ts` serves the worker's rendered media (`MEDIA_DIR`) at `/media/*`
 * (REQ-video-017: "API serves `MEDIA_DIR` at `/media/*`"), which is how the episode page's
 * chapter audio and **Download draft** link resolve (REQ-video-013.S1, REQ-video-016.S2).
 *
 * The suite boots the app exactly the way `main.ts` does (a `NestExpressApplication` with the
 * static handler mounted before `init()`) against its own throwaway database and a temporary
 * media directory, so it never reads or writes the owner's `.media` folder.
 */
describe('episode media HTTP API', () => {
  let e2e: MediaE2eApp;

  beforeAll(async () => {
    e2e = await createMediaE2eApp(mkdtempSync(join(tmpdir(), 'aio-video-media-')));
  });

  afterAll(async () => {
    const dir = e2e?.mediaDir;
    await closeMediaE2eApp(e2e);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('[REQ-video-017.S1] GET /media/episodes/{id}/draft.mp4 serves the rendered draft the Video output names', async () => {
    const url = writeMedia(e2e.mediaDir, 'episodes/ep_media/draft.mp4', 'draft-bytes');

    const response = await request(e2e.app.getHttpServer()).get(url);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('video/mp4');
    expect(response.headers['content-length']).toBe(String('draft-bytes'.length));
    expect(response.body.toString('utf8')).toBe('draft-bytes');
  });

  it('[REQ-video-013.S1] GET /media/episodes/{id}/chapter-<n>.wav serves the voice-over chapter audio', async () => {
    const url = writeMedia(e2e.mediaDir, 'episodes/ep_media/chapter-1.wav', 'silent-wav');

    const response = await request(e2e.app.getHttpServer()).get(url);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('audio/wav');
    expect(response.body.toString('utf8')).toBe('silent-wav');
    // The path the `voice-over` output stores is the one the API answers (`audioRef`).
    expect(url).toBe('/media/episodes/ep_media/chapter-1.wav');
  });

  it('[REQ-video-017.S1] GET /media of a file the worker has not rendered answers 404 and nothing else is exposed', async () => {
    writeMedia(e2e.mediaDir, 'episodes/ep_media/draft.mp4', 'draft-bytes');

    const missing = await request(e2e.app.getHttpServer()).get(
      '/media/episodes/ep_media/draft-2.mp4',
    );
    expect(missing.status).toBe(404);

    // Only `/media/*` is served: the same bytes are not reachable outside the prefix.
    const outside = await request(e2e.app.getHttpServer()).get('/episodes/ep_media/draft.mp4');
    expect(outside.status).toBe(404);
  });
});
