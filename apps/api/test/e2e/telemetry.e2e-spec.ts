import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { loadConfig } from '../../src/config.js';
import { createTestDatabase, type TestDatabase } from '../../src/testing/pg-test-db.js';

describe('API trace propagation', () => {
  let child: ChildProcess | undefined;
  let collector: Server | undefined;
  let database: TestDatabase | undefined;

  afterEach(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
    if (collector)
      await new Promise<void>((resolve, reject) =>
        collector!.close((error) => (error ? reject(error) : resolve())),
      );
    if (database) await database.close();
  });

  it('[SKEL] continues browser traces on HTTP and WebSocket requests', async () => {
    const config = loadConfig();
    database = await createTestDatabase();
    const received: string[] = [];
    collector = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        if (req.url === '/v1/traces') received.push(Buffer.concat(chunks).toString());
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
      });
    });
    collector.listen(0, '127.0.0.1');
    await once(collector, 'listening');
    const collectorPort = (collector.address() as AddressInfo).port;
    let output = '';
    child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
      env: {
        ...process.env,
        NODE_ENV: 'development',
        API_PORT: String(config.port),
        DATABASE_URL: database.pool.options.connectionString,
        REDIS_URL: config.redisUrl,
        OTEL_SDK_DISABLED: 'false',
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${collectorPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    const traceId = '1234567890abcdef1234567890abcdef';
    const url = `http://127.0.0.1:${config.port}/health`;
    let response: Response | undefined;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error(`API exited with ${child.exitCode ?? child.signalCode}`);
      try {
        response = await fetch(url, {
          headers: { traceparent: `00-${traceId}-1234567890abcdef-01` },
        });
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    expect(response?.status).toBe(200);
    const socketTraceId = 'abcdef1234567890abcdef1234567890';
    const socket = new WebSocket(`ws://127.0.0.1:${config.port}/ws`);
    await once(socket, 'open');
    const message = once(socket, 'message');
    socket.send(
      JSON.stringify({
        i: '1',
        p: {
          u: '/jobs/cancel',
          b: { json: { runId: 'missing' } },
          h: { traceparent: `00-${socketTraceId}-1234567890abcdef-01` },
        },
      }),
    );
    await message;
    const closed = once(socket, 'close');
    socket.close();
    await closed;
    for (
      let attempt = 0;
      attempt < 100 &&
      (!received.join('').includes(traceId) || !received.join('').includes(socketTraceId));
      attempt++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
    expect(received.join(''), output).toContain(traceId);
    expect(received.join(''), output).toContain(socketTraceId);
  });
});
