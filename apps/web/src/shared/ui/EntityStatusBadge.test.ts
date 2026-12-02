import { describe, expect, it } from 'vitest';
import {
  ENTITY_STATUS_COLORS,
  ENTITY_STATUS_LABELS,
  deriveChannelStatus,
  type EntityStatus,
} from './EntityStatusBadge';

/**
 * Unit tests for `EntityStatusBadge` status derivation, label vocabulary, and colour map
 * (`specs/changes/channel/test-list.md` TL-014, REQ-channel-028).
 */

describe('EntityStatusBadge pure status maps and derivation', () => {
  it('[REQ-channel-028.S1] exposes exact status labels for every EntityStatus', () => {
    const expected: Record<EntityStatus, string> = {
      'needs-you': 'Needs you',
      producing: 'Producing',
      ready: 'Ready',
      setup: 'Setup',
    };
    expect(ENTITY_STATUS_LABELS).toStrictEqual(expected);
  });

  it('[REQ-channel-028.S1] exposes exact shared status-to-colour mapping for every EntityStatus', () => {
    const expected: Record<EntityStatus, string> = {
      'needs-you': 'yellow',
      producing: 'cobalt',
      ready: 'teal',
      setup: 'red',
    };
    expect(ENTITY_STATUS_COLORS).toStrictEqual(expected);
  });

  it.each([
    {
      name: 'Needs you wins when waitingCount > 0 even if producing and planValid are true',
      source: {
        planValid: true,
        activity: { producing: true, waitingCount: 2, activeItemsCount: 3 },
      },
      expected: 'needs-you' as EntityStatus,
    },
    {
      name: 'Needs you wins at boundary waitingCount = 1 even when producing and planValid are false',
      source: {
        planValid: false,
        activity: { producing: false, waitingCount: 1, activeItemsCount: 1 },
      },
      expected: 'needs-you' as EntityStatus,
    },
    {
      name: 'Producing wins when waitingCount = 0 and producing = true even if planValid = true',
      source: {
        planValid: true,
        activity: { producing: true, waitingCount: 0, activeItemsCount: 2 },
      },
      expected: 'producing' as EntityStatus,
    },
    {
      name: 'Producing wins when waitingCount = 0 and producing = true even if planValid = false',
      source: {
        planValid: false,
        activity: { producing: true, waitingCount: 0, activeItemsCount: 1 },
      },
      expected: 'producing' as EntityStatus,
    },
    {
      name: 'Ready applies when idle and planValid = true',
      source: {
        planValid: true,
        activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      },
      expected: 'ready' as EntityStatus,
    },
    {
      name: 'Setup applies when idle and planValid = false (refused plan never Ready)',
      source: {
        planValid: false,
        activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      },
      expected: 'setup' as EntityStatus,
    },
    {
      name: 'Non-positive waitingCount (-1) does not trigger Needs you',
      source: {
        planValid: false,
        activity: { producing: false, waitingCount: -1, activeItemsCount: 0 },
      },
      expected: 'setup' as EntityStatus,
    },
  ])('[REQ-channel-028.S1] deriveChannelStatus: $name', ({ source, expected }) => {
    expect(deriveChannelStatus(source)).toBe(expected);
  });
});
