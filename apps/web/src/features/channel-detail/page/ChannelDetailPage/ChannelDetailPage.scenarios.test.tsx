import { describe, expect, it, vi } from 'vitest';
import { createOrpcUtils } from '../../../../shared/api';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import type { FieldDefinition } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import { createMockApiClient, makeDefaultChannelDetail } from '../../../../test/mock-api';
import {
  createFakeChannelServer,
  type FakeChannelServer,
} from '../../../../test/fake-channel-server';
import { renderWithProviders } from '../../../../test/render';
import {
  channelField,
  descriptionInput,
  editChannelButton,
  editSeriesEpisodeFieldsButton,
  findSeriesEpisodeFieldsModal,
  nameInput,
  openEditModal,
  renderWithServer,
  salvageRadio,
  scriptStep,
  stepPauseToggle,
  toastRegion,
  waitForDetail,
  withChannelFields,
} from '../../../../test/channel-fixtures';
import { PASSIVE_SUBMIT_DEBOUNCE_MS } from '../../hooks/usePassivePlanCommit';
import { ChannelDetailPage } from './ChannelDetailPage';

const renderPage = (server: FakeChannelServer, channelId = 'ch_1') =>
  renderWithServer((id) => <ChannelDetailPage channelId={id} />, server, channelId);

const taglineInput = (modal: HTMLElement) => {
  const id = UI.attributeValueInput('Tagline');
  return within(modal).getByRole(id.role, { name: id.name }) as HTMLTextAreaElement;
};
/** A confirmed save closes the editor (`DR8`). */
const waitForEditorClosed = () =>
  waitFor(() =>
    expect(
      screen.queryByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    ).not.toBeInTheDocument(),
  );
const saveChanges = (modal: HTMLElement) =>
  within(modal).getByRole(UI.saveChannelChangesButton.role, {
    name: UI.saveChannelChangesButton.name,
  });
/** D12: the header's one destructive action is an inline trash icon that confirms in place. */
const triggerDeleteConfirm = async (user: ReturnType<typeof userEvent.setup>) => {
  const id = UI.deleteEntityButton('channel');
  await user.click(screen.getByRole(id.role, { name: id.name }));
};
const confirmDeleteButton = () =>
  screen.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name });

describe('REQ-channel-014 detail page', () => {
  it('[REQ-channel-014.S4] a failed step toggle keeps showing the old mode', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    await expect(stepPauseToggle('script')).toBeChecked();
    server.failNext('updateOutputPlan', 'Review store down');
    await user.click(stepPauseToggle('script'));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Could not save changes'));
    expect(stepPauseToggle('script')).toBeChecked();
    expect(within(scriptStep()).getByText('Pauses for your review')).toBeInTheDocument();
    expect(server.current('ch_1')?.reviewMap.steps.find((s) => s.step === 'script')?.mode).toBe(
      'owner',
    );
  });
});

describe('REQ-channel-015 toasts on every write', () => {
  it('[REQ-channel-015.S4] every detail-page write shows a pending toast and then its success', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({ fieldDefinitions: [channelField('tagline', 'Tagline')] }),
    ]);
    renderPage(server);
    await waitForDetail();

    async function step(
      method: Parameters<FakeChannelServer['hold']>[0],
      act: () => Promise<void>,
      pending: string,
      success: RegExp,
    ) {
      const hold = server.hold(method);
      await act();
      await hold.arrived;
      await waitFor(() => expect(toastRegion()).toHaveTextContent(pending));
      hold.release();
      await waitFor(() => expect(toastRegion()).toHaveTextContent(success));
    }

    // RULE-passive-submit (docs/ui-guide.md §13): passive changes inside one 250 ms quiet window
    // batch into one write. The test controls that window with fake timers (§13 Implementation)
    // instead of racing the wall clock between the two clicks. The clicks are dispatched directly:
    // user-event's act wrapper awaits a real `setTimeout(0)` that fake timers would hold forever.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      act(() => {
        fireEvent.click(stepPauseToggle('script'));
      });
      act(() => {
        fireEvent.click(salvageRadio('I fix it'));
      });
      await act(() => vi.advanceTimersByTimeAsync(PASSIVE_SUBMIT_DEBOUNCE_MS));
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Output plan saved')).not.toBeInTheDocument();
    await step(
      'setFieldDefinitions',
      async () => {
        await user.click(editSeriesEpisodeFieldsButton());
        const modal = await findSeriesEpisodeFieldsModal();
        await user.click(
          within(modal).getByRole(UI.attributeAddRowButton.role, {
            name: UI.attributeAddRowButton.name,
          }),
        );
        const names = within(modal).getAllByRole(UI.attributeNameInput.role, {
          name: UI.attributeNameInput.name,
        });
        await user.type(names[names.length - 1]!, 'Closing Note');
        await user.click(
          within(modal).getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
        );
      },
      'Saving fields…',
      /Fields saved/,
    );
    await user.keyboard('{Escape}');
    await step(
      'update',
      async () => {
        const editModal = await openEditModal(user);
        const input = descriptionInput(editModal);
        await user.clear(input);
        await user.type(input, 'New description.');
        await user.click(saveChanges(editModal));
      },
      'Saving…',
      /Channel saved/,
    );
    await user.keyboard('{Escape}');
    await step(
      'delete',
      async () => {
        await triggerDeleteConfirm(user);
        await user.click(confirmDeleteButton());
      },
      'Deleting channel…',
      /Channel deleted/,
    );
    expect(server.current('ch_1')).toBeUndefined();
  });
});

describe('REQ-channel-018 pending owner actions', () => {
  it('[REQ-channel-018.S1] double-clicking a step toggle sends one request', async () => {
    const user = userEvent.setup();
    const channel = makeDefaultChannelDetail();
    channel.outputPlan.types = channel.outputPlan.types.map((type) =>
      type.step === 'script' ? { ...type, approver: 'owner' } : type,
    );
    const server = createFakeChannelServer([channel]);
    renderPage(server);
    await waitForDetail();
    await expect(stepPauseToggle('script')).toBeChecked();
    await user.click(stepPauseToggle('script'));
    await user.click(stepPauseToggle('script'));
    expect(stepPauseToggle('script')).toBeEnabled();
    expect(stepPauseToggle('script')).toBeChecked();
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();
  });

  it('[REQ-channel-018.S2] Save description clicked twice while pending sends one update', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    const editModal = await openEditModal(user);
    const input = descriptionInput(editModal);
    await user.clear(input);
    await user.type(input, 'Edited once.');
    const hold = server.hold('update');

    await user.click(saveChanges(editModal));
    await hold.arrived;
    await user.click(saveChanges(editModal));

    expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    expect(saveChanges(editModal)).toHaveAttribute('aria-disabled', 'true');
    expect(saveChanges(editModal)).toHaveAttribute('aria-busy', 'true');
    saveChanges(editModal).focus();
    await user.keyboard('{Enter}');
    expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    expect(input).toHaveAttribute('readonly');

    hold.release();
    await waitForEditorClosed();
    expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
  });

  it('[REQ-channel-018.S3] while a delete is pending no other write can start', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    const hold = server.hold('delete');

    await triggerDeleteConfirm(user);
    await user.click(confirmDeleteButton());
    await hold.arrived;

    expect(stepPauseToggle('script')).toBeDisabled();
    expect(editChannelButton()).toBeDisabled();
    await user.click(stepPauseToggle('script'));
    await user.click(editChannelButton());
    expect(server.spies.channelsSetStepReview).not.toHaveBeenCalled();
    expect(server.spies.channelsUpdate).not.toHaveBeenCalled();
    hold.release();
  });

  it('[REQ-channel-018.S4] a stale read does not overwrite a confirmed write', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    const { refetch } = renderPage(server);
    await waitForDetail();

    const staleGet = server.hold('get');
    void refetch();
    await staleGet.arrived; // this read saw the script switch checked

    await user.click(stepPauseToggle('script'));
    await waitFor(() => expect(stepPauseToggle('script')).not.toBeChecked());

    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));
    staleGet.release();
    await new Promise((r) => setTimeout(r, 0));
    await waitFor(() => expect(stepPauseToggle('script')).not.toBeChecked());
    expect(server.current('ch_1')?.reviewMap.steps.find((s) => s.step === 'script')?.mode).toBe(
      'auto',
    );
  });
});

describe('REQ-channel-019 editor drafts versus server state', () => {
  it('[REQ-channel-019.S2] opening another channel drops the unsaved draft of the previous one', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({ id: 'ch_1', description: 'First channel.' }),
      makeDefaultChannelDetail({ id: 'ch_2', description: 'Second channel.' }),
    ]);
    const { switchTo } = renderPage(server, 'ch_2');
    await waitForDetail();
    const modal2 = await openEditModal(user);
    const input = descriptionInput(modal2);
    await user.clear(input);
    await user.type(input, 'Unsaved on two.');
    switchTo('ch_1');
    await screen.findByText('First channel.');
    const modal1 = await openEditModal(user);
    await waitFor(() => expect(descriptionInput(modal1).value).toBe('First channel.'));
  });

  it('[REQ-channel-019.S3] a clean editor follows a change made elsewhere', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    const { refetch } = renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    const input = descriptionInput(modal);
    server.changeElsewhere('ch_1', (ch) => {
      ch.name = 'Renamed Elsewhere';
      ch.description = 'Changed elsewhere.';
    });
    await refetch();
    await waitFor(() => expect(input.value).toBe('Changed elsewhere.'));
    expect(nameInput(modal).value).toBe('Renamed Elsewhere');
  });

  it('[REQ-channel-019.S4] a dirty input shows that the server value changed', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    const { refetch } = renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    const input = descriptionInput(modal);
    await user.clear(input);
    await user.type(input, 'My draft.');
    server.changeElsewhere('ch_1', (ch) => {
      ch.description = 'Their version.';
    });
    await refetch();
    await waitFor(() => expect(within(modal).getByText('Changed elsewhere')).toBeInTheDocument());
    expect(input.value).toBe('My draft.');
  });

  it('[REQ-channel-019.S5] save sends only what the owner changed', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([withChannelFields()]);
    renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    const input = descriptionInput(modal);
    await user.clear(input);
    await user.type(input, 'Only this changed.');
    const tagline = taglineInput(modal);
    await user.clear(tagline);
    await user.type(tagline, 'New tagline');

    server.changeElsewhere('ch_1', (ch) => {
      ch.name = 'Renamed Elsewhere';
    });
    server.setValuesElsewhere('ch_1', { 'sign-off': 'Their sign-off' });

    await user.click(saveChanges(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Channel saved'));

    expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsUpdate.mock.calls[0]?.[0]).toEqual({
      channelId: 'ch_1',
      description: 'Only this changed.',
    });
    expect(server.spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsSetFieldValues.mock.calls[0]?.[0]).toEqual({
      channelId: 'ch_1',
      level: 'channel',
      entityId: 'ch_1',
      values: { tagline: 'New tagline' },
    });
    expect(server.current('ch_1')?.name).toBe('Renamed Elsewhere');
    expect(server.values('ch_1')).toEqual({ tagline: 'New tagline', 'sign-off': 'Their sign-off' });

    await waitForEditorClosed();
    const reopened = await openEditModal(user);
    expect(saveChanges(reopened)).toBeDisabled();
    await user.click(saveChanges(reopened));
    await new Promise((r) => setTimeout(r, 0));
    expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
  });

  it('[REQ-channel-019.S6] a failed save keeps the draft and Save again retries it', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    const { refetch } = renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    const input = descriptionInput(modal);
    await user.clear(input);
    await user.type(input, 'Draft to keep.');
    const hold = server.hold('update');

    await user.click(saveChanges(modal));
    await hold.arrived;
    server.changeElsewhere('ch_1', (ch) => {
      ch.description = 'Elsewhere meanwhile.';
    });
    await refetch();
    expect(input.value).toBe('Draft to keep.');

    hold.reject('Database unavailable');
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Could not save channel: Database unavailable'),
    );
    expect(input.value).toBe('Draft to keep.');

    await waitFor(() => expect(saveChanges(modal)).toBeEnabled());
    await user.click(saveChanges(modal));
    await waitFor(() => expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(2));
    expect(server.spies.channelsUpdate.mock.calls[1]?.[0]).toMatchObject({
      description: 'Draft to keep.',
    });
    await waitFor(() => expect(server.current('ch_1')?.description).toBe('Draft to keep.'));

    // Clean again: a later change elsewhere is followed.
    await waitForEditorClosed();
    server.changeElsewhere('ch_1', (ch) => {
      ch.description = 'Later change.';
    });
    await refetch();
    const reopened = await openEditModal(user);
    await waitFor(() => expect(descriptionInput(reopened).value).toBe('Later change.'));
  });

  it('[REQ-channel-019.S7] partial failure shows what was saved and keeps what was not', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([withChannelFields()]);
    renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    await user.clear(nameInput(modal));
    await user.type(nameInput(modal), 'New Name');
    const tagline = taglineInput(modal);
    await user.clear(tagline);
    await user.type(tagline, 'New tagline');
    server.failNext('setFieldValues', 'Values store down');

    await user.click(saveChanges(modal));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Could not save channel: Values store down'),
    );

    expect(server.current('ch_1')?.name).toBe('New Name');
    await waitFor(() => expect(nameInput(modal).value).toBe('New Name'));
    expect(nameInput(modal).value).toBe('New Name');
    expect(tagline.value).toBe('New tagline');
    expect(server.values('ch_1').tagline).toBe('Follow the money');
  });

  it('[REQ-channel-019.S8] a channel deleted elsewhere shows Not found (clean form)', async () => {
    const server = createFakeChannelServer();
    const { refetch } = renderPage(server);
    await waitForDetail();
    server.deleteElsewhere('ch_1');
    await refetch();
    await waitFor(() => expect(screen.getByText(/Channel not found/)).toBeInTheDocument());
    expect(
      screen.queryByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-019.S8] a channel deleted elsewhere shows Not found (dirty form)', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    const { refetch } = renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    const input = descriptionInput(modal);
    await user.type(input, ' More.');
    server.deleteElsewhere('ch_1');
    await refetch();
    await waitFor(() => expect(screen.getByText(/Channel not found/)).toBeInTheDocument());
    expect(
      screen.queryByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-019.S8] a pending save answered NOT_FOUND shows Not found', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    const input = descriptionInput(modal);
    await user.type(input, ' More.');
    const hold = server.hold('update');
    await user.click(saveChanges(modal));
    await hold.arrived;
    server.deleteElsewhere('ch_1');
    hold.release();
    await waitFor(() =>
      expect(within(document.body).getByText(/Could not save channel/)).toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.saveChannelChangesButton.role, {
          name: UI.saveChannelChangesButton.name,
        }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getAllByText(/Channel not found/).length).toBeGreaterThan(0);
  });
});

describe('REQ-channel-019 a save never puts a click-time copy over newer data', () => {
  it('[REQ-channel-019.S9] a values-only save keeps the newer state read while it was pending', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([withChannelFields()]);
    const { refetch } = renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    const tagline = taglineInput(modal);
    await user.clear(tagline);
    await user.type(tagline, 'New tagline');

    const hold = server.hold('setFieldValues');
    await user.click(saveChanges(modal));
    await hold.arrived;
    server.changeElsewhere('ch_1', (ch) => {
      ch.name = 'Renamed Elsewhere';
      ch.description = 'Changed elsewhere.';
    });
    await refetch();
    await waitFor(() => expect(nameInput(modal).value).toBe('Renamed Elsewhere'));

    hold.release();
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Channel saved'));
    await waitForEditorClosed();
    const reopened = await openEditModal(user);

    expect(taglineInput(reopened).value).toBe('New tagline');
    expect(server.values('ch_1').tagline).toBe('New tagline');
    // M10 / N6: the click-time copy ("Anon Analyst") never comes back.
    expect(nameInput(reopened).value).toBe('Renamed Elsewhere');
    expect(nameInput(reopened).value).toBe('Renamed Elsewhere');
    expect(descriptionInput(reopened).value).toBe('Changed elsewhere.');
    expect(screen.queryByText('Anon Analyst')).not.toBeInTheDocument();
    // The saved input is clean: saving again sends nothing.
    await user.click(saveChanges(reopened));
    expect(server.spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsUpdate).not.toHaveBeenCalled();
  });
});

describe('REQ-channel-019 after a confirmed write the page shows the server state', () => {
  it('[REQ-channel-019.S10] after a confirmed save the page shows the server state, not a stale copy', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([withChannelFields()]);
    renderPage(server);
    await waitForDetail();
    const modal = await openEditModal(user);
    expect(nameInput(modal).value).toBe('Anon Analyst');

    // Another tab renames the channel; this page does not refetch.
    server.changeElsewhere('ch_1', (ch) => {
      ch.name = 'Renamed Elsewhere';
    });
    const tagline = taglineInput(modal);
    await user.clear(tagline);
    await user.type(tagline, 'New tagline');
    await user.click(saveChanges(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Channel saved'));
    await waitForEditorClosed();
    const saved = await openEditModal(user);

    expect(server.spies.channelsUpdate).not.toHaveBeenCalled();
    expect(taglineInput(saved).value).toBe('New tagline');
    // M11 / N7: the confirmed write is followed by the server state, not the stale copy.
    await waitFor(() => expect(nameInput(saved).value).toBe('Renamed Elsewhere'));
    expect(nameInput(saved).value).toBe('Renamed Elsewhere');
    expect(screen.queryByText('Anon Analyst')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');

    // A write whose response carries the channel: the page shows what it returned.
    server.changeElsewhere('ch_1', (ch) => {
      ch.name = 'Second Rename';
    });
    await user.click(stepPauseToggle('script'));
    await waitFor(() => expect(stepPauseToggle('script')).not.toBeChecked());
    const reopenedModal = await openEditModal(user);
    await waitFor(() => expect(nameInput(reopenedModal).value).toBe('Second Rename'));
  });
});

describe('REQ-channel-022 plan saves are compare-and-set on the plan shown', () => {
  it('[REQ-channel-022.S3] the detail page shows a plan conflict and then the latest plan', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    expect(stepPauseToggle('script')).toBeChecked();
    expect(salvageRadio('AI repairs it')).toBeChecked();

    // Another tab sets script to Auto; this page has not refetched.
    server.changeElsewhere('ch_1', (ch) => {
      ch.outputPlan.types = ch.outputPlan.types.map((t) =>
        t.step === 'script' ? { ...t, approver: 'agent' } : t,
      );
    });

    await user.click(salvageRadio('I fix it'));
    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));
    const sent = server.spies.channelsUpdateOutputPlan.mock.calls[0]?.[0] as {
      basePlan?: { types: Array<{ step: string; approver: string }> };
    };
    // M3: the page sends the plan it shows as the base.
    expect(sent.basePlan).toBeDefined();
    expect(
      sent.basePlan?.types.filter((t) => t.step === 'script').map((t) => t.approver),
    ).toContain('owner');

    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent(
        'Could not save changes: Output plan changed elsewhere',
      ),
    );
    // M4 / N3: the page re-reads and shows the stored plan, not the rejected one.
    await waitFor(() => expect(stepPauseToggle('script')).not.toBeChecked());
    expect(salvageRadio('AI repairs it')).toBeChecked();
    // N1 / N2 on the server: nothing reverted, nothing written.
    const stored = server.current('ch_1');
    expect(stored?.outputPlan.salvage).toBe('ai');
    expect(
      stored?.outputPlan.types
        .filter((t) => t.step === 'script')
        .every((t) => t.approver === 'agent'),
    ).toBe(true);
  });
});

describe('REQ-channel-023 definitions saves are compare-and-set on the level shown', () => {
  const tagline = (): FieldDefinition => ({ ...channelField('tagline', 'Tagline') });
  const sentBase = (server: FakeChannelServer) =>
    (
      server.spies.channelsSetFieldDefinitions.mock.calls[0]?.[0] as {
        baseDefinitions?: Array<{ key: string; label: string }>;
      }
    ).baseDefinitions;

  it('[REQ-channel-023.S4] the detail page shows a definitions conflict and then the latest fields', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({ fieldDefinitions: [tagline()], channelFieldValues: {} }),
    ]);
    renderPage(server);
    await waitForDetail();
    server.changeElsewhere('ch_1', (ch) => {
      ch.fieldDefinitions = ch.fieldDefinitions.map((d) =>
        d.key === 'tagline' ? { ...d, label: 'Motto' } : d,
      );
    });

    const modal = await openEditModal(user);
    await user.click(
      within(modal).getByRole(UI.attributeAddRowButton.role, {
        name: UI.attributeAddRowButton.name,
      }),
    );
    const nameInputs = () =>
      within(modal).getAllByRole(UI.attributeNameInput.role, {
        name: UI.attributeNameInput.name,
      }) as HTMLInputElement[];
    await user.type(nameInputs()[nameInputs().length - 1]!, 'Sign-off');
    await user.click(saveChanges(modal));
    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1));
    expect(sentBase(server)?.map((d) => d.label)).toEqual(['Tagline']);

    await waitFor(() =>
      expect(
        within(modal).getByRole(UI.fieldsChangedAlert.role, { name: UI.fieldsChangedAlert.name }),
      ).toBeInTheDocument(),
    );
    expect(
      within(modal).getByRole(UI.loadLatestFieldsButton.role, {
        name: UI.loadLatestFieldsButton.name,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Could not save channel/)).not.toBeInTheDocument();
    await waitFor(() => expect(nameInputs().map((el) => el.value)).toContain('Motto'));
    expect(nameInputs().map((el) => el.value)).not.toContain('Tagline');
    expect(nameInputs().map((el) => el.value)).toContain('Sign-off');
    const stored = server.current('ch_1');
    expect(stored?.fieldDefinitions.map((d) => [d.key, d.label, d.removed])).toEqual([
      ['tagline', 'Motto', false],
    ]);
  });

  it('[REQ-channel-023.S5] a stale Remove does not soft-remove a field added elsewhere', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({ fieldDefinitions: [tagline()], channelFieldValues: {} }),
    ]);
    renderPage(server);
    await waitForDetail();
    server.changeElsewhere('ch_1', (ch) => {
      ch.fieldDefinitions = [...ch.fieldDefinitions, channelField('sign-off', 'Sign-off')];
    });

    const modal = await openEditModal(user);
    const remove = UI.attributeRemoveButton('Tagline');
    await user.click(within(modal).getByRole(remove.role, { name: remove.name }));
    await user.click(saveChanges(modal));
    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1));
    expect(sentBase(server)?.map((d) => d.key)).toEqual(['tagline']);
    await waitFor(() =>
      expect(
        within(modal).getByRole(UI.fieldsChangedAlert.role, { name: UI.fieldsChangedAlert.name }),
      ).toBeInTheDocument(),
    );
    expect(
      within(modal).getByRole(UI.loadLatestFieldsButton.role, {
        name: UI.loadLatestFieldsButton.name,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Could not save channel/)).not.toBeInTheDocument();
    const stored = server.current('ch_1');
    expect(stored?.fieldDefinitions.map((d) => [d.key, d.removed])).toEqual([
      ['tagline', false],
      ['sign-off', false],
    ]);
    await waitFor(() => expect(within(modal).getAllByTestId(TID.attributeRow)).toHaveLength(2));
    const profileLabels = screen
      .getAllByTestId(TID.profileFieldItem)
      .map((item) => item.textContent ?? '');
    expect(profileLabels.some((text) => text.includes('Tagline'))).toBe(true);
    expect(profileLabels.some((text) => text.includes('Sign-off'))).toBe(true);
  });

  it("[REQ-channel-019.S12] a field definitions conflict offers Load latest fields and keeps the owner's edits", async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([withChannelFields()]);
    renderPage(server);
    await waitForDetail();

    const modal = await openEditModal(user);
    const scoped = within(modal);

    // Edit Tagline and Sign-off values, and add a new row House tone with value Calm
    const taglineVal = taglineInput(modal);
    await user.clear(taglineVal);
    await user.type(taglineVal, 'New tagline');

    const signOffValId = UI.attributeValueInput('Sign-off');
    const signOffVal = scoped.getByRole(signOffValId.role, {
      name: signOffValId.name,
    }) as HTMLTextAreaElement;
    await user.clear(signOffVal);
    await user.type(signOffVal, 'Bye for now');

    await user.click(
      scoped.getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name }),
    );
    const nameInputs = () =>
      scoped.getAllByRole(UI.attributeNameInput.role, {
        name: UI.attributeNameInput.name,
      }) as HTMLInputElement[];
    await user.type(nameInputs()[nameInputs().length - 1]!, 'House tone');
    const houseToneValId = UI.attributeValueInput('House tone');
    await user.type(scoped.getByRole(houseToneValId.role, { name: houseToneValId.name }), 'Calm');

    // Another tab (no refetch here) removes Sign-off and adds Sponsor policy
    server.changeElsewhere('ch_1', (ch) => {
      ch.fieldDefinitions = [
        ...ch.fieldDefinitions.map((d) => (d.key === 'sign-off' ? { ...d, removed: true } : d)),
        channelField('sponsor-policy', 'Sponsor policy'),
      ];
    });

    await user.click(saveChanges(modal));
    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1));

    // Inline Alert shows inside Edit channel with Load latest fields; drafts remain intact
    const alert = await scoped.findByRole(UI.fieldsChangedAlert.role, {
      name: UI.fieldsChangedAlert.name,
    });
    expect(alert).toBeInTheDocument();
    const loadLatestBtn = within(alert).getByRole(UI.loadLatestFieldsButton.role, {
      name: UI.loadLatestFieldsButton.name,
    });
    expect(loadLatestBtn).toBeInTheDocument();
    expect(taglineInput(modal).value).toBe('New tagline');
    expect(nameInputs().map((el) => el.value)).toContain('House tone');

    // Clicking Load latest fields rebases the table and clears the Alert
    await user.click(loadLatestBtn);
    await waitFor(() =>
      expect(
        scoped.queryByRole(UI.fieldsChangedAlert.role, { name: UI.fieldsChangedAlert.name }),
      ).not.toBeInTheDocument(),
    );

    const rowsAfterRebase = scoped.getAllByTestId(TID.attributeRow);
    const namesAfterRebase = nameInputs().map((el) => el.value);
    expect(namesAfterRebase).toEqual(['Tagline', 'Sponsor policy', 'House tone']);
    expect(namesAfterRebase).not.toContain('Sign-off');
    expect(taglineInput(modal).value).toBe('New tagline');
    expect(rowsAfterRebase[0]).toHaveAttribute('data-state', 'changed');
    expect(
      (scoped.getByRole(houseToneValId.role, { name: houseToneValId.name }) as HTMLTextAreaElement)
        .value,
    ).toBe('Calm');
    expect(rowsAfterRebase[2]).toHaveAttribute('data-state', 'new');

    // Saving again sends latest baseDefinitions and persists edits without touching removed sign-off
    await user.click(saveChanges(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Channel saved'));
    expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(2);
    const secondCall = server.spies.channelsSetFieldDefinitions.mock.calls[1]?.[0] as {
      baseDefinitions?: Array<{ key: string; removed: boolean }>;
    };
    expect(secondCall.baseDefinitions).toContainEqual(
      expect.objectContaining({ key: 'sponsor-policy', removed: false }),
    );
    expect(secondCall.baseDefinitions).toContainEqual(
      expect.objectContaining({ key: 'sign-off', removed: true }),
    );

    const stored = server.current('ch_1');
    expect(
      stored?.fieldDefinitions.filter((d) => d.level === 'channel' && !d.removed).map((d) => d.key),
    ).toEqual(['tagline', 'sponsor-policy', 'house-tone']);
    expect(stored?.fieldDefinitions.find((d) => d.key === 'sign-off')?.removed).toBe(true);
    expect(server.values('ch_1')).toEqual({
      tagline: 'New tagline',
      'house-tone': 'Calm',
      'sign-off': 'Stay curious',
    });
  });
});

describe('ChannelDetailPage editor state persistence', () => {
  it('[REQ-channel-019.S1] preserves unsaved description edits across refetches and unrelated mutations', async () => {
    const user = userEvent.setup();
    const initial = makeDefaultChannelDetail({
      id: 'ch_1',
      description: 'Original server description.',
    });
    let current = initial;

    const { client, spies } = createMockApiClient({
      channelsGet: async () => ({ ...current }),
      channelsSetStepReview: async () => {
        current = {
          ...current,
          reviewMap: {
            ...current.reviewMap,
            steps: current.reviewMap.steps.map((s) =>
              s.step === 'script' ? { ...s, mode: 'auto', ownerApprovedCount: 0 } : s,
            ),
          },
        };
        return current;
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client, queryClient });

    const modal = await openEditModal(user);
    const descInput = descriptionInput(modal);
    expect(descInput.value).toBe('Original server description.');

    await user.clear(descInput);
    await user.type(descInput, 'Unsaved draft edit.');
    expect(descInput.value).toBe('Unsaved draft edit.');

    // Trigger an unrelated mutation + refetch on the same channel
    await user.click(stepPauseToggle('script'));
    const readsBefore = spies.channelsGet.mock.calls.length;
    await queryClient.refetchQueries({
      queryKey: createOrpcUtils(client).channels.get.key({ input: { channelId: 'ch_1' } }),
    });
    await waitFor(() => expect(spies.channelsGet.mock.calls.length).toBeGreaterThan(readsBefore));

    await waitFor(() => {
      expect(descriptionInput(modal).value).toBe('Unsaved draft edit.');
    });
  });

  it('[REQ-channel-019.S2] reinitializes form state when channelId changes and syncs after a successful save', async () => {
    const user = userEvent.setup();
    const ch1 = makeDefaultChannelDetail({
      id: 'ch_1',
      name: 'Channel One',
      description: 'First channel.',
    });
    const ch2 = makeDefaultChannelDetail({
      id: 'ch_2',
      name: 'Channel Two',
      description: 'Second channel.',
    });

    const { client } = createMockApiClient({
      channelsGet: async ({ channelId }) => (channelId === 'ch_1' ? ch1 : ch2),
      channelsUpdate: async (input) => ({
        ...(input.channelId === 'ch_1' ? ch1 : ch2),
        description: (input.description ?? '').trim(),
      }),
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { rerender } = renderWithProviders(<ChannelDetailPage channelId="ch_1" />, {
      client,
      queryClient,
    });

    const modal1 = await openEditModal(user);
    const descInput = descriptionInput(modal1);
    await user.clear(descInput);
    await user.type(descInput, '  Trimmed after save.  ');
    await user.click(saveChanges(modal1));

    await waitForEditorClosed();
    await waitFor(() => {
      expect(screen.getByText('Trimmed after save.')).toBeInTheDocument();
    });

    rerender(<ChannelDetailPage channelId="ch_2" />);

    await waitFor(() => expect(screen.getByText('Second channel.')).toBeInTheDocument());
    const modal2 = await openEditModal(user);
    await waitFor(() => {
      expect(nameInput(modal2).value).toBe('Channel Two');
      expect(descriptionInput(modal2).value).toBe('Second channel.');
    });
  });
});

describe('REQ-channel-019 a confirmed values save whose re-read fails', () => {
  it('[REQ-channel-019.S11] a failed re-read after a confirmed values save is not shown as a failed save', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        fieldDefinitions: [channelField('tagline', 'Tagline')],
        channelFieldValues: { tagline: 'Follow the money' },
      }),
    ]);
    renderWithServer((id) => <ChannelDetailPage channelId={id} />, server);
    const modal = await openEditModal(user);
    await user.clear(taglineInput(modal));
    await user.type(taglineInput(modal), 'New tagline');

    // The write commits; the read that follows it fails.
    server.failNext('get', 'Network down');
    await user.click(saveChanges(modal));

    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Saved, but refresh failed: Network down'),
    );
    // N8: the confirmed write is never reported as a failed save.
    expect(screen.queryByText(/Could not save channel/)).not.toBeInTheDocument();
    expect(server.values('ch_1').tagline).toBe('New tagline');

    // M12: the saved input shows what the write returned and is clean: Save changes is disabled and sends nothing.
    await waitForEditorClosed();
    const reopened = await openEditModal(user);
    expect(saveChanges(reopened)).toBeDisabled();
    expect(taglineInput(reopened).value).toBe('New tagline');
    expect(server.spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsUpdate).not.toHaveBeenCalled();
  });
});
