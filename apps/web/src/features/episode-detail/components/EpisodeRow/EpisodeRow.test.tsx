import { useState } from 'react';
import { Text } from '@mantine/core';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TID } from '../../../../shared/ui';
import { renderWithProviders } from '../../../../test/render';
import { EpisodeRow } from './EpisodeRow';

function Harness() {
  const [expanded, setExpanded] = useState(false);
  return (
    <ul role="grid" aria-label="Rows">
      <EpisodeRow
        testId={TID.episodeOutputRow}
        expanded={expanded}
        onToggle={() => setExpanded((current) => !current)}
        stacked={false}
        metaClassName=""
        name={<Text component="span">Script</Text>}
        summary={<Text component="span">Summary note</Text>}
        meta={<Text component="span">Approved</Text>}
        detail={<Text>Full output checks and notes</Text>}
      />
    </ul>
  );
}

describe('EpisodeRow (RULE-inside-press-keeps-open)', () => {
  it('[RULE-inside-press-keeps-open] keeps detail open when clicking inside detail or summary and closes on toggle', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    const toggle = screen.getByTestId(TID.rowToggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByText('Full output checks and notes'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByText('Summary note'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});
