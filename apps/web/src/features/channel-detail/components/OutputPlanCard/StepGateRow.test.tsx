import { describe, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { TID } from '../../../../shared/ui';
import { StepGateRow } from './StepGateRow';

describe('step gate', () => {
  it('[REQ-channel-030.S9] exposes short mobile labels and keeps the accessible switch name', () => {
    const toggle = vi.fn();
    const view = render(
      <MantineProvider env="test">
        <StepGateRow paused={false} ariaLabel="Pause after Script for review" onToggle={toggle} />
      </MantineProvider>,
    );
    expect(screen.getByText('Continues')).toBeInTheDocument();
    expect(screen.getByTestId(TID.stepGateRow)).not.toHaveAttribute('data-animated');
    const control = screen.getByRole('switch', { name: 'Pause after Script for review' });
    fireEvent.click(control);
    expect(toggle).toHaveBeenCalledTimes(1);
    view.rerender(
      <MantineProvider env="test">
        <StepGateRow paused ariaLabel="Pause after Script for review" onToggle={toggle} />
      </MantineProvider>,
    );
    expect(screen.getByText('Pauses here')).toBeInTheDocument();
    expect(screen.getByTestId(TID.stepGateRow)).toHaveAttribute('data-animated', 'true');
    expect(screen.getByRole('switch', { name: 'Pause after Script for review' })).toBeChecked();
  });
});
