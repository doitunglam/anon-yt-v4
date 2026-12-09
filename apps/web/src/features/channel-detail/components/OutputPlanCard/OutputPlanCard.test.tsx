import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import type { ChannelDetail, OutputType, StepId } from '@aio/contract';
import { createOrpcUtils } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { ChannelDetailPage } from '../../page/ChannelDetailPage';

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

function stepPauseToggle(step: string, label: string): HTMLElement {
  const id = UI.stepPauseToggle(label);
  return within(screen.getByTestId(TID.stepTimelineItem(step))).getByRole(id.role, {
    name: id.name,
  });
}

function salvageRadio(option: 'AI repairs it' | 'I fix it'): HTMLElement {
  const id = UI.salvageOptionRadio(option);
  return screen.getByRole(id.role, { name: id.name });
}

const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const latestToast = () => within(toastRegion()).getAllByTestId(TID.toastItem).at(-1)!;

type User = ReturnType<typeof userEvent.setup>;

/** Expands one collapsed step using its scoped disclosure button. */
async function expandStep(user: User, step: StepId, _hiddenCount: number): Promise<void> {
  const scoped = within(screen.getByTestId(TID.stepTimelineItem(step)));
  await user.click(scoped.getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name }));
  expect(
    await scoped.findByRole(UI.showLessButton.role, { name: UI.showLessButton.name }),
  ).toBeInTheDocument();
}

/** True when neither the element nor an ancestor is hidden (`display: none`, `hidden`, closed `Collapse`). */
function isShown(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const inline = (node as HTMLElement).style;
    if (inline?.height === '0px' && inline.overflow === 'hidden') return false;
  }
  return true;
}

/** Output names the owner can see in one step, in order. */
function shownStepNames(step: StepId): string[] {
  return within(screen.getByTestId(TID.stepTimelineItem(step)))
    .queryAllByTestId(TID.outputItemName)
    .filter(isShown)
    .map((el) => el.textContent ?? '');
}

/** True when the row named `name` is visible (its step is expanded, not behind a closed Collapse). */
function outputRowIsShown(name: string): boolean {
  return isShown(findOutputRow(name));
}

function stepToggle(step: StepId): HTMLElement | null {
  return within(screen.getByTestId(TID.stepTimelineItem(step))).queryByRole('button', {
    name: /^Show (more|less)$/,
  });
}

describe('OutputPlanCard (Production plan)', () => {
  it('[REQ-channel-030.S1] gives every step one review switch in place of the gate controls', async () => {
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });
    for (const [step, label] of [
      ['topic', 'Topic'],
      ['investigation', 'Investigation'],
      ['script', 'Script'],
      ['material', 'Material'],
      ['assembly', 'Assembly'],
    ] as const) {
      // The band copy is asserted on the step's own DOM node: a `within(...)` scope is a
      // bound-query object, and jest-dom's text matcher requires a Node.
      const stepItem = screen.getByTestId(TID.stepTimelineItem(step));
      const item = within(stepItem);
      const id = UI.stepPauseToggle(label);
      expect(item.getAllByRole(id.role)).toHaveLength(1);
      expect(item.getByRole(id.role, { name: id.name })).toBeChecked();
      // D13: one review control only — no `Pause for me` / `Keep going` radio and no gate band or
      // its copy. The band is asserted by its own id so a re-added band cannot hide as plain text.
      expect(item.queryByRole('radio')).not.toBeInTheDocument();
      expect(item.queryByTestId(TID.gateBand)).toBeNull();
      expect(stepItem).not.toHaveTextContent('Pauses for your review');
      expect(stepItem).not.toHaveTextContent(/Continues to .* automatically/);
      expect(stepItem).not.toHaveTextContent(/published without a final review/);
    }
  });
  it('[REQ-channel-030.S9] renders each step review switch in a bottom gate row after outputs and disclosure with paused icon and state restoration', async () => {
    const user = userEvent.setup();
    const channel = makeFinanceChannel();
    // Leave `topic` empty and `investigation` set to auto so empty-step, off, on, and collapsed steps are all covered.
    channel.outputPlan.types = channel.outputPlan.types
      .filter((t) => t.step !== 'topic')
      .map((t) => (t.step === 'investigation' ? { ...t, approver: 'agent' as const } : t));
    channel.reviewMap.steps = channel.reviewMap.steps.map((s) =>
      s.step === 'investigation' ? { ...s, mode: 'auto' as const } : s,
    );
    const server = createFakeChannelServer([channel]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    for (const [step, label] of [
      ['topic', 'Topic'],
      ['investigation', 'Investigation'],
      ['script', 'Script'],
      ['material', 'Material'],
      ['assembly', 'Assembly'],
    ] as const) {
      const stepItem = screen.getByTestId(TID.stepTimelineItem(step));
      const item = within(stepItem);
      const heading = item.getByRole('heading', { level: 3, name: label });
      // Step header holds only bullet + title — never the review switch (D17).
      const headerBox = heading.parentElement;
      expect(headerBox).not.toBeNull();
      expect(within(headerBox!).queryByRole('switch')).not.toBeInTheDocument();

      // Gate row sits at the bottom of the step with two rule segments and the switch.
      const gateRow = item.getByTestId(TID.stepGateRow);
      expect(within(gateRow).getAllByTestId(TID.stepGateRule)).toHaveLength(2);
      const toggle = within(gateRow).getByRole(UI.stepPauseToggle(label).role, {
        name: UI.stepPauseToggle(label).name,
      });
      expect(toggle).toBeInTheDocument();

      // DOM placement: after the last output row (or after Show more / empty-step box).
      const outputs = item.queryAllByTestId(TID.outputItem);
      if (outputs.length > 0) {
        const lastOutput = outputs.at(-1)!;
        expect(
          Boolean(lastOutput.compareDocumentPosition(gateRow) & Node.DOCUMENT_POSITION_FOLLOWING),
        ).toBe(true);
      } else {
        const emptyText = item.getByText('No outputs in this step');
        expect(
          Boolean(emptyText.compareDocumentPosition(gateRow) & Node.DOCUMENT_POSITION_FOLLOWING),
        ).toBe(true);
      }
      const showMore = item.queryByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name });
      if (showMore) {
        expect(
          Boolean(showMore.compareDocumentPosition(gateRow) & Node.DOCUMENT_POSITION_FOLLOWING),
        ).toBe(true);
      }
    }

    // On (`owner`) vs off (`auto`) gate state and HandPalmIcon visibility.
    const scriptGate = within(screen.getByTestId(TID.stepTimelineItem('script'))).getByTestId(
      TID.stepGateRow,
    );
    const investigationGate = within(
      screen.getByTestId(TID.stepTimelineItem('investigation')),
    ).getByTestId(TID.stepGateRow);
    expect(scriptGate).toHaveAttribute('data-gate', 'pause');
    expect(within(scriptGate).getByTestId(TID.stepGateIcon)).toBeInTheDocument();
    expect(investigationGate).toHaveAttribute('data-gate', 'flow');
    expect(within(investigationGate).queryByTestId(TID.stepGateIcon)).not.toBeInTheDocument();

    // Pending disables the switch and a rejected write restores the gate state.
    const hold = server.hold('setStepReview');
    await user.click(stepPauseToggle('script', 'Script'));
    await hold.arrived;
    expect(stepPauseToggle('script', 'Script')).toBeDisabled();
    hold.reject('Gate store unavailable');
    await waitFor(() => expect(stepPauseToggle('script', 'Script')).toBeEnabled());
    expect(scriptGate).toHaveAttribute('data-gate', 'pause');
    expect(within(scriptGate).getByTestId(TID.stepGateIcon)).toBeInTheDocument();
  });

  it('[REQ-channel-030.S7] explains the consequence of a middle step and of the last step in the switch tooltip', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    // Checked, middle step: the episode waits after Script.
    await user.hover(stepPauseToggle('script', 'Script'));
    expect(
      await screen.findByRole(UI.tooltipPopup.role, {
        name: 'When Script is done, the episode waits until you approve its outputs.',
      }),
    ).toBeInTheDocument();
    await user.unhover(stepPauseToggle('script', 'Script'));

    // Unchecked, middle step: the next step starts as soon as Script passes its checks.
    await user.click(stepPauseToggle('script', 'Script'));
    await waitFor(() => expect(stepPauseToggle('script', 'Script')).not.toBeChecked());
    await user.hover(stepPauseToggle('script', 'Script'));
    expect(
      await screen.findByRole(UI.tooltipPopup.role, {
        name: 'Material starts as soon as Script passes its checks.',
      }),
    ).toBeInTheDocument();
    await user.unhover(stepPauseToggle('script', 'Script'));

    // Unchecked, last step: nothing follows, so the episode finishes without a final review.
    await user.click(stepPauseToggle('assembly', 'Assembly'));
    await waitFor(() => expect(stepPauseToggle('assembly', 'Assembly')).not.toBeChecked());
    await user.hover(stepPauseToggle('assembly', 'Assembly'));
    expect(
      await screen.findByRole(UI.tooltipPopup.role, {
        name: 'The episode finishes without your final review.',
      }),
    ).toBeInTheDocument();
    await user.unhover(stepPauseToggle('assembly', 'Assembly'));
  });

  it('[REQ-channel-030.S8] disables the review switch while the write is pending and restores the server mode on failure', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    const hold = server.hold('setStepReview');
    await user.click(stepPauseToggle('script', 'Script'));
    await hold.arrived;
    expect(stepPauseToggle('script', 'Script')).toBeDisabled();
    expect(server.spies.channelsSetStepReview).toHaveBeenCalledTimes(1);

    hold.reject('Review store down');
    await waitFor(() =>
      expect(within(latestToast()).getByText(/Review update failed/)).toBeInTheDocument(),
    );
    await waitFor(() => expect(stepPauseToggle('script', 'Script')).toBeEnabled());
    expect(stepPauseToggle('script', 'Script')).toBeChecked();
    expect(server.current('ch_1')?.reviewMap.steps.find((s) => s.step === 'script')?.mode).toBe(
      'owner',
    );
  });

  it('[REQ-channel-014.S4] a failed step toggle keeps the old mode and the plate in one piece', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    server.failNext('setStepReview', 'Review store down');
    await user.click(stepPauseToggle('script', 'Script'));
    await waitFor(() =>
      expect(within(latestToast()).getByText(/Review update failed/)).toBeInTheDocument(),
    );
    expect(stepPauseToggle('script', 'Script')).toBeChecked();
    expect(server.current('ch_1')?.reviewMap.steps.find((s) => s.step === 'script')?.mode).toBe(
      'owner',
    );
    // The old gate controls and their copy are gone from the step entirely (D13, N6).
    const scriptStep = screen.getByTestId(TID.stepTimelineItem('script'));
    const item = within(scriptStep);
    expect(item.queryByRole('radio')).not.toBeInTheDocument();
    expect(item.queryByTestId(TID.gateBand)).toBeNull();
    expect(scriptStep).not.toHaveTextContent('Pauses for your review');
    expect(scriptStep).not.toHaveTextContent(/Continues to/);
    expect(scriptStep).not.toHaveTextContent(/published without a final review/);
  });

  it('[REQ-channel-030.S8] [REQ-channel-022.S3] a conflicted step toggle rolls back to the server mode', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });
    await expect(stepPauseToggle('script', 'Script')).toBeChecked();

    // Another tab already moved `script` to auto; this page's answer is refused as a CONFLICT.
    server.changeElsewhere('ch_1', (channel) => {
      channel.outputPlan.types = channel.outputPlan.types.map((type) =>
        type.step === 'script' ? { ...type, approver: 'agent' as const } : type,
      );
    });
    server.failNext('setStepReview', 'Output plan changed elsewhere', 'CONFLICT');
    await user.click(stepPauseToggle('script', 'Script'));
    await waitFor(() =>
      expect(within(latestToast()).getByText(/Output plan changed elsewhere/)).toBeInTheDocument(),
    );
    // The page re-reads the server: the switch shows the stored `auto` mode, not the failed try.
    await waitFor(() => expect(stepPauseToggle('script', 'Script')).not.toBeChecked());
    expect(server.current('ch_1')?.reviewMap.steps.find((s) => s.step === 'script')?.mode).toBe(
      'auto',
    );
  });

  it('[REQ-channel-036.S1] actor markers use accessible user and robot icons without visible names', async () => {
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });
    const owner = within(findOutputRow('Series plan')).getByTestId(TID.actorChip);
    const agent = within(findOutputRow('Clippings')).getByTestId(TID.actorChip);
    expect(owner).not.toHaveTextContent(/You|Agent/);
    expect(agent).not.toHaveTextContent(/You|Agent/);
    expect(owner).toHaveAccessibleName('You');
    expect(agent).toHaveAccessibleName('Agent');
    expect(within(owner).getByTestId(TID.actorUserIcon)).toBeVisible();
    expect(within(agent).getByTestId(TID.actorRobotIcon)).toBeVisible();
  });
  it.each([0, 1, 3, 4, 10])(
    '[REQ-channel-030.S5] shows %i saved checks as individual editable rows',
    async (count) => {
      const user = userEvent.setup();
      const checks = Array.from({ length: count }, (_, index) => `Check text ${index + 1}`);
      const channel = makeFinanceChannel();
      channel.outputPlan.types = channel.outputPlan.types.map((item) =>
        item.name === 'Script' ? { ...item, checklist: checks } : item,
      );
      const server = createFakeChannelServer([channel]);
      renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
      const pencil = UI.editOutputBriefButton('Script');
      await user.click(await screen.findByRole(pencil.role, { name: pencil.name }));
      const identity = UI.editOutputModal('Script');
      const modal = within(await screen.findByRole(identity.role, { name: identity.name }));
      expect(
        modal.queryByRole(UI.outputChecksInput.role, { name: UI.outputChecksInput.name }),
      ).not.toBeInTheDocument();
      expect(modal.queryAllByTestId(TID.checkRow)).toHaveLength(count);
      for (const [index, text] of checks.entries()) {
        const check = UI.checkInput(index + 1);
        expect(modal.getByRole(check.role, { name: check.name })).toHaveValue(text);
        const row = modal.getAllByTestId(TID.checkRow)[index]!;
        const grip = UI.checkDragHandle(index + 1);
        expect(within(row).getByRole(grip.role, { name: grip.name })).toBeVisible();
        const remove = UI.removeCheckButton(index + 1);
        expect(within(row).getByRole(remove.role, { name: remove.name })).toBeVisible();
        expect(within(row).queryByRole('menuitem')).not.toBeInTheDocument();
        expect(
          within(row).queryByRole('button', { name: /actions for|move up|move down/i }),
        ).not.toBeInTheDocument();
      }
      expect(
        modal.getByRole(UI.addCheckButton.role, { name: UI.addCheckButton.name }),
      ).toBeVisible();
    },
  );
  it('[REQ-channel-030.S5] ArrowDown and ArrowUp on a check row grip reorder the rows and keep focus on the moved row grip', async () => {
    const user = userEvent.setup();
    const checks = ['Cite primary filing', 'No jargon without definition', 'Name every source'];
    const channel = makeFinanceChannel();
    channel.outputPlan.types = channel.outputPlan.types.map((item) =>
      item.name === 'Script' ? { ...item, checklist: checks } : item,
    );
    const server = createFakeChannelServer([channel]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    const pencil = UI.editOutputBriefButton('Script');
    await user.click(await screen.findByRole(pencil.role, { name: pencil.name }));
    const identity = UI.editOutputModal('Script');
    const modal = within(await screen.findByRole(identity.role, { name: identity.name }));

    const checkValues = () =>
      [1, 2, 3].map(
        (position) =>
          (
            modal.getByRole(UI.checkInput(position).role, {
              name: UI.checkInput(position).name,
            }) as HTMLTextAreaElement
          ).value,
      );

    expect(checkValues()).toEqual(checks);

    // Boundary: the first row cannot move up, so the order (and focus) is untouched.
    const firstGrip = UI.checkDragHandle(1);
    const firstGripButton = modal.getByRole(firstGrip.role, { name: firstGrip.name });
    firstGripButton.focus();
    await user.keyboard('{ArrowUp}');
    expect(checkValues()).toEqual(checks);
    expect(firstGripButton).toHaveFocus();

    // Down: the first check moves one place and its grip keeps focus at its new position.
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(checkValues()).toEqual([checks[1]!, checks[0]!, checks[2]!]));
    const movedDownGrip = UI.checkDragHandle(2);
    await waitFor(() =>
      expect(modal.getByRole(movedDownGrip.role, { name: movedDownGrip.name })).toHaveFocus(),
    );

    // A reorder is a draft edit: it marks the modal dirty and writes nothing on its own.
    expect(modal.getByText('Unsaved changes')).toBeInTheDocument();
    expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();

    // Up: it returns to the first place, still holding focus on its own grip.
    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(checkValues()).toEqual(checks));
    await waitFor(() => expect(firstGripButton).toHaveFocus());

    expect(modal.getAllByTestId(TID.checkRow)).toHaveLength(3);
    expect(
      modal.getByRole(UI.removeCheckButton(1).role, { name: UI.removeCheckButton(1).name }),
    ).toBeVisible();
  });
  it('[REQ-channel-030.S1] renders #production-plan anchor, Timeline steps with one review switch each, salvage sentence, info drawer, and two inline row actions', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('button', { name: 'Edit channel' });

    const planHeading = screen.getByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });
    const planCard = screen
      .getAllByTestId(TID.sectionCard)
      .find((card) => card.contains(planHeading));
    expect(planCard).toBeDefined();
    expect(planCard).toHaveAttribute('id', 'production-plan');

    const scoped = within(planCard!);
    expect(scoped.queryByText('14 outputs · 5 review pauses')).not.toBeInTheDocument();
    expect(scoped.queryByText(/owner gate/i)).not.toBeInTheDocument();
    expect(scoped.queryByText('Full vibe')).not.toBeInTheDocument();

    // Salvage sentence control
    expect(scoped.queryByText(/If an output fails its checks/)).not.toBeInTheDocument();
    expect(salvageRadio('AI repairs it')).toBeChecked();
    expect(salvageRadio('I fix it')).not.toBeChecked();

    // Legend naming actor chips and pause gate band
    expect(scoped.queryByText(/who signs off on the output/i)).not.toBeInTheDocument();
    expect(scoped.queryByText(/pipeline waits for your review/i)).not.toBeInTheDocument();
    await user.click(
      scoped.getByRole(UI.productionPlanInfoButton.role, {
        name: UI.productionPlanInfoButton.name,
      }),
    );
    const infoDrawer = await screen.findByRole(UI.productionPlanExplanationDrawer.role, {
      name: UI.productionPlanExplanationDrawer.name,
    });
    expect(within(infoDrawer).getByText(/who signs off/i)).toBeInTheDocument();
    await user.keyboard('{Escape}');

    // Five steps in Timeline without numbered prefixes, each with exactly one review switch
    const expectedSteps = [
      { id: 'topic', label: 'Topic' },
      { id: 'investigation', label: 'Investigation' },
      { id: 'script', label: 'Script' },
      { id: 'material', label: 'Material' },
      { id: 'assembly', label: 'Assembly' },
    ];
    for (const step of expectedSteps) {
      const item = scoped.getByTestId(TID.stepTimelineItem(step.id));
      const toggle = UI.stepPauseToggle(step.label);
      expect(within(item).getAllByRole(toggle.role)).toHaveLength(1);
      expect(within(item).getByRole(toggle.role, { name: toggle.name })).toBeChecked();
      expect(item).not.toHaveTextContent('Pauses for your review');
      expect(within(item).queryByRole('radio', { name: 'Pause for me' })).not.toBeInTheDocument();
      expect(within(item).queryByRole('radio', { name: 'Keep going' })).not.toBeInTheDocument();
    }
    expect(scoped.queryByText(/^\s*1\.\s+Topic/)).not.toBeInTheDocument();
    expect(scoped.queryByText(/^\s*2\.\s+Investigation/)).not.toBeInTheDocument();

    // Output row grammar: kind text hidden when equal to name (`Script`), shown when distinct (`Research` -> `Fact sheet`)
    const researchRow = findOutputRow('Research');
    expect(within(researchRow).getByTestId(TID.categoryText)).toHaveTextContent('Fact sheet');
    expect(within(researchRow).getByTestId(TID.actorChip)).toHaveAttribute('data-actor', 'you');
    expect(within(researchRow).getByTestId(TID.actorChip)).not.toHaveTextContent('You');

    const scriptRow = findOutputRow('Script');
    expect(within(scriptRow).queryByTestId(TID.categoryText)).not.toBeInTheDocument();

    const clippingsRow = findOutputRow('Clippings');
    expect(within(clippingsRow).getByTestId(TID.actorChip)).toHaveAttribute('data-actor', 'agent');
    expect(within(clippingsRow).getByTestId(TID.actorChip)).not.toHaveTextContent('Agent');

    // D12: two inline row actions (pencil Edit brief and checks, trash Remove from plan) and no
    // row Menu with two items. D11: reorder is drag only, so no Move up / Move down anywhere.
    const pencil = UI.editOutputBriefButton('Research');
    const trash = UI.removeOutputButton('Research');
    expect(within(researchRow).getByRole(pencil.role, { name: pencil.name })).toBeVisible();
    expect(within(researchRow).getByRole(trash.role, { name: trash.name })).toBeVisible();
    expect(within(researchRow).queryByRole('button', { name: /^Actions for / })).toBeNull();
    expect(scoped.queryByRole('menuitem', { name: /^Move (up|down)$/ })).toBeNull();
    expect(scoped.queryByRole('menuitem', { name: 'Remove from plan' })).toBeNull();
    expect(scoped.queryByRole('menuitem', { name: 'Edit brief and checks' })).toBeNull();
  });

  it('[REQ-channel-030.N1] no output row exposes a Move up or Move down control (D11: drag and keyboard only)', async () => {
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    const planCard = screen.getAllByTestId(TID.sectionCard).find((card) =>
      card.contains(
        screen.getByRole(UI.outputPlanSectionHeading.role, {
          name: UI.outputPlanSectionHeading.name,
        }),
      ),
    );
    expect(planCard).toBeDefined();
    const moves = within(planCard!).queryAllByRole('button', { name: /^Move .* (up|down)$/ });
    expect(
      moves.map((button) => button.getAttribute('aria-label')),
      'no output row may expose Move up or Move down',
    ).toEqual([]);
  });

  it('[REQ-channel-030.S1] renders unchecked review switches and none of the old gate copy when every step is auto', async () => {
    const server = createFakeChannelServer([
      makeFinanceChannel({ outputPlan: { salvage: 'ai', types: makeFinanceOutputs('agent') } }),
    ]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('button', { name: 'Edit channel' });

    expect(screen.queryByText('14 outputs · No review pauses')).not.toBeInTheDocument();
    expect(screen.queryByText('Full vibe')).not.toBeInTheDocument();

    for (const [step, label] of [
      ['topic', 'Topic'],
      ['investigation', 'Investigation'],
      ['script', 'Script'],
      ['material', 'Material'],
      ['assembly', 'Assembly'],
    ] as const) {
      const stepItem = screen.getByTestId(TID.stepTimelineItem(step));
      const item = within(stepItem);
      const toggle = UI.stepPauseToggle(label);
      expect(item.getByRole(toggle.role, { name: toggle.name })).not.toBeChecked();
      expect(stepItem).not.toHaveTextContent('Continues to');
      expect(stepItem).not.toHaveTextContent('Episode is published without a final review');
    }
  });

  it('[REQ-channel-035.S1] opens one plan explanation drawer only on activation', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });
    const planInfoBtn = screen.getByRole(UI.productionPlanInfoButton.role, {
      name: UI.productionPlanInfoButton.name,
    });
    await user.click(planInfoBtn);
    const drawer = await screen.findByRole(UI.productionPlanExplanationDrawer.role, {
      name: UI.productionPlanExplanationDrawer.name,
    });
    expect(within(drawer).getByText(/who signs off/i)).toBeInTheDocument();
    expect(within(drawer).getByText(/output fails its checks/i)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(drawer).not.toBeInTheDocument());
    expect(document.activeElement).toBe(planInfoBtn);
    await user.click(within(findOutputRow('Script')).getByTestId(TID.actorChip));
    expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.productionPlanExplanationDrawer.role, {
        name: UI.productionPlanExplanationDrawer.name,
      }),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-035.S2] [REQ-channel-030.S2] Production plan mutations settle to exact consequence toasts and Remove from plan supports Undo via CAS', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('button', { name: 'Edit channel' });

    // 1. Salvage manual -> ai
    await user.click(salvageRadio('I fix it'));
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output plan saved', { exact: true }),
      ).toBeInTheDocument(),
    );
    expect(toastRegion().textContent?.trim()).not.toBe('Saved');

    await user.click(salvageRadio('AI repairs it'));
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output plan saved', { exact: true }),
      ).toBeInTheDocument(),
    );

    // 2. Step review switch unchecked -> checked
    await user.click(stepPauseToggle('script', 'Script'));
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output plan saved', { exact: true }),
      ).toBeInTheDocument(),
    );

    await user.click(stepPauseToggle('script', 'Script'));
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output plan saved', { exact: true }),
      ).toBeInTheDocument(),
    );

    // 3. Actor chip toggle You -> Agent -> You
    await user.click(within(findOutputRow('Script')).getByTestId(TID.actorChip));
    await waitFor(() =>
      expect(within(latestToast()).getByText('Output saved', { exact: true })).toBeInTheDocument(),
    );
    expect(within(findOutputRow('Script')).getByTestId(TID.actorChip)).toHaveAttribute(
      'data-actor',
      'agent',
    );

    await user.click(within(findOutputRow('Script')).getByTestId(TID.actorChip));
    await waitFor(() =>
      expect(within(latestToast()).getByText('Output saved', { exact: true })).toBeInTheDocument(),
    );
    expect(within(findOutputRow('Script')).getByTestId(TID.actorChip)).toHaveAttribute(
      'data-actor',
      'you',
    );

    // 4. Reorder Thumbnail B before Thumbnail A by keyboard DnD on its grip
    // (expand Assembly first: REQ-channel-030 M7). Reorder is drag only (D11).
    await expandStep(user, 'assembly', 2);
    const thumbBHandle = UI.dragOutputHandle('Thumbnail B');
    screen.getByRole(thumbBHandle.role, { name: thumbBHandle.name }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output plan saved', { exact: true }),
      ).toBeInTheDocument(),
    );
    const assemblyNames = within(screen.getByTestId(TID.stepTimelineItem('assembly')))
      .getAllByTestId(TID.outputItemName)
      .map((el) => el.textContent);
    expect(assemblyNames).toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);

    // 5. Remove Shorts with the inline trash icon -> "Output deleted" + Undo via CAS (D12)
    const shortsTrash = UI.removeOutputButton('Shorts');
    await user.click(screen.getByRole(shortsTrash.role, { name: shortsTrash.name }));
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output deleted', { exact: true }),
      ).toBeInTheDocument(),
    );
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
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output created', { exact: true }),
      ).toBeInTheDocument(),
    );
    expect(toastRegion()).not.toHaveTextContent('Added Shorts to Assembly');
  });

  it('[REQ-channel-036.S1] separates semantic token forms on Production plan with the legend in the drawer and two inline row actions', async () => {
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('button', { name: 'Edit channel' });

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

    // One review switch in every step; the legend is outside page flow.
    for (const label of ['Topic', 'Investigation', 'Script', 'Material', 'Assembly']) {
      const toggle = UI.stepPauseToggle(label);
      expect(within(planCard).getAllByRole(toggle.role, { name: toggle.name })).toHaveLength(1);
    }
    expect(within(planCard).queryByText(/who signs off on the output/i)).not.toBeInTheDocument();

    // D12: each row carries exactly two inline action icons (pencil edit, trash remove) beside the
    // drag grip, which sits apart and is not a row action (`RULE-row-actions`). No row Menu.
    for (const row of within(planCard).getAllByTestId(TID.outputItem)) {
      const name = within(row).getByTestId(TID.outputItemName).textContent ?? '';
      const grip = UI.dragOutputHandle(name);
      const pencil = UI.editOutputBriefButton(name);
      const trash = UI.removeOutputButton(name);
      expect(within(row).getByRole(grip.role, { name: grip.name })).toBeVisible();
      expect(within(row).getByRole(pencil.role, { name: pencil.name })).toBeVisible();
      expect(within(row).getByRole(trash.role, { name: trash.name })).toBeVisible();
      expect(within(row).queryByRole('button', { name: /^Actions for / })).toBeNull();

      const actionIcons = within(row)
        .getAllByRole('button')
        .filter((btn) => {
          if ((btn.textContent ?? '').trim() !== '') return false;
          if (btn.getAttribute('data-testid') === TID.actorChip) return false;
          return btn.getAttribute('aria-label') !== grip.name;
        });
      expect(actionIcons).toHaveLength(2);
      expect(actionIcons.length).toBeLessThan(3);
    }
  });

  it('[REQ-channel-030.S5] opens Edit brief and checks modal, confirms dirty close in place, and saves brief and checks via CAS with consequence toast', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    await screen.findByRole('button', { name: 'Edit channel' });

    const scriptPencil = UI.editOutputBriefButton('Script');
    await user.click(screen.getByRole(scriptPencil.role, { name: scriptPencil.name }));

    const dialogId = UI.editOutputModal('Script');
    const modal = await screen.findByRole(dialogId.role, { name: dialogId.name });
    const scoped = within(modal);

    const briefInput = scoped.getByRole(UI.outputBriefInput.role, {
      name: UI.outputBriefInput.name,
    });
    const firstCheck = UI.checkInput(1);
    const checksInput = scoped.getByRole(firstCheck.role, { name: firstCheck.name });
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
    await user.type(checksInput, 'Cite primary filing');
    await user.click(scoped.getByRole(UI.addCheckButton.role, { name: UI.addCheckButton.name }));
    const secondCheck = UI.checkInput(2);
    await user.type(
      scoped.getByRole(secondCheck.role, { name: secondCheck.name }),
      'No jargon without definition',
    );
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
      expect(within(latestToast()).getByText('Output saved', { exact: true })).toBeInTheDocument(),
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

describe('OutputPlanCard per-step output collapse (REQ-channel-030.S6)', () => {
  /** Finance plus a third `material` output, so one step sits exactly on the 3-row boundary. */
  function makeBoundaryChannel(): ChannelDetail {
    const types = makeFinanceOutputs();
    types.push({
      id: 'out_broll',
      name: 'B-roll',
      kind: 'cut-renders',
      step: 'material',
      brief: 'Brief for B-roll.',
      checklist: ['Verified against primary source'],
      partChecklist: [],
      approver: 'agent',
      settings: {},
    });
    return makeFinanceChannel({ outputPlan: { salvage: 'ai', types } });
  }

  it('[REQ-channel-030.S6] shows 3 rows + "Show more" only for steps with more than 3 outputs (0/1/2/3 vs 4 vs 5)', async () => {
    const server = createFakeChannelServer([makeBoundaryChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    // 5 outputs: 3 rows + "Show 2 more in Assembly"; step header still counts all five
    expect(shownStepNames('assembly')).toEqual(['Video', 'Package', 'Thumbnail A']);
    const moreAssembly = UI.showMoreButton;
    expect(
      within(screen.getByTestId(TID.stepTimelineItem('assembly'))).getByRole(moreAssembly.role, {
        name: moreAssembly.name,
      }),
    ).toBeVisible();
    expect(
      within(screen.getByTestId(TID.stepTimelineItem('assembly'))).queryByText('5 outputs'),
    ).not.toBeInTheDocument();

    // 4 outputs: 3 rows + "Show 1 more in Script"
    expect(shownStepNames('script')).toEqual(['Script', 'Disclaimer', 'Voice-over']);
    const moreScript = UI.showMoreButton;
    expect(
      within(screen.getByTestId(TID.stepTimelineItem('script'))).getByRole(moreScript.role, {
        name: moreScript.name,
      }),
    ).toBeVisible();

    // 3 outputs (boundary) and fewer: every row shows, no toggle at all
    expect(shownStepNames('material')).toEqual(['Moves', 'Cut renders', 'B-roll']);
    expect(shownStepNames('investigation')).toEqual(['Research', 'Clippings']);
    expect(shownStepNames('topic')).toEqual(['Series plan']);
    for (const step of ['topic', 'investigation', 'material'] as const) {
      expect(stepToggle(step)).toBeNull();
    }

    // Nothing starts expanded
    for (const step of ['script', 'assembly'] as const) {
      const less = UI.showLessButton;
      expect(
        within(screen.getByTestId(TID.stepTimelineItem(step))).queryByRole(less.role, {
          name: less.name,
        }),
      ).toBeNull();
    }
  });

  it('[REQ-channel-030.S6] expands and collapses one step independently, and the expanded step survives a refetch', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, {
      client: server.client,
      queryClient,
    });
    await screen.findByRole('button', { name: 'Edit channel' });

    await expandStep(user, 'assembly', 2);
    expect(shownStepNames('assembly')).toEqual([
      'Video',
      'Package',
      'Thumbnail A',
      'Thumbnail B',
      'Shorts',
    ]);
    const moreAssembly = UI.showMoreButton;
    expect(
      within(screen.getByTestId(TID.stepTimelineItem('assembly'))).queryByRole(moreAssembly.role, {
        name: moreAssembly.name,
      }),
    ).toBeNull();

    // Script keeps its own collapsed state
    expect(shownStepNames('script')).toEqual(['Script', 'Disclaimer', 'Voice-over']);
    const moreScript = UI.showMoreButton;
    expect(
      within(screen.getByTestId(TID.stepTimelineItem('script'))).getByRole(moreScript.role, {
        name: moreScript.name,
      }),
    ).toBeVisible();

    // A write settles, then a live update changes the plan elsewhere and the channel is read
    // again: Assembly stays expanded (N5)
    await user.click(stepPauseToggle('script', 'Script'));
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output plan saved', { exact: true }),
      ).toBeInTheDocument(),
    );
    server.changeElsewhere('ch_1', (ch) => {
      ch.outputPlan = { ...ch.outputPlan, salvage: 'manual' };
    });
    const readsBefore = server.spies.channelsGet.mock.calls.length;
    await act(() =>
      queryClient.refetchQueries({
        queryKey: createOrpcUtils(server.client).channels.get.key({ input: { channelId: 'ch_1' } }),
      }),
    );
    expect(server.spies.channelsGet.mock.calls.length).toBeGreaterThan(readsBefore);
    await waitFor(() => expect(salvageRadio('I fix it')).toBeChecked());
    const lessAssembly = UI.showLessButton;
    expect(
      within(screen.getByTestId(TID.stepTimelineItem('assembly'))).getByRole(lessAssembly.role, {
        name: lessAssembly.name,
      }),
    ).toBeVisible();
    expect(shownStepNames('assembly')).toEqual([
      'Video',
      'Package',
      'Thumbnail A',
      'Thumbnail B',
      'Shorts',
    ]);

    // "Show less in Assembly" collapses back to 3 rows
    await user.click(
      within(screen.getByTestId(TID.stepTimelineItem('assembly'))).getByRole(lessAssembly.role, {
        name: lessAssembly.name,
      }),
    );
    await waitFor(() =>
      expect(shownStepNames('assembly')).toEqual(['Video', 'Package', 'Thumbnail A']),
    );
    expect(
      within(screen.getByTestId(TID.stepTimelineItem('assembly'))).getByRole(moreAssembly.role, {
        name: moreAssembly.name,
      }),
    ).toBeVisible();
    expect(
      within(screen.getByTestId(TID.stepTimelineItem('assembly'))).queryByRole(lessAssembly.role, {
        name: lessAssembly.name,
      }),
    ).toBeNull();
  });

  it('[REQ-channel-030.S6] keyboard reorder into a hidden index expands the collapsed step so the moved row is visible', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    // Three visible rows; the two hidden rows (Thumbnail B, Shorts) sit behind `Show more` (M7).
    expect(shownStepNames('assembly')).toEqual(['Video', 'Package', 'Thumbnail A']);
    expect(stepToggle('assembly')).not.toBeNull();

    // Keyboard-only: lift Video, walk it past the visible rows into the hidden index, drop.
    // Reorder is drag/keyboard only (D11), so a hidden-index move can only come from the grip.
    const videoHandle = UI.dragOutputHandle('Video');
    screen.getByRole(videoHandle.role, { name: videoHandle.name }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');

    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));
    expect(
      server
        .current('ch_1')
        ?.outputPlan.types.filter((t) => t.step === 'assembly')
        .map((t) => t.name),
    ).toEqual(['Package', 'Thumbnail A', 'Thumbnail B', 'Video', 'Shorts']);

    // Assembly opened itself because the moved row landed on a hidden index (N5).
    expect(
      await within(screen.getByTestId(TID.stepTimelineItem('assembly'))).findByRole(
        UI.showLessButton.role,
        { name: UI.showLessButton.name },
      ),
    ).toBeVisible();
    expect(shownStepNames('assembly')).toEqual([
      'Package',
      'Thumbnail A',
      'Thumbnail B',
      'Video',
      'Shorts',
    ]);
    expect(outputRowIsShown('Video')).toBe(true);
  });

  it('[REQ-channel-030.S6] keyboard drag into a hidden index expands the collapsed step', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    const handleId = UI.dragOutputHandle('Thumbnail A');
    screen.getByRole(handleId.role, { name: handleId.name }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');

    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));
    expect(
      server
        .current('ch_1')
        ?.outputPlan.types.filter((t) => t.step === 'assembly')
        .map((t) => t.name),
    ).toEqual(['Video', 'Package', 'Thumbnail B', 'Thumbnail A', 'Shorts']);
    const lessAssembly = UI.showLessButton;
    expect(
      await within(screen.getByTestId(TID.stepTimelineItem('assembly'))).findByRole(
        lessAssembly.role,
        { name: lessAssembly.name },
      ),
    ).toBeVisible();
    expect(shownStepNames('assembly')).toContain('Thumbnail A');
  });

  it('[REQ-channel-030.S6] adding an output to a collapsed step expands it so the new row is visible', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeFinanceChannel()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    expect(shownStepNames('script')).toEqual(['Script', 'Disclaimer', 'Voice-over']);

    await user.click(screen.getByRole(UI.addOutputButton.role, { name: UI.addOutputButton.name }));
    const modal = within(
      await screen.findByRole(UI.addOutputModal.role, { name: UI.addOutputModal.name }),
    );
    await user.type(
      modal.getByRole(UI.outputNameInput.role, { name: UI.outputNameInput.name }),
      'Sponsor Read',
    );
    await user.selectOptions(
      modal.getByRole(UI.outputKindSelect.role, { name: UI.outputKindSelect.name }),
      'document',
    );
    await user.selectOptions(
      modal.getByRole(UI.outputStepSelect.role, { name: UI.outputStepSelect.name }),
      'script',
    );
    await user.click(
      modal.getByRole(UI.saveNewOutputButton.role, { name: UI.saveNewOutputButton.name }),
    );
    await waitFor(() =>
      expect(
        within(latestToast()).getByText('Output created', { exact: true }),
      ).toBeInTheDocument(),
    );

    const lessScript = UI.showLessButton;
    expect(
      await within(screen.getByTestId(TID.stepTimelineItem('script'))).findByRole(lessScript.role, {
        name: lessScript.name,
      }),
    ).toBeVisible();
    expect(shownStepNames('script')).toEqual([
      'Script',
      'Disclaimer',
      'Voice-over',
      'Shot list',
      'Sponsor Read',
    ]);
  });
});
