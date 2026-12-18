import { context, defaultTextMapSetter, trace } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';

let provider: TracerProvider | undefined;
const propagator = new W3CTraceContextPropagator();

/** Start once from the application entry point; tests and Storybook remain uninstrumented. */
export function initTelemetry(endpoint: string | undefined): void {
  if (provider || !endpoint?.trim()) return;
  provider = new TracerProvider({
    spanProcessors: [
      new BatchSpanProcessor({
        exporter: new OTLPTraceExporter({
          url: `${endpoint.trim().replace(/\/+$/, '')}/v1/traces`,
        }),
      }),
    ],
  });
  trace.setGlobalTracerProvider(provider);
}

/** Keep the carrier on the individual oRPC call, including across async encoding. */
export async function traceApiCall<T>(
  name: string,
  call: (headers: Record<string, string>) => Promise<T>,
): Promise<T> {
  const span = trace.getTracer('aio-web').startSpan(name);
  const carrier: Record<string, string> = {};
  propagator.inject(trace.setSpan(context.active(), span), carrier, defaultTextMapSetter);
  try {
    return await call(carrier);
  } finally {
    span.end();
  }
}
