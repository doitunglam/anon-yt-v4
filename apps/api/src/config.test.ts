import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const env = {
  API_PORT: '4401',
  WEB_PORT: '4402',
  DATABASE_URL: 'postgresql://example.invalid/test',
  REDIS_URL: 'redis://example.invalid',
};

describe('API CORS configuration', () => {
  it('uses only the configured deployment origin', () => {
    expect(loadConfig({ ...env, WEB_ORIGIN: 'https://d-yts.pinekin.dev' }).corsOrigins).toEqual([
      'https://d-yts.pinekin.dev',
    ]);
  });

  it('rejects origins with paths or non-HTTP protocols', () => {
    expect(() => loadConfig({ ...env, WEB_ORIGIN: 'https://example.com/path' })).toThrow();
    expect(() => loadConfig({ ...env, WEB_ORIGIN: 'file:///tmp/example' })).toThrow();
  });

  it('retains local origins when no deployment origin is configured', () => {
    expect(loadConfig(env).corsOrigins).toEqual(['http://localhost:4402', 'http://127.0.0.1:4402']);
  });
});
