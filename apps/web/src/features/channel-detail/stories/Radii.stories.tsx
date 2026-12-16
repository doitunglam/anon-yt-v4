import { expect, screen, userEvent, within } from 'storybook/test';
import type { FieldDefinition } from '@aio/contract';
import preview from '../../../../.storybook/preview';
import { TID, UI } from '../../../shared/ui';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { expectStoryNoTouchingRadii } from '../../../test/story-radii';
import { ChannelDetailPage } from '../page/ChannelDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for `RULE-no-touching-radii` / `[UIC-H8]`:
 * channel detail and the Edit channel attribute table keep clean spacing between rounded surfaces,
 * concentric or clipped nested radii, and no double-framed key box.
 */

function field(
  overrides: Partial<FieldDefinition> & { key: string; label: string },
): FieldDefinition {
  return {
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: '',
    givenTo: [],
    removed: false,
    ...overrides,
  };
}

const channelWithFields = makeDefaultChannelDetail({
  id: 'ch_radii',
  name: 'Radii Finance',
  planValidation: {
    valid: false,
    refusal: 'Script needs Fact sheet',
    problems: [{ code: 'MISSING_DEPENDENCY', message: 'Script needs Fact sheet', step: 'script' }],
  },
  fieldDefinitions: [
    field({
      key: 'target-audience',
      label: 'Target audience',
      instruction: 'Who every episode is written for.',
    }),
    field({
      key: 'house-tone',
      label: 'House tone',
      instruction: 'How the narrator sounds.',
      removed: true,
    }),
  ],
  channelFieldValues: {
    'target-audience': 'Retail investors',
    'house-tone': 'Dry, analytical.',
  },
});

const meta = preview.meta({
  title: 'Features/ChannelDetail/Radii',
  component: ChannelDetailPage,
  tags: ['no-visual'],
  args: { channelId: 'ch_radii' },
});

export const ChannelDetailRadii = meta.story({
  name: '[UIC-H8] Channel detail at rest satisfies RULE-no-touching-radii',
  parameters: {
    apiClient: () => createFakeChannelServer([channelWithFields]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_radii" />,
  play: async () => {
    await screen.findByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });
    expectStoryNoTouchingRadii(undefined, { label: 'channel detail at rest' });
  },
});

export const ChannelFieldsEditModalRadii = meta.story({
  name: '[UIC-H8] Channel fields attribute table in edit mode satisfies RULE-no-touching-radii',
  parameters: {
    apiClient: () => createFakeChannelServer([channelWithFields]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_radii" />,
  play: async () => {
    await screen.findByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });
    await userEvent.click(
      screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const scoped = within(modal);
    const firstRow = scoped.getAllByTestId(TID.attributeRow)[0]!;
    await userEvent.click(
      within(firstRow).getByRole(UI.attributeNameInput.role, {
        name: UI.attributeNameInput.name,
      }),
    );
    await expect(firstRow).toHaveAttribute('data-expanded', 'true');
    expectStoryNoTouchingRadii(modal, { label: 'Edit channel modal with expanded row' });
  },
});
