import { Stack, Text } from '@mantine/core';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { setStoryViewport } from '../../../../test/story-viewport';
import { UI } from '../../lib/test-ids';
import { InfoTip } from './InfoTip';

const meta = preview.meta({ title: 'Shared/Primitives/InfoTip', component: InfoTip });

const PARAGRAPH =
  'Fields filled when a series or an episode is created. Channel fields live at the top of this page, and every step reads the ones it is given.';

export const LongExplanation = meta.story({
  tags: ['no-visual'],
  name: '[DR4] A long explanation keeps its header and scrolls only its body',
  render: () => (
    <InfoTip
      mode="drawer"
      subject="these fields"
      description={
        <Stack>
          {Array.from({ length: 30 }, (_, index) => (
            <Text key={index} size="sm">
              {`${index + 1}. ${PARAGRAPH}`}
            </Text>
          ))}
        </Stack>
      }
    />
  ),
  play: async () => {
    const screen = within(document.body);
    const id = UI.seriesEpisodeFieldsExplanationDrawer;
    for (const width of [1440, 375]) {
      await setStoryViewport(width, 812);
      await userEvent.click(screen.getByRole('button', { name: id.name }));
      const panel = await screen.findByRole(id.role, { name: id.name });
      await waitFor(() => expect(getComputedStyle(panel).transform).toBe('none'));
      const body = panel.lastElementChild as HTMLElement;
      const close = screen.getByRole('button', { name: UI.closeExplanationButton.name });
      const header = close.getBoundingClientRect().top;

      expect(panel.scrollHeight).toBeLessThanOrEqual(panel.clientHeight);
      expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
      // Keyboard readers reach the body to scroll it.
      await userEvent.tab();
      await waitFor(() => expect(document.activeElement).toBe(body));
      body.scrollTop = body.scrollHeight;
      expect(body.scrollTop).toBeGreaterThan(0);
      expect(close.getBoundingClientRect().top).toBe(header);

      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole(id.role, { name: id.name })).toBeNull());
    }
  },
});
