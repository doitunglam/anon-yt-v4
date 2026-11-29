import { loadWorkerConfig } from './config.js';
import { startAgentWorker } from './worker.js';

export { loadWorkerConfig, parseRedisConnection } from './config.js';
export { RunControlListener } from './control-listener.js';
export { RunEventStore, ensureRunTables } from './event-store.js';
export { startAgentWorker, type AgentWorkerHandle } from './worker.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig();
  const handle = await startAgentWorker(config);

  const shutdown = (signal: string) => {
    console.log(`[worker] received ${signal}, draining active work...`);
    void handle
      .close()
      .then(() => {
        process.exit(0);
      })
      .catch((error) => {
        console.error('[worker] shutdown error:', error);
        process.exit(1);
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

const isMain =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('/index.ts') ||
    process.argv[1].endsWith('/index.js'));

if (isMain) {
  main().catch((error) => {
    console.error('[worker] fatal startup error:', error);
    process.exit(1);
  });
}
