import { describe, expect, it } from 'vitest';
import {
  channelIdOf,
  readStoredChannelChoice,
  resolveCurrentChannelId,
  storeChannelChoice,
} from './channelChoice';

/**
 * `REQ-channel-026.S11`: the header shows the route's channel first, then the last pick, but only
 * while the server still lists it. The rules are pure, so they are pinned without a render.
 */
describe('channel switcher rules', () => {
  it('[REQ-channel-026.S11] prefers the route channel and restores a still-existing pick', () => {
    expect(resolveCurrentChannelId('ch_route', 'ch_pick', ['ch_route', 'ch_pick'])).toBe(
      'ch_route',
    );
    expect(resolveCurrentChannelId(null, 'ch_pick', ['ch_pick', 'ch_other'])).toBe('ch_pick');
  });

  it('[REQ-channel-026.S11] ignores a stale pick and shows the placeholder when nothing exists', () => {
    expect(resolveCurrentChannelId(null, 'ch_gone', ['ch_pick'])).toBeNull();
    expect(resolveCurrentChannelId(null, null, ['ch_pick'])).toBeNull();
  });

  it('[REQ-channel-026.S10] reads the channel id of any channel route only', () => {
    expect(channelIdOf('/channels/ch_1')).toBe('ch_1');
    expect(channelIdOf('/channels/ch_1/series')).toBe('ch_1');
    expect(channelIdOf('/channels/ch%20one')).toBe('ch one');
    expect(channelIdOf('/channels')).toBeNull();
    expect(channelIdOf('/jobs/run_1')).toBeNull();
  });

  it('[REQ-channel-026.S11] persists a pick and survives storage being unavailable', () => {
    storeChannelChoice('ch_2');
    expect(readStoredChannelChoice()).toBe('ch_2');

    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('storage is disabled');
      },
    });
    try {
      storeChannelChoice('ch_3');
      expect(readStoredChannelChoice()).toBeNull();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});
