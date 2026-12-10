import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { loadConfig } from './bootstrap/config.js';
import { getLogger, initTelemetry, shutdownTelemetry } from './bootstrap/telemetry.js';
import { startAgentWorker } from './run/worker.js';

export { loadConfig } from './bootstrap/config.js';
export { RunControlListener } from './run/control-listener.js';
export { RunEventStore } from './run/event-store.js';
export { startAgentWorker, type AgentWorkerHandle } from './run/worker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Loads the monorepo root `.env` (without overriding variables already set) and
 * then the worker's own. This is the entry point's side effect, not a config
 * module's: `loadConfig()` stays a pure Zod parse of whatever it is given.
 */
function loadEnvFiles(): void {
  dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });
  dotenv.config({ quiet: true });
}

async function main(): Promise<void> {
  loadEnvFiles();
  const config = loadConfig();
  // Pino must be started after the OTel SDK so PinoInstrumentation hooks it under ESM.
  initTelemetry({
    serviceName: config.serviceName,
    logLevel: config.logLevel,
    otlpEndpoint: config.otlpEndpoint,
    disabled: config.otelDisabled || config.testMode,
  });
  const logger = getLogger();
  const handle = await startAgentWorker(config);

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'received shutdown signal, draining active work');
    void handle
      .close()
      .then(() => shutdownTelemetry().catch(() => {}))
      .then(() => {
        process.exit(0);
      })
      .catch((error) => {
        logger.error({ err: error }, 'worker shutdown error');
        process.exit(1);
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

const isMain =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('/index.ts') || process.argv[1].endsWith('/index.js'));

if (isMain) {
  main().catch((error) => {
    // No logger exists yet when startup itself fails, so this is the one place the
    // worker writes to stderr directly instead of through Pino.
    process.stderr.write(`[worker] fatal startup error: ${String(error)}\n`);
    process.exit(1);
  });
}
