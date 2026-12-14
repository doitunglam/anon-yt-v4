import { createRequire } from 'node:module';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { ORPCInstrumentation } from '@orpc/otel';
import type { Logger } from 'pino';

/** The telemetry fields of `ApiConfig` (see `loadConfig`), passed in by `main.ts`. */
export interface TelemetryOptions {
  serviceName: string;
  logLevel: string;
  otlpEndpoint?: string;
  disabled: boolean;
}

let sdk: NodeSDK | null = null;
let loggerInstance: Logger | null = null;
let loggerOptions = { serviceName: 'aio-api', logLevel: 'info' };

function buildOtlpUrl(baseEndpoint: string, path: string): string {
  return `${baseEndpoint.replace(/\/+$/, '')}${path}`;
}

/**
 * Starts the OTel SDK from the API's own config, so this module reads no environment of its own
 * (AGENTS.md: config lives in `loadConfig()`), and no import-time side effect runs it — `main.ts`
 * calls it before any Nest/http/pg module is evaluated.
 */
export function initTelemetry(options: TelemetryOptions): NodeSDK | null {
  loggerOptions = {
    serviceName: options.serviceName,
    logLevel: options.logLevel,
  };

  if (sdk) {
    return sdk;
  }

  if (options.disabled) {
    return null;
  }

  const endpoint = options.otlpEndpoint;
  if (!endpoint) {
    return null;
  }

  sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: options.serviceName,
    }),
    traceExporter: new OTLPTraceExporter({
      url: buildOtlpUrl(endpoint, '/v1/traces'),
    }),
    logRecordProcessors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: buildOtlpUrl(endpoint, '/v1/logs'),
        }),
      }),
    ],
    instrumentations: [
      new HttpInstrumentation(),
      new PinoInstrumentation(),
      new ORPCInstrumentation(),
    ],
  });

  sdk.start();
  return sdk;
}

export async function shutdownTelemetry(): Promise<void> {
  if (!sdk) {
    return;
  }
  const instance = sdk;
  sdk = null;
  await instance.shutdown();
}

export function getLogger(): Logger {
  if (!loggerInstance) {
    // Load pino via createRequire after sdk.start() so PinoInstrumentation hooks it under ESM.
    const require = createRequire(import.meta.url);
    const pinoFn = require('pino') as (options?: { name?: string; level?: string }) => Logger;
    loggerInstance = pinoFn({
      name: loggerOptions.serviceName,
      level: loggerOptions.logLevel,
    });
  }
  return loggerInstance;
}
