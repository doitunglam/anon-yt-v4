import {
  AgentEventSchema,
  RunControlMessageSchema,
  runControlChannel,
  runEventsChannel,
  type AgentEvent,
  type RunControlMessage,
} from '@aio/agent-events';
import { Redis } from 'ioredis';
import type { EventBus } from '../../domain/ports.js';

type EventListener = (event: AgentEvent) => void;

export class RedisEventBus implements EventBus {
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private readonly listeners = new Map<string, Set<EventListener>>();

  constructor(redisUrl: string) {
    this.publisher = new Redis(redisUrl);
    this.subscriber = new Redis(redisUrl);

    this.subscriber.on('message', (channel: string, raw: string) => {
      const channelListeners = this.listeners.get(channel);
      if (!channelListeners || channelListeners.size === 0) {
        return;
      }

      try {
        const parsed = AgentEventSchema.parse(JSON.parse(raw));
        for (const listener of channelListeners) {
          listener(parsed);
        }
      } catch {
        // Ignore malformed messages on pub/sub channel
      }
    });
  }

  async publishEvent(event: AgentEvent): Promise<void> {
    const channel = runEventsChannel(event.runId);
    await this.publisher.publish(channel, JSON.stringify(event));
  }

  async publishControl(message: RunControlMessage): Promise<void> {
    const validated = RunControlMessageSchema.parse(message);
    const channel = runControlChannel(validated.runId);
    await this.publisher.publish(channel, JSON.stringify(validated));
  }

  async subscribeRunEvents(
    runId: string,
    onEvent: EventListener,
  ): Promise<() => Promise<void>> {
    const channel = runEventsChannel(runId);
    let channelListeners = this.listeners.get(channel);
    const isFirst = !channelListeners;

    if (!channelListeners) {
      channelListeners = new Set();
      this.listeners.set(channel, channelListeners);
    }
    channelListeners.add(onEvent);

    if (isFirst) {
      await this.subscriber.subscribe(channel);
    }

    let unsubscribed = false;
    return async () => {
      if (unsubscribed) {
        return;
      }
      unsubscribed = true;

      const set = this.listeners.get(channel);
      if (!set) {
        return;
      }
      set.delete(onEvent);
      if (set.size === 0) {
        this.listeners.delete(channel);
        await this.subscriber.unsubscribe(channel);
      }
    };
  }

  async close(): Promise<void> {
    this.listeners.clear();
    await Promise.allSettled([this.subscriber.quit(), this.publisher.quit()]);
  }
}
