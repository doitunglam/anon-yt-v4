import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChannelDetail, OutputType } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';
import { ChannelDetailPage } from './ChannelDetailPage';

const FINANCE_OUTPUT_SPECS: ReadonlyArray<{
  name: string;
  kind: OutputType['kind'];
  step: OutputType['step'];
  approver: OutputType['approver'];
}> = [
  { name: 'Series plan', kind: 'series-plan', step: 'topic', approver: 'owner' },
  { name: 'Research', kind: 'fact-sheet', step: 'investigation', approver: 'owner' },
  { name: 'Clippings', kind: 'clippings', step: 'investigation', approver: 'agent' },
  { name: 'Script', kind: 'script', step: 'script', approver: 'owner' },
  { name: 'Disclaimer', kind: 'document', step: 'script', approver: 'agent' },
  { name: 'Voice-over', kind: 'voice-over', step: 'script', approver: 'agent' },
  { name: 'Shot list', kind: 'shot-list', step: 'script', approver: 'agent' },
  { name: 'Moves', kind: 'moves', step: 'material', approver: 'owner' },
  { name: 'Cut renders', kind: 'cut-renders', step: 'material', approver: 'agent' },
  { name: 'Video', kind: 'video', step: 'assembly', approver: 'owner' },
  { name: 'Package', kind: 'package', step: 'assembly', approver: 'agent' },
  { name: 'Thumbnail A', kind: 'thumbnail', step: 'assembly', approver: 'agent' },
  { name: 'Thumbnail B', kind: 'thumbnail', step: 'assembly', approver: 'agent' },
  { name: 'Shorts', kind: 'shorts', step: 'assembly', approver: 'agent' },
];

function makeFinanceOutputs(approver?: OutputType['approver']): OutputType[] {
  return FINANCE_OUTPUT_SPECS.map((spec, index) => ({
    id: `out_${index + 1}`,
    name: spec.name,
    kind: spec.kind,
    step: spec.step,
    brief: `Brief for ${spec.name}.`,
    checklist: ['Verified against primary source'],
    partChecklist: [],
    approver: approver ?? spec.approver,
    settings: {},
  }));
}

function makeFinanceChannel(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return makeDefaultChannelDetail({
    id: 'ch_1',
    name: 'Anon Analyst',
    outputPlan: { salvage: 'ai', types: makeFinanceOutputs() },
    ...overrides,
  });
}

function findOutputRow(name: string): HTMLElement {
  const row = screen
    .getAllByTestId(TID.outputItem)
    .find((item) => within(item).getByTestId(TID.outputItemName).textContent === name);
  if (!row) throw new Error(`Output row "${name}" not found`);
  return row;
}

function stepGateRadio(step: string, option: 'Pause for me' | 'Keep going'): HTMLElement {
  const id = UI.stepGateRadio(option);
  return within(screen.getByTestId(TID.stepTimelineItem(step))).getByRole(id.role, {
    name: id.name,
  });
}

function salvageRadio(option: 'AI repairs it' | 'I fix it'): HTMLElement {
  const id = UI.salvageOptionRadio(option);
  return screen.getByRole(id.role, { name: id.name });
}

const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

describe('OutputPlanCard (Production plan)', () => {
  it('[REQ-channel-030.S1] renders #production-plan anchor, Timeline steps with gate bands, salvage sentence, legend, and single row menu', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    const planHeading = screen.getByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });
    const planCard = screen
      .getAllByTestId(TID.sectionCard)
      .find((card) => card.contains(planHeading));
    expect(planCard).toBeDefined();
    expect(planCard).toHaveAttribute('id', 'production-plan');

    const scoped = within(planCard!);
    expect(scoped.getByText('14 outputs · 5 review pauses')).toBeInTheDocument();
    expect(scoped.queryByText(/owner gate/i)).not.toBeInTheDocument();
    expect(scoped.queryByText('Full vibe')).not.toBeInTheDocument();

    // Salvage sentence control
    expect(scoped.getByText(/If an output fails its checks/)).toBeInTheDocument();
    expect(salvageRadio('AI repairs it')).toBeChecked();
    expect(salvageRadio('I fix it')).not.toBeChecked();

    // Legend naming actor chips and pause gate band
    expect(scoped.getByText(/who signs off on the output/i)).toBeInTheDocument();
    expect(scoped.getByText(/pipeline waits for your review/i)).toBeInTheDocument();

    // Five steps in Timeline without numbered prefixes, each with SegmentedControl and gateBand
    const expectedSteps = [
      { id: 'topic', label: 'Topic' },
      { id: 'investigation', label: 'Investigation' },
      { id: 'script', label: 'Script' },
      { id: 'material', label: 'Material' },
      { id: 'assembly', label: 'Assembly' },
    ];
    for (const step of expectedSteps) {
      const item = scoped.getByTestId(TID.stepTimelineItem(step.id));
      expect(
        within(item).getByRole(UI.stepGateRadio('Pause for me').role, { name: 'Pause for me' }),
      ).toBeChecked();
      expect(
        within(item).getByRole(UI.stepGateRadio('Keep going').role, { name: 'Keep going' }),
      ).not.toBeChecked();
      const gateBand = within(item).getByTestId(TID.gateBand);
      expect(gateBand).toHaveAttribute('data-gate', 'pause');
      expect(gateBand).toHaveTextContent(`Pipeline pauses here until you review ${step.label}`);
    }
    expect(scoped.queryByText(/^\s*1\.\s+Topic/)).not.toBeInTheDocument();
    expect(scoped.queryByText(/^\s*2\.\s+Investigation/)).not.toBeInTheDocument();

    // Output row grammar: kind text hidden when equal to name (`Script`), shown when distinct (`Research` -> `Fact sheet`)
    const researchRow = findOutputRow('Research');
    expect(within(researchRow).getByTestId(TID.categoryText)).toHaveTextContent('Fact sheet');
    expect(within(researchRow).getByTestId(TID.actorChip)).toHaveAttribute('data-actor', 'you');
    expect(within(researchRow).getByTestId(TID.actorChip)).toHaveTextContent('You');

    const scriptRow = findOutputRow('Script');
    expect(within(scriptRow).queryByTestId(TID.categoryText)).not.toBeInTheDocument();

    const clippingsRow = findOutputRow('Clippings');
    expect(within(clippingsRow).getByTestId(TID.actorChip)).toHaveAttribute('data-actor', 'agent');
    expect(within(clippingsRow).getByTestId(TID.actorChip)).toHaveTextContent('Agent');

    // No separate per-row (i) details or standalone trash icon buttons
    expect(
      within(researchRow).queryByRole('button', { name: 'Details for Research' }),
    ).not.toBeInTheDocument();
    expect(
      within(researchRow).queryByRole('button', { name: 'Remove Research' }),
    ).not.toBeInTheDocument();

    // Single row ⋯ menu holds Edit brief and checks, Move up, Move down, Remove from plan
    const menuId = UI.outputActionsMenu('Thumbnail B');
    await user.click(scoped.getByRole(menuId.role, { name: menuId.name }));
    expect(
      await screen.findByRole(UI.editOutputBriefMenuItem.role, {
        name: UI.editOutputBriefMenuItem.name,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole(UI.removeOutputMenuItem.role, { name: UI.removeOutputMenuItem.name }),
    ).toBeInTheDocument();
  });

  it('[REQ-channel-030.S1] renders flowing gate bands and No review pauses when every step is Keep going', async () => {
    const server = createFakeChannelServer([
      makeFinanceChannel({ outputPlan: { salvage: 'ai', types: makeFinanceOutputs('agent') } }),
    ]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    expect(screen.getByText('14 outputs · No review pauses')).toBeInTheDocument();
    expect(screen.queryByText('Full vibe')).not.toBeInTheDocument();

    const scriptGate = within(screen.getByTestId(TID.stepTimelineItem('script'))).getByTestId(
      TID.gateBand,
    );
    expect(scriptGate).toHaveAttribute('data-gate', 'flow');
    expect(scriptGate).toHaveTextContent('Continues to Material automatically');

    const assemblyGate = within(screen.getByTestId(TID.stepTimelineItem('assembly'))).getByTestId(
      TID.gateBand,
    );
    expect(assemblyGate).toHaveAttribute('data-gate', 'flow');
    expect(assemblyGate).toHaveTextContent('Episode is published without a final review');
  });

  it('[REQ-channel-035.S1] consequence tooltips and Production plan InfoTip open with exact copy and dismiss on Escape', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    // Production plan (i) InfoTip opens Popover with exact copy and returns focus on Esc
    const planInfoBtn = screen.getByRole(UI.productionPlanInfoButton.role, {
      name: UI.productionPlanInfoButton.name,
    });
    await user.click(planInfoBtn);
    const popover = await screen.findByTestId(TID.infoTipPopover);
    expect(popover).toHaveTextContent(
      "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.",
    );
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(planInfoBtn);

    // Consequence tooltips (hover -> visible, text distinct from visible label, Esc closes)
    const checks: Array<{ target: HTMLElement; label: string; expectedTip: string }> = [
      {
        target: screen.getByRole(UI.dragOutputHandle('Series plan').role, {
          name: UI.dragOutputHandle('Series plan').name,
        }),
        label: 'Reorder Series plan',
        expectedTip:
          'Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work.',
      },
      {
        target: within(findOutputRow('Script')).getByTestId(TID.actorChip),
        label: 'You',
        expectedTip: 'You sign off on this output. Click to let an agent sign off instead.',
      },
      {
        target: within(findOutputRow('Clippings')).getByTestId(TID.actorChip),
        label: 'Agent',
        expectedTip: 'An agent signs off on this output. Click to sign off yourself.',
      },
      {
        target: within(screen.getByTestId(TID.stepTimelineItem('script'))).getByText(
          'Pause for me',
        ),
        label: 'Pause for me',
        expectedTip: 'When Script is done, the episode waits until you approve its outputs.',
      },
      {
        target: within(screen.getByTestId(TID.stepTimelineItem('script'))).getByText('Keep going'),
        label: 'Keep going',
        expectedTip: 'Material starts as soon as Script passes its checks.',
      },
      {
        target: within(screen.getByTestId(TID.stepTimelineItem('assembly'))).getByText(
          'Keep going',
        ),
        label: 'Keep going',
        expectedTip: 'The episode finishes without your final review.',
      },
      {
        target: screen.getByText('AI repairs it'),
        label: 'AI repairs it',
        expectedTip:
          'An agent rewrites the failing part and re-runs the checks. You only hear about it if it still fails.',
      },
      {
        target: screen.getByText('I fix it'),
        label: 'I fix it',
        expectedTip: 'The episode stops and waits for you to fix the output by hand.',
      },
    ];

    for (const check of checks) {
      await user.hover(check.target);
      const tooltip = await screen.findByRole(UI.tooltipPopup.role, {}, { timeout: 2000 });
      expect(tooltip).toHaveTextContent(check.expectedTip);
      expect(tooltip.textContent?.trim()).not.toBe(check.label);
      await user.keyboard('{Escape}');
      await user.unhover(check.target);
      await waitFor(() => {
        expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
      });
    }
  });

  it('[REQ-channel-035.S2] [REQ-channel-030.S2] Production plan mutations settle to exact consequence toasts and Remove from plan supports Undo via CAS', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    // 1. Salvage manual -> ai
    await user.click(salvageRadio('I fix it'));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Failed outputs now wait for you'));
    expect(toastRegion().textContent?.trim()).not.toBe('Saved');

    await user.click(salvageRadio('AI repairs it'));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Failed outputs are repaired by an agent'),
    );

    // 2. Step gate Keep going -> Pause for me
    await user.click(stepGateRadio('script', 'Keep going'));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Episodes no longer wait after Script'),
    );

    await user.click(stepGateRadio('script', 'Pause for me'));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Episodes now wait for you after Script'),
    );

    // 3. Actor chip toggle You -> Agent -> You
    await user.click(within(findOutputRow('Script')).getByTestId(TID.actorChip));
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('An agent now signs off on Script'),
    );
    expect(within(findOutputRow('Script')).getByTestId(TID.actorChip)).toHaveAttribute(
      'data-actor',
      'agent',
    );

    await user.click(within(findOutputRow('Script')).getByTestId(TID.actorChip));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('You now sign off on Script'));
    expect(within(findOutputRow('Script')).getByTestId(TID.actorChip)).toHaveAttribute(
      'data-actor',
      'you',
    );

    // 4. Reorder Thumbnail B before Thumbnail A via row menu
    const thumbBMenu = UI.outputActionsMenu('Thumbnail B');
    await user.click(screen.getByRole(thumbBMenu.role, { name: thumbBMenu.name }));
    await user.click(
      await screen.findByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    );
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Thumbnail B is now made third in Assembly'),
    );
    const assemblyNames = within(screen.getByTestId(TID.stepTimelineItem('assembly')))
      .getAllByTestId(TID.outputItemName)
      .map((el) => el.textContent);
    expect(assemblyNames).toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);

    // 5. Remove Shorts via row ⋯ Menu -> "Removed Shorts" + Undo button restoring Shorts via CAS
    const shortsMenu = UI.outputActionsMenu('Shorts');
    await user.click(screen.getByRole(shortsMenu.role, { name: shortsMenu.name }));
    await user.click(
      await screen.findByRole(UI.removeOutputMenuItem.role, {
        name: UI.removeOutputMenuItem.name,
      }),
    );
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Removed Shorts'));
    expect(server.current('ch_1')?.outputPlan.types.some((t) => t.name === 'Shorts')).toBe(false);

    const callsBeforeUndo = server.spies.channelsUpdateOutputPlan.mock.calls.length;
    const undoBtn = within(toastRegion()).getByRole(UI.toastUndoButton.role, {
      name: UI.toastUndoButton.name,
    });
    await user.click(undoBtn);

    await waitFor(() =>
      expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(callsBeforeUndo + 1),
    );
    const undoCall = server.spies.channelsUpdateOutputPlan.mock.calls[callsBeforeUndo]?.[0] as {
      basePlan?: unknown;
      types: Array<{ name: string }>;
    };
    expect(undoCall.basePlan).toBeDefined();
    expect(undoCall.types.some((t) => t.name === 'Shorts')).toBe(true);
    await waitFor(() =>
      expect(
        within(screen.getByTestId(TID.stepTimelineItem('assembly')))
          .getAllByTestId(TID.outputItemName)
          .map((el) => el.textContent),
      ).toContain('Shorts'),
    );
  });

  it('[REQ-channel-036.S1] separates semantic token forms on Production plan with legend and zero row icon bloat', async () => {
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    const planHeading = screen.getByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });
    const planCard = screen
      .getAllByTestId(TID.sectionCard)
      .find((card) => card.contains(planHeading))!;

    // Distinct You and Agent actor chips
    const actors = within(planCard).getAllByTestId(TID.actorChip);
    expect(actors.some((el) => el.getAttribute('data-actor') === 'you')).toBe(true);
    expect(actors.some((el) => el.getAttribute('data-actor') === 'agent')).toBe(true);

    // Distinct category text tokens for output kinds whose label differs from name
    const categories = within(planCard).getAllByTestId(TID.categoryText);
    expect(categories.some((el) => el.textContent === 'Fact sheet')).toBe(true);
    expect(categories.some((el) => el.textContent === 'Document')).toBe(true);

    // Gate bands after all 5 steps + legend naming actor chips and gate band
    expect(within(planCard).getAllByTestId(TID.gateBand).length).toBeGreaterThanOrEqual(5);
    expect(within(planCard).getByText(/who signs off on the output/i)).toBeInTheDocument();

    // No output row has >= 3 icon-only buttons (only drag handle + ⋯ menu = 2)
    for (const row of within(planCard).getAllByTestId(TID.outputItem)) {
      const iconOnlyButtons = within(row)
        .getAllByRole('button')
        .filter((btn) => (btn.textContent ?? '').trim() === '');
      expect(iconOnlyButtons.length).toBeLessThan(3);
    }
  });

  it('[REQ-channel-030.S5] opens Edit brief and checks modal, confirms dirty close in place, and saves brief and checks via CAS with consequence toast', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    const scriptMenu = UI.outputActionsMenu('Script');
    await user.click(screen.getByRole(scriptMenu.role, { name: scriptMenu.name }));
    await user.click(
      await screen.findByRole(UI.editOutputBriefMenuItem.role, {
        name: UI.editOutputBriefMenuItem.name,
      }),
    );

    const dialogId = UI.editOutputModal('Script');
    const modal = await screen.findByRole(dialogId.role, { name: dialogId.name });
    const scoped = within(modal);

    const briefInput = scoped.getByRole(UI.outputBriefInput.role, {
      name: UI.outputBriefInput.name,
    });
    const checksInput = scoped.getByRole(UI.outputChecksInput.role, {
      name: UI.outputChecksInput.name,
    });
    const saveBtn = scoped.getByRole(UI.saveChannelChangesButton.role, {
      name: UI.saveChannelChangesButton.name,
    });

    expect(briefInput).toHaveValue('Brief for Script.');
    expect(checksInput).toHaveValue('Verified against primary source');
    expect(scoped.getByText('No changes')).toBeInTheDocument();
    expect(saveBtn).toBeDisabled();

    // Edit Brief and Checks -> dirty state -> Cancel prompts in place without saving (N4)
    await user.clear(briefInput);
    await user.type(briefInput, 'Tight 10-minute plain-English script.');
    await user.clear(checksInput);
    await user.type(checksInput, 'Cite primary filing{Enter}{Enter}No jargon without definition');
    expect(scoped.getByText('Unsaved changes')).toBeInTheDocument();
    expect(saveBtn).toBeEnabled();

    await user.click(
      scoped.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
    );
    expect(
      scoped.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    ).toBeVisible();
    expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();

    // Keep editing preserves dirty draft
    await user.click(
      scoped.getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name }),
    );
    expect(briefInput).toHaveValue('Tight 10-minute plain-English script.');

    // Save changes persists via basePlan CAS and settles consequence toast
    await user.click(saveBtn);
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent(
        'Script brief saved. Applies to episodes that have not reached Script yet.',
      ),
    );
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
    const saveCall = server.spies.channelsUpdateOutputPlan.mock.calls[0]?.[0] as {
      basePlan?: unknown;
      types: Array<{ name: string; brief: string; checklist: string[] }>;
    };
    expect(saveCall.basePlan).toBeDefined();
    expect(saveCall.types.find((t) => t.name === 'Script')).toMatchObject({
      brief: 'Tight 10-minute plain-English script.',
      checklist: ['Cite primary filing', 'No jargon without definition'],
    });
    await waitFor(() => expect(scoped.getByText('No changes')).toBeInTheDocument());
    expect(saveBtn).toBeDisabled();

    // Discarding a subsequent dirty edit closes modal without saving (N4)
    await user.type(
      scoped.getByRole(UI.outputBriefInput.role, { name: UI.outputBriefInput.name }),
      ' Unsaved suffix.',
    );
    await user.click(
      scoped.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
    );
    await user.click(
      scoped.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    );
    await waitFor(() =>
      expect(screen.queryByRole(dialogId.role, { name: dialogId.name })).not.toBeInTheDocument(),
    );
    expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1);
  });
});
