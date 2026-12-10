import { Stack, Text } from '@mantine/core';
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
