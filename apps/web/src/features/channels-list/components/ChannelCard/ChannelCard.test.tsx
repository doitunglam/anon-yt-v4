import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { ChannelSummary } from '@aio/contract';
import { TID } from '../../../../shared/ui';
import { renderWithProviders } from '../../../../test/render';
import { ChannelCard } from './ChannelCard';

function makeSummary(overrides: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    id: 'ch_1',
    name: 'Boundary Channel',
    niche: 'custom',
    language: 'English',
    description: 'Single-item count check.',
    outputCount: 1,
    ownerGateCount: 1,
    fullVibe: false,
    fieldCount: 1,
    planValid: true,
    planRefusal: null,
    activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('ChannelCard singular/plural metadata counts', () => {
  it('uses singular nouns when output, owner-gate, and field counts are 1', () => {
    renderWithProviders(<ChannelCard channel={makeSummary()} onSelect={vi.fn()} />);

    const meta = screen.getByTestId(TID.channelCardMeta);
    expect(meta).toHaveTextContent('1 output');
    expect(meta).not.toHaveTextContent('1 outputs');
    expect(meta).toHaveTextContent('1 review pause');
    expect(meta).not.toHaveTextContent('1 review pauses');
    expect(meta).not.toHaveTextContent(/owner gate/i);
    expect(meta).toHaveTextContent('1 field');
    expect(meta).not.toHaveTextContent('1 fields');
  });

  it('uses plural nouns for 0 and >= 2 counts', () => {
    const { rerender } = renderWithProviders(
      <ChannelCard
        channel={makeSummary({
          outputCount: 0,
          ownerGateCount: 0,
          fullVibe: true,
          fieldCount: 0,
          planValid: false,
          planRefusal: 'No outputs',
        })}
        onSelect={vi.fn()}
      />,
    );

    const metaZero = screen.getByTestId(TID.channelCardMeta);
    expect(metaZero).toHaveTextContent('0 outputs');
    expect(metaZero).toHaveTextContent('No review pauses');
    expect(metaZero).not.toHaveTextContent(/full vibe/i);
    expect(metaZero).toHaveTextContent('0 fields');

    rerender(
      <ChannelCard
        channel={makeSummary({ outputCount: 3, ownerGateCount: 2, fieldCount: 4 })}
        onSelect={vi.fn()}
      />,
    );

    const metaMany = screen.getByTestId(TID.channelCardMeta);
    expect(metaMany).toHaveTextContent('3 outputs');
    expect(metaMany).toHaveTextContent('2 review pauses');
    expect(metaMany).not.toHaveTextContent(/owner gates/i);
    expect(metaMany).toHaveTextContent('4 fields');
  });

  it('[REQ-channel-037.S1] [REQ-channel-036.S1] renders avatar initials, CategoryText niche, and dot-form status without legacy terms', () => {
    renderWithProviders(
      <ChannelCard
        channel={makeSummary({
          name: 'Anon Analyst',
          niche: 'finance',
          outputCount: 14,
          ownerGateCount: 5,
          fieldCount: 8,
        })}
        onSelect={vi.fn()}
      />,
    );

    const card = screen.getByTestId(TID.channelCard);
    expect(within(card).getByText('AA')).toBeInTheDocument();
    expect(within(card).getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');

    const meta = within(card).getByTestId(TID.channelCardMeta);
    const categories = within(meta).getAllByTestId(TID.categoryText);
    expect(categories.some((el) => /Finance/i.test(el.textContent ?? ''))).toBe(true);
    expect(meta).toHaveTextContent('14 outputs');
    expect(meta).toHaveTextContent('5 review pauses');
    expect(meta).toHaveTextContent('8 fields');
    expect(card).not.toHaveTextContent(/owner gates|full vibe/i);
  });
});
