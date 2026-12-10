import { randomUUID } from 'node:crypto';
import { trace } from '@opentelemetry/api';
import type { Clock, EntityIdGenerator, IdGenerator } from '../domain/ports.js';

export class CryptoIdGenerator implements IdGenerator, EntityIdGenerator {
  nextId(): string {
    return randomUUID();
  }

  nextRunId(): string {
    return randomUUID();
  }

  nextTraceId(): string {
    const activeTraceId = trace.getActiveSpan()?.spanContext().traceId;
    if (activeTraceId && !/^0+$/.test(activeTraceId)) {
      return activeTraceId;
    }
    return randomUUID().replace(/-/g, '');
  }
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
