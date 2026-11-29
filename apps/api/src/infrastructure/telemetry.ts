import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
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

dotenv.config({ path: resolve(import.meta.dirname, '../../../../.env'), quiet: true });

let sdk: NodeSDK | null = null;
let loggerInstance: Logger | null = null;

function buildOtlpUrl(baseEndpoint: string, path: string): string {
  return `${baseEndpoint.replace(/\/+$/, '')}${path}`;
}

export function initTelemetry(): NodeSDK | null {
  if (sdk) {
    return sdk;
  }

  if (process.env.OTEL_SDK_DISABLED === 'true' || process.env.NODE_ENV === 'test') {
    return null;
  }

  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) {
    return null;
  }

  const serviceName = process.env.OTEL_SERVICE_NAME ?? 'aio-api';

  sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: serviceName,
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
    const pinoFn = require('pino') as (options?: {
      name?: string;
      level?: string;
    }) => Logger;
    loggerInstance = pinoFn({
      name: process.env.OTEL_SERVICE_NAME ?? 'aio-api',
      level: process.env.LOG_LEVEL ?? 'info',
    });
  }
  return loggerInstance;
}

initTelemetry();
