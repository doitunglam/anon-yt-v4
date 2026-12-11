import { useState } from 'react';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { expect, userEvent, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { UI } from '../../lib/test-ids';
import { FadeClamp } from './FadeClamp';

const meta = preview.meta({
  title: 'Shared/Primitives/FadeClamp',
  component: FadeClamp,
});

export const UntruncatedText = meta.story({
  args: {
    label: 'description',
    lines: 2,
    children: 'Short description that fits without truncation.',
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Short description that fits without truncation.')).toBeVisible();
    await expect(
      canvas.queryByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      }),
    ).toBeNull();
  },
});

export const TruncatedText = meta.story({
  render: () => (
    <Stack maw={280}>
      <FadeClamp label="description" lines={2} c="dimmed">
        A long channel description that exceeds two lines in a narrow container so the bottom fades
        and clicking or pressing Enter reveals the full text without opening any hover layer.
      </FadeClamp>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const expand = await canvas.findByRole(UI.fadeClampExpand('description').role, {
      name: UI.fadeClampExpand('description').name,
    });
    await userEvent.click(expand);
    const collapse = await canvas.findByRole(UI.fadeClampCollapse('description').role, {
      name: UI.fadeClampCollapse('description').name,
    });
    await expect(collapse).toBeVisible();
    await userEvent.click(collapse);
    await expect(
      canvas.getByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      }),
    ).toBeVisible();
  },
});

export const BoundedList = meta.story({
  render: () => (
    <Stack maw={320}>
      <FadeClamp mode="list" label="items" maxHeight={96}>
        <Stack gap="xs">
          {Array.from({ length: 8 }, (_, idx) => (
            <Text key={idx} size="sm">
              List item {idx + 1}
            </Text>
          ))}
        </Stack>
      </FadeClamp>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const expand = await canvas.findByRole(UI.fadeClampExpand('items').role, {
      name: UI.fadeClampExpand('items').name,
    });
    await userEvent.click(expand);
    const collapse = await canvas.findByRole(UI.fadeClampCollapse('items').role, {
      name: UI.fadeClampCollapse('items').name,
    });
    await expect(collapse).toBeVisible();
  },
});

function CollapsedWidthHarness() {
  const [width, setWidth] = useState<number>(320);
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Button type="button" size="compact-xs" onClick={() => setWidth(0)}>
          Width 0
        </Button>
        <Button type="button" size="compact-xs" onClick={() => setWidth(1)}>
          Width 1
        </Button>
        <Button type="button" size="compact-xs" onClick={() => setWidth(320)}>
          Width 320
        </Button>
      </Group>
      <Box w={width} display="flex">
        <FadeClamp label="description" lines={2} c="dimmed">
          Plain-English breakdowns of public filings.
        </FadeClamp>
      </Box>
    </Stack>
  );
}

const nextFrames = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });

export const CollapsedWidthNoFalseClamp = meta.story({
  name: '[REQ-channel-027.S2] Collapsed width does not falsely clamp one-line text',
  tags: ['no-visual'],
  render: () => <CollapsedWidthHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const expandId = UI.fadeClampExpand('description');
    const queryExpand = () => canvas.queryByRole(expandId.role, { name: expandId.name });

    await expect(canvas.getByText('Plain-English breakdowns of public filings.')).toBeVisible();
    await nextFrames();
    await expect(queryExpand()).toBeNull();
    await expect(canvasElement.querySelector('[data-clamped="true"]')).toBeNull();

    // Mirrors Chromium captureBeyondViewport shrinking the layout viewport to 1px (root width 0px).
    await userEvent.click(canvas.getByRole('button', { name: 'Width 0' }));
    await nextFrames();
    await expect(queryExpand()).toBeNull();
    await expect(canvasElement.querySelector('[data-clamped="true"]')).toBeNull();

    // Direct viewport child at 1px width (narrower than a single glyph).
    await userEvent.click(canvas.getByRole('button', { name: 'Width 1' }));
    await nextFrames();
    await expect(queryExpand()).toBeNull();
    await expect(canvasElement.querySelector('[data-clamped="true"]')).toBeNull();

    // Restored to full desktop width.
    await userEvent.click(canvas.getByRole('button', { name: 'Width 320' }));
    await nextFrames();
    await expect(queryExpand()).toBeNull();
    await expect(canvasElement.querySelector('[data-clamped="true"]')).toBeNull();
  },
});
