import type { FieldLevel, FieldValuesMap } from '@aio/contract';
import type { Channel } from '../domain/channel.js';
import type { ChannelRepository, Clock, EntityIdGenerator } from '../domain/ports.js';
import { ChannelsService } from '../application/channels.service.js';

/**
 * In-memory ChannelRepository with the same observable behaviour as the Drizzle one
 * (cascade on delete, upsert of values). Used by scenario tests that are not about DB races;
 * races are tested against Postgres (see pg-test-db.ts).
 */
export function createInMemoryChannels() {
  const channels = new Map<string, Channel>();
  const fieldValues = new Map<string, FieldValuesMap>();
  const fvKey = (channelId: string, level: FieldLevel, entityId: string) =>
    `${channelId}:${level}:${entityId}`;

  const channelRepository: ChannelRepository = {
    async create(channel) {
      channels.set(channel.id, structuredClone(channel));
    },
    async findById(channelId) {
      const ch = channels.get(channelId);
      return ch ? structuredClone(ch) : null;
    },
    async listAll() {
      return Array.from(channels.values()).map((ch) => structuredClone(ch));
    },
    async update(channel) {
      if (channels.has(channel.id)) {
        channels.set(channel.id, structuredClone(channel));
      }
    },
    async delete(channelId) {
      const existed = channels.delete(channelId);
      for (const key of Array.from(fieldValues.keys())) {
        if (key.startsWith(`${channelId}:`)) fieldValues.delete(key);
      }
      return existed;
    },
    async getFieldValues(channelId, level, entityId) {
      return structuredClone(fieldValues.get(fvKey(channelId, level, entityId)) ?? {});
    },
    async setFieldValues(channelId, level, entityId, values) {
      if (!channels.has(channelId)) {
        throw new Error('insert or update on table "custom_field_values" violates foreign key');
      }
      fieldValues.set(fvKey(channelId, level, entityId), structuredClone(values));
    },
  };

  let idSeq = 0;
  const idGenerator: EntityIdGenerator = { nextId: () => `id_${++idSeq}` };
  let currentTime = new Date('2026-11-29T10:00:00.000Z');
  const clock: Clock = { now: () => new Date(currentTime) };
  const advanceTime = (ms: number) => {
    currentTime = new Date(currentTime.getTime() + ms);
  };

  const service = new ChannelsService({ channelRepository, idGenerator, clock });
  return { service, channels, fieldValues, channelRepository, advanceTime };
}
