import type { ReactElement } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { createOrpcUtils } from '../shared/api';
import { TID, UI } from '../shared/ui/lib/test-ids';
import type { FakeChannelServer } from './fake-channel-server';
import { makeDefaultChannelDetail } from './mock-api';
import { renderWithProviders } from './render';

export function channelField(
  key: string,
  label: string,
  overrides: Partial<FieldDefinition> = {},
): FieldDefinition {
  return {
    key,
    label,
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: '',
    givenTo: [],
    removed: false,
    ...overrides,
  };
}

export function withChannelFields(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return makeDefaultChannelDetail({
    fieldDefinitions: [channelField('tagline', 'Tagline'), channelField('sign-off', 'Sign-off')],
    channelFieldValues: { tagline: 'Follow the money', 'sign-off': 'Stay curious' },
    ...overrides,
  });
}

export function renderWithServer(
  renderEl: (id: string) => ReactElement,
  server: FakeChannelServer,
  initialId = 'ch_1',
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderWithProviders(renderEl(initialId), {
    client: server.client,
    queryClient,
  });
  return {
    queryClient,
    refetch: (id = initialId) =>
      queryClient.refetchQueries({
        queryKey: createOrpcUtils(server.client).channels.get.key({ input: { channelId: id } }),
      }),
    switchTo: (id: string) => view.rerender(renderEl(id)),
  };
}

export const waitForDetail = () => screen.findByRole('button', { name: 'Edit channel' });

export const editChannelButton = () =>
  screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name });

export const openEditModal = async (user: ReturnType<typeof userEvent.setup>) => {
  const btn = await screen.findByRole(UI.editChannelButton.role, {
    name: UI.editChannelButton.name,
  });
  await user.click(btn);
  return screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
};

export const findEditChannelModal = () =>
  screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });

export const descriptionInput = (modal: HTMLElement) =>
  within(modal).getByRole(UI.channelDetailDescriptionInput.role, {
    name: UI.channelDetailDescriptionInput.name,
  }) as HTMLTextAreaElement;

export const nameInput = (modal: HTMLElement) =>
  within(modal).getByRole(UI.channelDetailNameInput.role, {
    name: UI.channelDetailNameInput.name,
  }) as HTMLInputElement;

export const saveChangesButton = (modal: HTMLElement) =>
  within(modal).getByRole(UI.saveChannelChangesButton.role, {
    name: UI.saveChannelChangesButton.name,
  });

export const scriptStep = () => screen.getByTestId(TID.stepTimelineItem('script'));

/** The step's visible label, so a caller says `stepPauseToggle('script')` and reads `Script`. */
const STEP_LABEL: Record<string, string> = {
  topic: 'Topic',
  investigation: 'Investigation',
  script: 'Script',
  material: 'Material',
  assembly: 'Assembly',
};

/** The one review `Switch` of a step (`D13`, `REQ-channel-030.S1`): `Pause after <Step> for review`. */
export const stepPauseToggle = (step: string) => {
  const id = UI.stepPauseToggle(STEP_LABEL[step] ?? step);
  return within(screen.getByTestId(TID.stepTimelineItem(step))).getByRole(id.role, {
    name: id.name,
  });
};

export const salvageRadio = (option: 'AI repairs it' | 'I fix it') => {
  const id = UI.salvageOptionRadio(option);
  return screen.getByRole(id.role, { name: id.name });
};

export const editSeriesEpisodeFieldsButton = () =>
  screen.getByRole(UI.editSeriesEpisodeFieldsButton.role, {
    name: UI.editSeriesEpisodeFieldsButton.name,
  });

export const findSeriesEpisodeFieldsModal = () =>
  screen.findByRole(UI.editSeriesEpisodeFieldsModal.role, {
    name: UI.editSeriesEpisodeFieldsModal.name,
  });

export const findToastRegion = () =>
  screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

export const toastRegion = () =>
  screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
