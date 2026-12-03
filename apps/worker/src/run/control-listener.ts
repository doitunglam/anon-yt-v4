import {
  RunControlMessageSchema,
  runControlChannel,
} from '@aio/agent-events';
import { Redis } from 'ioredis';

type CancelHandler = (reason: string) => void;

export class RunControlListener {
  private readonly subscriber: Redis;
  private readonly handlers = new Map<string, Set<CancelHandler>>();

  constructor(redisUrl: string) {
    this.subscriber = new Redis(redisUrl);

    this.subscriber.on('message', (channel: string, raw: string) => {
      const channelHandlers = this.handlers.get(channel);
      if (!channelHandlers || channelHandlers.size === 0) {
        return;
      }

      const cancelReason = parseCancelReason(raw);
      if (cancelReason === null) {
        return;
      }

      for (const handler of channelHandlers) {
        handler(cancelReason);
      }
    });
  }

  async subscribeCancel(
    runId: string,
    onCancel: CancelHandler,
  ): Promise<() => Promise<void>> {
    const channel = runControlChannel(runId);
    let set = this.handlers.get(channel);
    const isFirst = !set;
    if (!set) {
      set = new Set();
      this.handlers.set(channel, set);
    }
    set.add(onCancel);

    if (isFirst) {
      await this.subscriber.subscribe(channel);
    }

    let cleaned = false;
    return async () => {
      if (cleaned) {
        return;
      }
      cleaned = true;

      const current = this.handlers.get(channel);
      if (!current) {
        return;
      }
      current.delete(onCancel);
      if (current.size === 0) {
        this.handlers.delete(channel);
        await this.subscriber.unsubscribe(channel).catch(() => {});
      }
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await this.subscriber.quit().catch(() => {});
  }
}

function parseCancelReason(raw: string): string | null {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return null;
  }

  // Standard RunControlMessageSchema: { action: 'cancel', runId, reason? }
  const schemaResult = RunControlMessageSchema.safeParse(parsedJson);
  if (schemaResult.success) {
    if (schemaResult.data.action === 'cancel') {
      return schemaResult.data.reason ?? 'Cancelled via control channel';
    }
    return null;
  }

  // Also accept { type: 'cancel', reason? } for direct control publishers
  if (
    typeof parsedJson === 'object' &&
    parsedJson !== null &&
    'type' in parsedJson &&
    (parsedJson as { type?: unknown }).type === 'cancel'
  ) {
    const reason = (parsedJson as { reason?: unknown }).reason;
    return typeof reason === 'string' && reason.length > 0
      ? reason
      : 'Cancelled via control channel';
  }

  return null;
}
