import { Group, Paper, Stack, Title } from '@mantine/core';
import { expect, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { StatusPill } from './StatusPill';
import { TID } from '../../lib/test-ids';

/**
 * UI & Visual layer (docs/testing-guide.md §6) for the one status-pill shape of the app
 * (`RULE-token-forms`): a neutral pill, a coloured dot, and a visible word. Both status vocabularies
 * (`EntityStatusBadge`'s four entity statuses and `StatusBadge`'s six job statuses) render it.
 */
const meta = preview.meta({
  title: 'Shared/StatusPill',
  component: StatusPill,
});

export const DotPill = meta.story({
  name: '[REQ-channel-036.S1] One dot-form pill for every status vocabulary',
  render: () => (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h4">
          Status pills
        </Title>
        <Group gap="sm">
          <StatusPill
            label="Ready"
            color="teal"
            status="ready"
            testId={TID.entityStatusBadge}
          />
          <StatusPill
            label="Producing"
            color="cobalt"
            status="producing"
            testId={TID.entityStatusBadge}
            pulsing
          />
          <StatusPill
            label="Running"
            color="cobalt"
            status="running"
            testId={TID.statusBadge}
            pulsing
          />
          <StatusPill
            label="Cancelled"
            color="gray"
            status="cancelled"
            testId={TID.statusBadge}
          />
        </Group>
      </Stack>
    </Paper>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('every pill renders a circular coloured dot beside its visible word', async () => {
      const pills = canvas.getAllByTestId(TID.entityStatusBadge);
      await expect(pills).toHaveLength(2);

      for (const pill of pills) {
        const text = (pill.textContent ?? '').trim();
        await expect(text.length).toBeGreaterThan(0);

        const dot = pill.querySelector('[data-status-dot]');
        await expect(dot).not.toBeNull();
        const styles = window.getComputedStyle(dot as HTMLElement);
        await expect(styles.backgroundColor).not.toBe(
          window.getComputedStyle(pill).backgroundColor,
        );
        await expect(styles.borderTopLeftRadius).toBe('50%');
      }
    });

    await step('a live status animates its dot while an at-rest status does not', async () => {
      const pill = canvas.getAllByTestId(TID.statusBadge);
      const pulsing = window.getComputedStyle(
        pill[0]!.querySelector('[data-status-dot]') as HTMLElement,
      );
      const resting = window.getComputedStyle(
        pill[1]!.querySelector('[data-status-dot]') as HTMLElement,
      );
      await expect(pulsing.animationName).toContain('status-pulse');
      await expect(resting.animationName).toBe('none');
    });
  },
});
