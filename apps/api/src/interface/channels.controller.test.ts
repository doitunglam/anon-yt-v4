import { ORPCError } from '@orpc/nest';
import { call } from '@orpc/server';
import { describe, expect, it, vi } from 'vitest';
import type { ChannelsService } from '../application/channels.service.js';
import { ChannelNotFoundError, InvalidChannelInputError } from '../domain/channel.js';
import { ChannelsController } from './channels.controller.js';

describe('ChannelsController', () => {
  it('[REQ-channel-002.S6] maps ChannelNotFoundError to ORPCError NOT_FOUND and InvalidChannelInputError to BAD_REQUEST', async () => {
    const mockService = {
      getChannel: vi.fn(async () => {
        throw new ChannelNotFoundError('ch_missing');
      }),
      updateChannel: vi.fn(async () => {
        throw new InvalidChannelInputError(
          'Description must be lean (at most 3 sentences and 500 characters)',
        );
      }),
    } as unknown as ChannelsService;

    const controller = new ChannelsController(mockService);

    await expect(call(controller.get(), { channelId: 'ch_missing' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    await expect(
      call(controller.update(), {
        channelId: 'ch_1',
        name: 'Macro Brief',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof ORPCError && err.code === 'BAD_REQUEST');
  });
});
