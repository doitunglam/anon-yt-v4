import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { UI } from '../../shared/ui/test-ids';
import { makeDefaultChannelDetail } from '../../test/mock-api';
import { createFakeChannelServer, type FakeChannelServer } from '../../test/fake-channel-server';
import { renderWithProviders } from '../../test/render';
import { ChannelDetailPage } from './ChannelDetailPage';

// Scenario tests for REQ-channel-014/015/018/019. They run against the stateful fake server
// (apps/web/src/test/fake-channel-server.ts), so the transitions under test are real.

function channelField(key: string, label: string): FieldDefinition {
  return {
    key,
    label,
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: '',
    givenTo: [],
    removed: false,
  };
}

function withChannelFields(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return makeDefaultChannelDetail({
    fieldDefinitions: [channelField('tagline', 'Tagline'), channelField('sign-off', 'Sign-off')],
    channelFieldValues: { tagline: 'Follow the money', 'sign-off': 'Stay curious' },
    ...overrides,
  });
}

function renderPage(server: FakeChannelServer, channelId = 'ch_1') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderWithProviders(<ChannelDetailPage channelId={channelId} />, {
    client: server.client,
    queryClient,
  });
  return {
    queryClient,
    refetch: (id = channelId) => queryClient.refetchQueries({ queryKey: ['channels', id] }),
    switchTo: (id: string) => view.rerender(<ChannelDetailPage channelId={id} />),
  };
}

const waitForDetail = () => screen.findByRole('heading', { level: 1 });
const editChannelButton = () =>
  screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name });
const openEditModal = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(editChannelButton());
  return screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
};
const descriptionInput = (modal: HTMLElement) =>
  within(modal).getByRole(UI.channelDetailDescriptionInput.role, {
    name: UI.channelDetailDescriptionInput.name,
  }) as HTMLTextAreaElement;
const nameInput = (modal: HTMLElement) =>
  within(modal).getByRole(UI.channelDetailNameInput.role, {
    name: UI.channelDetailNameInput.name,
  }) as HTMLInputElement;
const scriptToggle = () => {
  const id = UI.toggleStepReviewButtonMatch('script');
  return screen.getByRole(id.role, { name: id.name });
};
const salvageSelect = () =>
  screen.getByRole(UI.salvageModeSelect.role, {
    name: UI.salvageModeSelect.name,
  }) as HTMLSelectElement;
const editCustomFieldsButton = () =>
  screen.getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name });
const findCustomFieldsModal = () =>
  screen.findByRole(UI.customFieldsModal.role, { name: UI.customFieldsModal.name });
const taglineInput = (modal: HTMLElement) => {
  const id = UI.channelCustomFieldInput('Tagline');
  return within(modal).getByRole(id.role, { name: id.name }) as HTMLInputElement;
};
const saveDescription = (modal: HTMLElement) =>
  within(modal).getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name });
const deleteChannelButton = () =>
  screen.getByRole(UI.deleteChannelButton.role, { name: UI.deleteChannelButton.name });
const confirmDeleteButton = () =>
  screen.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name });
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

describe('REQ-channel-014 detail page', () => {
  it('[REQ-channel-014.S4] a failed step toggle keeps showing the old mode', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    server.failNext('setStepReview', 'Review store down');
    await user.click(scriptToggle());
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Review update failed'));
    expect(scriptToggle()).toHaveTextContent('Owner');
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

    await step(
      'setStepReview',
      () => user.click(scriptToggle()),
      'Updating review map…',
      /set to Auto/,
    );
    await step(
      'updateOutputPlan',
      () => user.selectOptions(salvageSelect(), 'manual'),
      'Saving output plan…',
      /Output plan saved/,
    );
    await step(
      'setFieldDefinitions',
      async () => {
        await user.click(editCustomFieldsButton());
        const modal = await findCustomFieldsModal();
        await user.type(
          within(modal).getByRole(UI.fieldLabelInput.role, { name: UI.fieldLabelInput.name }),
          'Sign-off',
        );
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
        await user.click(saveDescription(editModal));
      },
      'Saving…',
      /Saved/,
    );
    await user.keyboard('{Escape}');
    await step(
      'delete',
      async () => {
        await user.click(deleteChannelButton());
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
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    const hold = server.hold('setStepReview');

    await user.click(scriptToggle());
    await hold.arrived;
    await user.click(scriptToggle());

    expect(server.spies.channelsSetStepReview).toHaveBeenCalledTimes(1);
    expect(scriptToggle()).toBeDisabled();

    hold.release();
    await waitFor(() => expect(scriptToggle()).toHaveTextContent('Auto'));
    expect(scriptToggle()).toBeEnabled();
    expect(server.spies.channelsSetStepReview).toHaveBeenCalledTimes(1);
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

    await user.click(saveDescription(editModal));
    await hold.arrived;
    await user.click(saveDescription(editModal));

    expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
    expect(saveDescription(editModal)).toBeDisabled();
    expect(input).toHaveAttribute('readonly');

    hold.release();
    await waitFor(() => expect(saveDescription(editModal)).toBeEnabled());
    expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1);
  });

  it('[REQ-channel-018.S3] while a delete is pending no other write can start', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    const hold = server.hold('delete');

    await user.click(deleteChannelButton());
    await user.click(confirmDeleteButton());
    await hold.arrived;

    expect(scriptToggle()).toBeDisabled();
    expect(editChannelButton()).toBeDisabled();
    await user.click(scriptToggle());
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
    await staleGet.arrived; // this read saw script = Owner

    await user.click(scriptToggle());
    await waitFor(() => expect(scriptToggle()).toHaveTextContent('Auto'));

    staleGet.release();
    await new Promise((r) => setTimeout(r, 0));
    await waitFor(() => expect(scriptToggle()).toHaveTextContent('Auto'));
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

    await user.click(saveDescription(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Saved'));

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

    await user.click(saveDescription(modal));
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

    await user.click(saveDescription(modal));
    await hold.arrived;
    server.changeElsewhere('ch_1', (ch) => {
      ch.description = 'Elsewhere meanwhile.';
    });
    await refetch();
    expect(input.value).toBe('Draft to keep.');

    hold.reject('Database unavailable');
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Save failed: Database unavailable'),
    );
    expect(input.value).toBe('Draft to keep.');

    await waitFor(() => expect(saveDescription(modal)).toBeEnabled());
    await user.click(saveDescription(modal));
    await waitFor(() => expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(2));
    expect(server.spies.channelsUpdate.mock.calls[1]?.[0]).toMatchObject({
      description: 'Draft to keep.',
    });
    await waitFor(() => expect(server.current('ch_1')?.description).toBe('Draft to keep.'));

    // Clean again: a later change elsewhere is followed.
    server.changeElsewhere('ch_1', (ch) => {
      ch.description = 'Later change.';
    });
    await refetch();
    await waitFor(() => expect(input.value).toBe('Later change.'));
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

    await user.click(saveDescription(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Save failed: Values store down'));

    expect(server.current('ch_1')?.name).toBe('New Name');
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New Name'),
    );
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
      screen.queryByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name }),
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
      screen.queryByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name }),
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
    await user.click(saveDescription(modal));
    await hold.arrived;
    server.deleteElsewhere('ch_1');
    hold.release();
    await waitFor(() => expect(within(document.body).getByText(/Save failed/)).toBeInTheDocument());
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save description' })).not.toBeInTheDocument(),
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
    await user.click(saveDescription(modal));
    await hold.arrived;
    server.changeElsewhere('ch_1', (ch) => {
      ch.name = 'Renamed Elsewhere';
      ch.description = 'Changed elsewhere.';
    });
    await refetch();
    await waitFor(() => expect(nameInput(modal).value).toBe('Renamed Elsewhere'));

    hold.release();
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Saved'));
    await waitFor(() => expect(saveDescription(modal)).toBeEnabled());

    expect(taglineInput(modal).value).toBe('New tagline');
    expect(server.values('ch_1').tagline).toBe('New tagline');
    // M10 / N6: the click-time copy ("Anon Analyst") never comes back.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Renamed Elsewhere');
    expect(nameInput(modal).value).toBe('Renamed Elsewhere');
    expect(descriptionInput(modal).value).toBe('Changed elsewhere.');
    expect(screen.queryByText('Anon Analyst')).not.toBeInTheDocument();
    // The saved input is clean: saving again sends nothing.
    await user.click(saveDescription(modal));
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
    await user.click(saveDescription(modal));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Saved'));
    await waitFor(() => expect(saveDescription(modal)).toBeEnabled());

    expect(server.spies.channelsUpdate).not.toHaveBeenCalled();
    expect(taglineInput(modal).value).toBe('New tagline');
    // M11 / N7: the confirmed write is followed by the server state, not the stale copy.
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Renamed Elsewhere'),
    );
    expect(nameInput(modal).value).toBe('Renamed Elsewhere');
    expect(screen.queryByText('Anon Analyst')).not.toBeInTheDocument();

    // A write whose response carries the channel: the page shows what it returned.
    server.changeElsewhere('ch_1', (ch) => {
      ch.name = 'Second Rename';
    });
    await user.click(scriptToggle());
    await waitFor(() => expect(scriptToggle()).toHaveTextContent('Auto'));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Second Rename'),
    );
  });
});

describe('REQ-channel-022 plan saves are compare-and-set on the plan shown', () => {
  it('[REQ-channel-022.S3] the detail page shows a plan conflict and then the latest plan', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer();
    renderPage(server);
    await waitForDetail();
    expect(scriptToggle()).toHaveTextContent('Owner');
    const salvage = salvageSelect;
    expect(salvage().value).toBe('ai');

    // Another tab sets script to Auto; this page has not refetched.
    server.changeElsewhere('ch_1', (ch) => {
      ch.outputPlan.types = ch.outputPlan.types.map((t) =>
        t.step === 'script' ? { ...t, approver: 'agent' } : t,
      );
    });

    await user.selectOptions(salvage(), 'manual');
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
      expect(toastRegion()).toHaveTextContent('Save failed: Output plan changed elsewhere'),
    );
    // M4 / N3: the page re-reads and shows the stored plan, not the rejected one.
    await waitFor(() => expect(scriptToggle()).toHaveTextContent('Auto'));
    expect(salvage().value).toBe('ai');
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

    await user.click(editCustomFieldsButton());
    const modal = await findCustomFieldsModal();
    const fieldLabel = () =>
      within(modal).getByRole(UI.fieldLabelInput.role, {
        name: UI.fieldLabelInput.name,
      }) as HTMLInputElement;
    await user.type(fieldLabel(), 'Sign-off');
    await user.click(
      within(modal).getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    );
    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1));
    expect(sentBase(server)?.map((d) => d.label)).toEqual(['Tagline']);

    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Save failed: Field definitions changed elsewhere'),
    );
    await waitFor(() => expect(within(modal).getAllByText('Motto').length).toBeGreaterThan(0));
    expect(within(modal).queryByText('Tagline')).not.toBeInTheDocument();
    expect(fieldLabel().value).toBe('Sign-off');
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

    await user.click(editCustomFieldsButton());
    const modal = await findCustomFieldsModal();
    await user.click(
      within(modal).getByRole(UI.removeFieldButton.role, { name: UI.removeFieldButton.name }),
    );
    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1));
    expect(sentBase(server)?.map((d) => d.key)).toEqual(['tagline']);
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Save failed: Field definitions changed elsewhere'),
    );
    const stored = server.current('ch_1');
    expect(stored?.fieldDefinitions.map((d) => [d.key, d.removed])).toEqual([
      ['tagline', false],
      ['sign-off', false],
    ]);
    await waitFor(() =>
      expect(
        within(modal).getAllByRole(UI.removeFieldButton.role, { name: UI.removeFieldButton.name }),
      ).toHaveLength(2),
    );
    expect(within(modal).getAllByText('Sign-off').length).toBeGreaterThan(0);
  });
});
