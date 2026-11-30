import { resolve } from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: resolve(import.meta.dirname, '../../../../.env') });

export interface ApiConfig {
  port: number;
  webPort: number;
  corsOrigins: string[];
  databaseUrl: string;
  redisUrl: string;
  version: string;
  /** Where the worker writes rendered media; served at `/media/*` (REQ-video-017). */
  mediaDir: string;
}

function parsePort(value: string | undefined, name: string): number {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid port for ${name}: ${value}`);
  }
  return parsed;
}

function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function loadConfig(): ApiConfig {
  const port = parsePort(process.env.API_PORT, 'API_PORT');
  const webPort = parsePort(process.env.WEB_PORT, 'WEB_PORT');
  const databaseUrl = requireEnv(process.env.DATABASE_URL, 'DATABASE_URL');
  const redisUrl = requireEnv(process.env.REDIS_URL, 'REDIS_URL');

  return {
    port,
    webPort,
    corsOrigins: [`http://localhost:${webPort}`, `http://127.0.0.1:${webPort}`],
    databaseUrl,
    redisUrl,
    version: process.env.npm_package_version ?? '0.0.1',
    mediaDir: process.env.MEDIA_DIR ?? './.media',
  };
}
