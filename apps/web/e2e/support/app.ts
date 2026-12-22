import type { Locator, Page } from '@playwright/test';
import type { ChannelDetail, OutputPlan, StepId, StepReviewMode } from '@aio/contract';
import { TID, UI } from '../../src/shared/ui/lib/test-ids.js';
import type { ContextSpec } from './contexts.js';
import { PAIRWISE_CONTEXTS } from './contexts.js';
import { expect } from './fixtures.js';

/**
 * Locators and waits shared by the Channel journeys. They name what the owner sees (a card, a step
 * row, an output item, a toast) so a journey reads like the test plan and a markup change breaks
 * one place instead of six.
 */

/** The overview card of one channel, matched by its name button. */
export function channelCard(page: Page, name: string): Locator {
  const selectButton = UI.channelCardSelectButton(name);
  return page
    .getByTestId(TID.channelCard)
    .filter({ has: page.getByRole(selectButton.role, { name: selectButton.name, exact: true }) });
}

/** One step item of the Outputs & Review Map Timeline. */
export function stepRow(page: Page, step: string): Locator {
  return page.getByTestId(TID.stepTimelineItem(step));
}

/**
 * Expands a Production plan step collapsed to 3 rows (REQ-channel-030 M7) via `Show more` and
 * waits for `Show less`. `D6` keeps those labels count-free and step-name-free, so the step is
 * scoped by its own row and the hidden count is not part of the accessible name.
 * `tap` drives it as a touch user.
 */
export async function expandStep(
  page: Page,
  stepLabel: string,
  _hiddenCount: number,
  options: { tap?: boolean } = {},
): Promise<void> {
  const step = stepRow(page, stepLabel.toLowerCase());
  const more = UI.showMoreButton;
  const button = step.getByRole(more.role, { name: more.name, exact: true });
  if (options.tap) await button.tap();
  else await button.click();
  const less = UI.showLessButton;
  await expect(step.getByRole(less.role, { name: less.name, exact: true })).toBeVisible();
}

/** One output item, matched by its exact name. */
export function outputItem(page: Page, name: string): Locator {
  return page.getByTestId(TID.outputItem).filter({
    has: page.getByTestId(TID.outputItemName).filter({ hasText: new RegExp(`^${name}$`) }),
  });
}

/** The card with one heading, so a badge or a summary is read inside the card it belongs to. */
export function card(page: Page, heading: string): Locator {
  return page
    .getByTestId(TID.sectionCard)
    .filter({ has: page.getByRole('heading', { name: heading }) });
}

/** The form field that wraps one labelled input, so a badge can be read next to its input. */
export function formField(page: Page, label: string): Locator {
  return page
    .getByTestId(TID.formFieldWrapper)
    .filter({ has: page.getByLabel(label, { exact: true }) });
}

/**
 * The toast whose message is exactly `message`.
 *
 * The match is whole — `Saved` never matches the `Fields saved` or `Output plan saved` toast that a
 * second write may still have on screen — so stacked toasts can never make the locator ambiguous
 * (Playwright's strict mode would otherwise fail the assertion).
 */
export function toastMessage(page: Page, message: string): Locator {
  return page.getByRole(UI.toastRegion.role).getByText(message, { exact: true });
}

/**
 * The newest toast that shows exactly `message`: a second save of the same kind repeats the message
 * while the first toast is still on screen, and the region appends, so the last one is the owner's.
 */
export function newestToast(page: Page, message: string): Locator {
  return toastMessage(page, message).last();
}

/** The newest toast whose text contains `text` (title plus optional consequence line). */
export function toastContaining(page: Page, text: string | RegExp): Locator {
  return page
    .getByRole(UI.toastRegion.role)
    .getByTestId(TID.toastItem)
    .filter({ hasText: text })
    .last();
}

/**
 * A pairwise context from `PAIRWISE_CONTEXTS` by id, so a journey can pin the exact viewport,
 * colour scheme, input mode, and data profile it wants.
 */
export function findContext(id: string): ContextSpec {
  const found = PAIRWISE_CONTEXTS.find((ctx) => ctx.id === id);
  if (!found) throw new Error(`Unknown context id: ${id}`);
  return found;
}

/**
 * Locates a `SegmentedControl` radio option by registry role+name and selects it via its visible
 * label (the option the owner actually clicks/taps).
 */
export async function selectSegmentedOption(
  scope: Page | Locator,
  option: { role: 'radio'; name: string },
): Promise<void> {
  const radio = scope.getByRole(option.role, { name: option.name });
  await expect(radio).toBeAttached();
  await scope.getByText(option.name, { exact: true }).click();
}

/**
 * The one review `Switch` of a step (`D13`, `REQ-channel-030.S1`): role `switch`, name
 * `Pause after <Step> for review`. `stepLabel` is the visible label (`Script`), not the step id.
 */
export function stepPauseToggle(page: Page, stepLabel: string): Locator {
  const id = UI.stepPauseToggle(stepLabel);
  return page.getByRole(id.role, { name: id.name });
}

/** Clicks a step's review switch through its own label, the control the owner sees. */
export async function clickStepPauseToggle(page: Page, stepLabel: string): Promise<void> {
  await stepPauseToggle(page, stepLabel).click();
}

/**
 * One copy of the gate row's stacked label (`D18`): the visible copy has `aria-hidden="false"`, the
 * other one stays in the box so the row cannot shift. `step` is the step's Timeline item.
 */
export function stepGateLabel(step: Locator, role: 'flow' | 'pause'): Locator {
  return step.getByTestId(TID.stepGateRow).locator(`[data-role="${role}"]`);
}

/**
 * The unchecked state of a step's review switch. Playwright treats `not.toBeChecked()` as a
 * *failure* only when the element exists and is checked; a missing element passes, so a journey
 * that lost the switch entirely could not tell "continues" from "gone". These helpers prove the
 * switch is attached first, then assert its state.
 */
export async function expectStepContinues(page: Page, stepLabel: string): Promise<void> {
  const toggle = stepPauseToggle(page, stepLabel);
  await expect(toggle, `${stepLabel} must still hold its one review switch`).toBeAttached();
  await expect(toggle).not.toBeChecked();
}

/** The checked state of a step's review switch, proving the control is present first. */
export async function expectStepPauses(page: Page, stepLabel: string): Promise<void> {
  const toggle = stepPauseToggle(page, stepLabel);
  await expect(toggle, `${stepLabel} must still hold its one review switch`).toBeAttached();
  await expect(toggle).toBeChecked();
}

/** The page's toast items; empty when nothing was raised (the region only exists with a toast). */
export function toastItems(page: Page): Locator {
  return page.getByRole(UI.toastRegion.role).getByTestId(TID.toastItem);
}

/** The plan guide drawer (`D18`), a `Drawer` named after its visible title. */
export const planGuideDrawer = UI.productionPlanExplanationDrawer;

/**
 * Waits until the server's plan says one step pauses (`owner`) or continues (`auto`).
 *
 * A passive change is applied at once and saved 250 ms after the last change, without a toast
 * (`RULE-passive-submit`), so a journey proves it by the server's answer instead of a toast.
 */
export async function expectServerStepMode(
  api: { get: (channelId: string) => Promise<ChannelDetail> },
  channelId: string,
  step: StepId,
  mode: StepReviewMode,
): Promise<void> {
  await expect
    .poll(
      async () =>
        (await api.get(channelId)).reviewMap.steps.find((entry) => entry.step === step)?.mode,
      { message: `server step ${step} mode` },
    )
    .toBe(mode);
}

/** Waits until the server's saved plan satisfies `check` (a passive batch saves quietly). */
export async function expectServerPlan(
  api: { get: (channelId: string) => Promise<ChannelDetail> },
  channelId: string,
  check: (plan: OutputPlan) => boolean,
  message: string,
): Promise<void> {
  await expect
    .poll(async () => check((await api.get(channelId)).outputPlan), { message })
    .toBe(true);
}

/** Opens a channel's detail page and waits for its header actions to be rendered. */
export async function openChannelDetail(
  page: Page,
  channelId: string,
  name?: string,
): Promise<void> {
  await page.goto(`/channels/${channelId}`);
  await expect(page.getByRole('heading', { level: 1, name: name ?? /./ })).toBeVisible();
  await expect(
    page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
  ).toBeVisible();
}

/**
 * Waits for a drawer's entrance to finish, so a measurement reads the panel where it rests: while
 * it slides, it has a transform; at rest it has none.
 */
export async function drawerEntered(drawer: Locator): Promise<void> {
  await expect(drawer).toHaveCSS('transform', 'none');
}

/** Opens the Edit channel Modal from EntityHeader and waits for it to be visible. */
export async function openEditChannelModal(page: Page): Promise<Locator> {
  await page.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }).click();
  const modal = page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
  await expect(modal).toBeVisible();
  await drawerEntered(modal);
  return modal;
}

/**
 * Closes every toast the owner has been shown, so a later assertion is decided only by the toast
 * the action under test produced (success toasts normally fade on their own after five seconds).
 */
export async function clearToasts(page: Page): Promise<void> {
  const dismiss = page.getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name });
  for (let remaining = await dismiss.count(); remaining > 0; remaining -= 1) {
    // A toast may close itself between the count and the click; the point is that none is left, so
    // a dismiss that finds nothing stays a no-op instead of waiting on a control that is gone.
    await dismiss
      .first()
      .click({ timeout: 3_000 })
      .catch(() => undefined);
  }
  await expect(page.getByRole(UI.toastRegion.role)).toHaveCount(0);
}

/**
 * Runs the app's real live-update path: the browser reports the connection came back, and TanStack
 * Query refetches every active query (`refetchOnReconnect`, its default). The page reads the server
 * again while its component state — the drafts — stays exactly as it was.
 */
export async function refetchOnReconnect(page: Page, channelId: string): Promise<void> {
  const read = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && response.url().endsWith(`/channels/${channelId}`),
  );
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await read;
}
