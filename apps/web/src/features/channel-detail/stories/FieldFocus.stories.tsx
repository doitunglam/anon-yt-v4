import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import { UI } from '../../../shared/ui';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { ChannelDetailPage } from '../page/ChannelDetailPage';

const channel = makeDefaultChannelDetail({
  id: 'ch_field_focus',
  name: 'Field focus',
  fieldDefinitions: ['Disclaimer tagline', 'House tone'].map((label, index) => ({
    key: `field_${index}`,
    label,
    level: 'channel' as const,
    kind: 'text' as const,
    filledBy: 'owner' as const,
    instruction: '',
    givenTo: [],
    removed: false,
  })),
});
const meta = preview.meta({
  title: 'Features/ChannelDetail/Field focus',
  component: ChannelDetailPage,
});
export const AddedFieldClearsFooter = meta.story({
  name: '[REQ-channel-034.S6] Added field clears the sticky footer',
  tags: ['visual-viewport'],
  globals: { viewport: { value: 'phone375', isRotated: false } },
  parameters: {
    viewport: {
      options: { phone375: { name: 'Phone 375', styles: { width: '375px', height: '667px' } } },
    },
    apiClient: () => createFakeChannelServer([channel]).client,
  },
  render: () => <ChannelDetailPage channelId={channel.id} />,
  play: async () => {
    await expect(window.innerWidth, '375px field editor viewport').toBe(375);
    await userEvent.click(
      await screen.findByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = within(
      await screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    );
    const add = modal.getByRole(UI.attributeAddRowButton.role, {
      name: UI.attributeAddRowButton.name,
    });
    add.scrollIntoView({ block: 'end' });
    await userEvent.click(add);
    const input = modal
      .getAllByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
      .at(-1)!;
    await waitFor(() => expect(input).toHaveFocus());
    const save = modal.getByRole(UI.saveChannelChangesButton.role, {
      name: UI.saveChannelChangesButton.name,
    });
    let footer: HTMLElement | null = save;
    while (footer && getComputedStyle(footer).position !== 'sticky') footer = footer.parentElement;
    await expect(footer).not.toBeNull();
    await expect(input.getBoundingClientRect().bottom, 'footer clearance').toBeLessThanOrEqual(
      footer!.getBoundingClientRect().top,
    );
  },
});
