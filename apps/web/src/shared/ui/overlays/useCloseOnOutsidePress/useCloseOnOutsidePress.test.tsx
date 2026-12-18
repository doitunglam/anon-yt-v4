import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Box, Button, Code, Text, TextInput } from '@mantine/core';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../../test/render';
import { useCloseOnOutsidePress } from './useCloseOnOutsidePress';

function RegionHarness({
  onCloseSpy,
  closeOnEscape = true,
}: {
  onCloseSpy?: () => void;
  closeOnEscape?: boolean;
}) {
  const [opened, setOpened] = useState(true);
  const [childOpen, setChildOpen] = useState(false);
  const regionRef = useRef<HTMLDivElement>(null);

  useCloseOnOutsidePress({
    opened,
    onClose: () => {
      onCloseSpy?.();
      setOpened(false);
    },
    regions: [regionRef],
    closeOnEscape,
  });

  return (
    <Box>
      <Button type="button" onClick={() => setOpened(true)}>
        Reopen
      </Button>
      <Text size="sm">Outside label</Text>
      <Box ref={regionRef} data-open={opened ? 'true' : 'false'}>
        <TextInput label="Field" />
        <Button
          type="button"
          aria-expanded={childOpen}
          onClick={() => setChildOpen((prev) => !prev)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && childOpen) setChildOpen(false);
          }}
        >
          Toggle child
        </Button>
        <Code>preview-key</Code>
        <Text size="sm">Read-only label</Text>
      </Box>
    </Box>
  );
}

describe('useCloseOnOutsidePress (RULE-inside-press-keeps-open)', () => {
  it('stays open when pressing non-focusable content inside the region and closes on outside press', async () => {
    const user = userEvent.setup();
    const onCloseSpy = vi.fn();
    renderWithProviders(<RegionHarness onCloseSpy={onCloseSpy} />);

    const input = screen.getByLabelText('Field');
    await user.click(input);
    const region = input.closest('[data-open]')!;
    expect(region).toHaveAttribute('data-open', 'true');

    // Pressing non-focusable code or text inside the region blurs the input to body, yet stays open.
    await user.click(screen.getByText('preview-key'));
    expect(region).toHaveAttribute('data-open', 'true');
    expect(onCloseSpy).not.toHaveBeenCalled();

    await user.click(screen.getByText('Read-only label'));
    expect(region).toHaveAttribute('data-open', 'true');
    expect(onCloseSpy).not.toHaveBeenCalled();

    // Clicking non-focusable text outside the region closes it.
    await user.click(screen.getByText('Outside label'));
    expect(region).toHaveAttribute('data-open', 'false');
    expect(onCloseSpy).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape and on keyboard Tab moving focus outside the region', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RegionHarness />);

    const input = screen.getByLabelText('Field');
    const region = input.closest('[data-open]')!;
    input.focus();

    await user.keyboard('{Escape}');
    expect(region).toHaveAttribute('data-open', 'false');

    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(region).toHaveAttribute('data-open', 'true');

    input.focus();
    await user.tab({ shift: true });
    expect(region).toHaveAttribute('data-open', 'false');
  });

  it('respects closeOnEscape: false', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RegionHarness closeOnEscape={false} />);

    const input = screen.getByLabelText('Field');
    const region = input.closest('[data-open]')!;
    input.focus();

    await user.keyboard('{Escape}');
    expect(region).toHaveAttribute('data-open', 'true');
  });

  it('keeps the region open on the first Escape when a child popup is expanded, then closes on the next Escape', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RegionHarness />);

    const toggle = screen.getByRole('button', { name: 'Toggle child' });
    const region = toggle.closest('[data-open]')!;
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(region).toHaveAttribute('data-open', 'true');

    await user.keyboard('{Escape}');
    expect(region).toHaveAttribute('data-open', 'false');
  });
});
