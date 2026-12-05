import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { FieldDefinition, ListPresetsOutput, PresetField } from '@aio/contract';
import { ApiProvider, type ApiClient } from '../../../../shared/api';
import { theme } from '../../../../shared/ui';
import { createMockApiClient, makeDefaultChannelDetail } from '../../../../test/mock-api';
import { missingPresetFields, usePresetFields } from './usePresetFields';

/**
 * Unit tests for `usePresetFields` preset diffing and niche lookup
 * (`specs/changes/channel/test-list.md` TL-015, REQ-channel-031).
 */

function makeWrapper(client: ApiClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MantineProvider theme={theme} env="test">
        <QueryClientProvider client={queryClient}>
          <ApiProvider client={client}>{children}</ApiProvider>
        </QueryClientProvider>
      </MantineProvider>
    );
  };
}

function storedField(overrides: Partial<FieldDefinition> & { key: string }): FieldDefinition {
  return {
    label: 'Stored Label',
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: 'Stored instruction',
    givenTo: [],
    removed: false,
    ...overrides,
  };
}

function presetField(overrides: Partial<PresetField> & { key: string }): PresetField {
  return {
    label: 'Preset Label',
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: 'Preset instruction',
    givenTo: [],
    removed: false,
    ...overrides,
  };
}

describe('missingPresetFields', () => {
  it('[REQ-channel-031.S3] adds brand new presets per level with givenTo filtered to valid output IDs', () => {
    const channel = makeDefaultChannelDetail({
      fieldDefinitions: [],
    });
    const validIds = channel.outputPlan.types.map((t) => t.id);
    const firstValid = validIds[0]!;
    const secondValid = validIds[1]!;

    const presets: PresetField[] = [
      presetField({
        key: 'house-tone',
        label: 'House tone',
        level: 'channel',
        kind: 'text',
        filledBy: 'owner',
        instruction: 'Keep plain English',
        givenTo: [firstValid, 'stale_output_id'],
      }),
      presetField({
        key: 'thesis',
        label: 'Thesis',
        level: 'series',
        kind: 'lines',
        filledBy: 'ai',
        instruction: 'Summarize core claim',
        givenTo: ['missing_id', secondValid],
      }),
      presetField({
        key: 'hook',
        label: 'Opening hook',
        level: 'episode',
        kind: 'text',
        filledBy: 'ai',
        instruction: 'Lead with number',
        givenTo: ['only_invalid'],
      }),
    ];

    expect(missingPresetFields(channel, presets)).toStrictEqual({
      channel: [
        {
          key: 'house-tone',
          label: 'House tone',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Keep plain English',
          givenTo: [firstValid],
        },
      ],
      series: [
        {
          key: 'thesis',
          label: 'Thesis',
          kind: 'lines',
          filledBy: 'ai',
          instruction: 'Summarize core claim',
          givenTo: [secondValid],
        },
      ],
      episode: [
        {
          key: 'hook',
          label: 'Opening hook',
          kind: 'text',
          filledBy: 'ai',
          instruction: 'Lead with number',
          givenTo: [],
        },
      ],
    });
  });

  it('[REQ-channel-031.S3] skips active stored keys and keys stored at another level (active or removed)', () => {
    const channel = makeDefaultChannelDetail({
      fieldDefinitions: [
        storedField({ key: 'active-same', level: 'channel', removed: false }),
        storedField({ key: 'active-other', level: 'series', removed: false }),
        storedField({ key: 'removed-other', level: 'episode', removed: true }),
        storedField({ key: 'unrelated-custom', level: 'channel', removed: false }),
      ],
    });

    const presets: PresetField[] = [
      presetField({ key: 'active-same', level: 'channel' }),
      presetField({ key: 'active-other', level: 'channel' }),
      presetField({ key: 'removed-other', level: 'channel' }),
    ];

    expect(missingPresetFields(channel, presets)).toStrictEqual({
      channel: [],
      series: [],
      episode: [],
    });
  });

  it('[REQ-channel-031.S3] restores soft-removed preset at same level preserving stored properties and filtering invalid givenTo', () => {
    const channel = makeDefaultChannelDetail();
    const validId = channel.outputPlan.types[0]!.id;

    channel.fieldDefinitions = [
      storedField({ key: 'unrelated', level: 'channel', removed: true }),
      storedField({
        key: 'disclaimer',
        label: 'Owner Custom Disclaimer',
        level: 'series',
        kind: 'lines',
        filledBy: 'ai',
        instruction: 'Owner edited instruction',
        givenTo: [validId, 'deleted_output_999'],
        removed: true,
      }),
    ];

    const presets: PresetField[] = [
      presetField({
        key: 'disclaimer',
        label: 'Default Preset Disclaimer',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: 'Default preset instruction',
        givenTo: [],
      }),
    ];

    expect(missingPresetFields(channel, presets)).toStrictEqual({
      channel: [],
      series: [
        {
          key: 'disclaimer',
          label: 'Owner Custom Disclaimer',
          kind: 'lines',
          filledBy: 'ai',
          instruction: 'Owner edited instruction',
          givenTo: [validId],
        },
      ],
      episode: [],
    });
  });

  it('[REQ-channel-031.S3] returns empty per-level arrays when preset list is empty', () => {
    const channel = makeDefaultChannelDetail({ fieldDefinitions: [] });
    expect(missingPresetFields(channel, [])).toStrictEqual({
      channel: [],
      series: [],
      episode: [],
    });
  });
});

describe('usePresetFields hook niche resolution', () => {
  it('[REQ-channel-031.S3] resolves the matching niche when other niches appear first and exposes load()', async () => {
    const channel = makeDefaultChannelDetail({
      niche: 'finance',
      fieldDefinitions: [],
    });
    const validId = channel.outputPlan.types[0]!.id;

    const presetsResponse: ListPresetsOutput = {
      presets: [
        {
          id: 'custom',
          label: 'Custom',
          description: 'Custom preset',
          outputCount: 0,
          fields: [presetField({ key: 'custom-only', label: 'Custom Only', level: 'channel' })],
        },
        {
          id: 'finance',
          label: 'Finance',
          description: 'Finance preset',
          outputCount: 14,
          fields: [
            presetField({
              key: 'house-tone',
              label: 'House tone',
              level: 'channel',
              givenTo: [validId, 'invalid_out'],
            }),
          ],
        },
      ],
      steps: [],
      outputKinds: [],
    };

    const { client } = createMockApiClient({
      channelsListPresets: async () => presetsResponse,
    });

    const { result } = renderHook(() => usePresetFields(channel), {
      wrapper: makeWrapper(client),
    });

    // Before query settles, presets are unknown and nothing is reported missing.
    expect(result.current.known).toBe(false);
    expect(result.current.any).toBe(false);
    expect(result.current.byLevel).toStrictEqual({ channel: [], series: [], episode: [] });

    await waitFor(() => expect(result.current.known).toBe(true));
    expect(result.current.any).toBe(true);
    expect(result.current.byLevel.channel).toStrictEqual([
      {
        key: 'house-tone',
        label: 'House tone',
        kind: 'text',
        filledBy: 'owner',
        instruction: 'Preset instruction',
        givenTo: [validId],
      },
    ]);

    const loaded = await result.current.load();
    expect(loaded).toStrictEqual(result.current.byLevel);
  });

  it('[REQ-channel-031.S3] returns no additions when presets list does not contain the channel niche', async () => {
    const channel = makeDefaultChannelDetail({
      niche: 'finance',
      fieldDefinitions: [],
    });

    const { client } = createMockApiClient({
      channelsListPresets: async () => ({
        presets: [
          {
            id: 'custom',
            label: 'Custom',
            description: 'Custom preset',
            outputCount: 0,
            fields: [presetField({ key: 'custom-field', level: 'channel' })],
          },
        ],
        steps: [],
        outputKinds: [],
      }),
    });

    const { result } = renderHook(() => usePresetFields(channel), {
      wrapper: makeWrapper(client),
    });

    await waitFor(() => expect(result.current.known).toBe(true));
    expect(result.current.any).toBe(false);
    expect(result.current.byLevel).toStrictEqual({ channel: [], series: [], episode: [] });
    await expect(result.current.load()).resolves.toStrictEqual({
      channel: [],
      series: [],
      episode: [],
    });
  });
});
