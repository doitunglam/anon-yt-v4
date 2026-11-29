import { randomUUID } from 'node:crypto';
import type { Clock, IdGenerator } from '../domain/ports.js';

export class CryptoIdGenerator implements IdGenerator {
  nextRunId(): string {
    return randomUUID();
  }

  nextTraceId(): string {
    return randomUUID().replace(/-/g, '');
  }
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
