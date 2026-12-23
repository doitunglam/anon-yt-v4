import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import type { ApiClient } from '../../../shared/api';
import { TID, UI } from '../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../test/mock-api';
import { expectStoryNoTouchingRadii } from '../../../test/story-radii';
import { expectStoryRowRhythm } from '../../../test/story-row-rhythm';
import { makeStressVideoFixtures } from '../../../test/video-fixtures';
import { ProductionSettingsPage } from '../../production-settings/page/ProductionSettingsPage';
import { SeriesDetailPage } from '../../series-detail/page/SeriesDetailPage';
import { EpisodeDetailPage } from '../page/EpisodeDetailPage';

/**
 * UI layer (`RULE-no-touching-radii`, `[UIC-H8]`) for Video surfaces:
 * scrolls every below-the-fold Video section into view (Steps, Episode preview, Cuts, Planned
 * episodes, Production settings) across `320×640`, `768×1024`, and `1440×900`, including drawers,
 * open `InfoTip` popovers, and focused controls so nothing hides below the initial `320×640` fold.
 */

const stress = makeStressVideoFixtures();
const failedStressEpisode = {
  ...stress.episode,
  status: 'failed' as const,
  failedTask: 'episode.script.draft',
  failedError: 'Model timeout after 30s on Script.',
  checklistExhausted: true,
};
const heldStressEpisode = {
  ...stress.episode,
  status: 'held' as const,
  currentStep: 'script' as const,
  steps: stress.episode.steps.map((step) =>
    step.step === 'script'
      ? {
          ...step,
          state: 'held' as const,
          outputs: step.outputs.map((out) => ({
            ...out,
            approver: 'owner' as const,
            status: 'proposed' as const,
          })),
        }
      : step,
  ),
};
const channel = makeDefaultChannelDetail({
  id: stress.episode.channelId,
  fieldDefinitions: stress.episodeFields,
});

function episodeApi(episode = stress.episode): ApiClient {
  const base = createMockApiClient({
    channelsGet: async () => channel,
    seriesGet: async () => makeDefaultSeriesDetail({ id: episode.seriesId, channelId: channel.id }),
    channelsGetFieldValues: async (input) => ({
      channelId: input.channelId,
      level: input.level,
      entityId: input.entityId,
      values: { ...stress.episodeFieldValues },
    }),
  });
  const episodes = {
    get: fn(async () => structuredClone(episode)),
    composition: fn(async () => structuredClone(stress.composition)),
    events: fn(() => new Promise<never>(() => {})),
  };
  return { ...base.client, episodes } as unknown as ApiClient;
}

function seriesWithEpisodesApi(): ApiClient {
  const base = createMockApiClient({
    channelsGet: async () => channel,
    seriesGet: async () =>
      makeDefaultSeriesDetail({
        id: 'ser_radii',
        channelId: channel.id,
        planStatus: 'approved',
        activeRunId: null,
        episodes: [
          {
            id: 'ep_r1',
            seriesId: 'ser_radii',
            channelId: channel.id,
            order: 1,
            title: 'Planned Episode One',
            question: 'Why does planned matter?',
            pitch: 'Walk through it.',
            demand: 'High',
            surprise: 'Hidden',
            cost: 'Low',
            status: 'planned',
            linePosition: null,
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-01T10:00:00.000Z',
          },
          {
            id: 'ep_r2',
            seriesId: 'ser_radii',
            channelId: channel.id,
            order: 2,
            title: 'Cancelled Episode Two With Longer Title',
            question: 'Why does cancelled matter?',
            pitch: 'Walk through it.',
            demand: 'High',
            surprise: 'Hidden',
            cost: 'Low',
            status: 'cancelled',
            linePosition: null,
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-01T10:00:00.000Z',
          },
        ],
      }),
  });
  return base.client;
}

function settingsApi(): ApiClient {
  const base = createMockApiClient({});
  return {
    ...base.client,
    production: {
      getSettings: async () => ({
        episodesInProduction: 2,
        seriesPlanReviewRounds: 3,
        playbookMoveReviewRounds: 3,
        episodeReviewRounds: 3,
      }),
      updateSettings: async (input: object) => ({
        episodesInProduction: 2,
        seriesPlanReviewRounds: 3,
        playbookMoveReviewRounds: 3,
        episodeReviewRounds: 3,
        ...input,
      }),
    },
  } as unknown as ApiClient;
}

const VIEWPORTS: ReadonlyArray<readonly [number, number]> = [
  [320, 640],
  [768, 1024],
  [1440, 900],
];

async function settle(): Promise<void> {
  await new Promise((resolve) =>
    window.requestAnimationFrame(() => window.setTimeout(resolve, 25)),
  );
}

/** Resizes the runner iframe (no-op in top-level Backstop captures) across the audit viewports. */
async function forEachViewport(
  check: (width: number, height: number) => Promise<void>,
): Promise<void> {
  const frame = window.frameElement as HTMLIFrameElement | null;
  if (!frame) {
    await settle();
    await check(window.innerWidth, window.innerHeight);
    return;
  }
  const previous = { width: frame.style.width, height: frame.style.height };
  try {
    for (const [w, h] of VIEWPORTS) {
      frame.style.width = `${w}px`;
      frame.style.height = `${h}px`;
      await waitFor(() => expect(window.innerWidth).toBe(w));
      await settle();
      await check(w, h);
    }
  } finally {
    frame.style.width = previous.width;
    frame.style.height = previous.height;
  }
}

async function auditScrolledSections(
  canvasElement: HTMLElement,
  labelPrefix: string,
): Promise<void> {
  await forEachViewport(async (w, h) => {
    canvasElement.scrollIntoView({ block: 'start' });
    await settle();
    expectStoryNoTouchingRadii(canvasElement, { label: `${labelPrefix} @ ${w}x${h} header` });
    const regions = within(canvasElement).getAllByRole('region');
    for (const [index, region] of regions.entries()) {
      region.scrollIntoView({ block: 'start' });
      await settle();
      expectStoryNoTouchingRadii(region, {
        label: `${labelPrefix} @ ${w}x${h} region ${index + 1}`,
      });
    }
  });
}

const meta = preview.meta({
  title: 'Features/EpisodeDetail/Radii',
  component: EpisodeDetailPage,
  tags: ['no-visual'],
  args: { episodeId: stress.episode.id },
});

export const EpisodeDetailSectionsRadii = meta.story({
  name: '[UIC-H8] Episode detail sections keep clean radii including below the fold',
  parameters: {
    apiClient: () => episodeApi(heldStressEpisode),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByTestId(TID.entityStatusBadge);
    await canvas.findByTestId(TID.episodePlayerFrame);

    // Focus and hover subtle row toggle and Rework trigger to exercise active/focus surfaces too.
    const stepsSection = canvas.getByRole(UI.episodeStepsSection.role, {
      name: UI.episodeStepsSection.name,
    });
    const outputToggle = within(stepsSection).getAllByTestId(TID.rowToggle)[0]!;
    outputToggle.scrollIntoView({ block: 'center' });
    await userEvent.hover(outputToggle);
    outputToggle.focus();
    await settle();
    expectStoryNoTouchingRadii(stepsSection, { label: 'episode steps with hovered/focused row' });

    await auditScrolledSections(canvasElement, 'episode detail held');
  },
});

export const EpisodeFailedPopoverAndFieldsModalRadii = meta.story({
  name: '[UIC-H8] Failed episode popover and Edit fields modal keep clean radii',
  parameters: {
    apiClient: () => episodeApi(failedStressEpisode),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByTestId(TID.entityStatusBadge);

    const statusInfo = canvas.getByRole(UI.episodeStatusInfoButton.role, {
      name: UI.episodeStatusInfoButton.name,
    });
    await userEvent.click(statusInfo);
    const popover = await screen.findByTestId(TID.statusRefusalPopover);
    expectStoryNoTouchingRadii(popover, { label: 'failed episode status popover' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.statusRefusalPopover)).toBeNull());

    await userEvent.click(
      canvas.getByRole(UI.editEpisodeFieldsButton.role, { name: UI.editEpisodeFieldsButton.name }),
    );
    const modal = await screen.findByRole(UI.editEpisodeFieldsModal.role, {
      name: UI.editEpisodeFieldsModal.name,
    });
    await forEachViewport(async (w, h) => {
      expectStoryNoTouchingRadii(modal, { label: `Edit episode fields modal @ ${w}x${h}` });
    });

    await userEvent.click(
      within(modal).getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const reworkBtn = canvas.getByRole(UI.reworkStepButton('Script').role, {
      name: UI.reworkStepButton('Script').name,
    });
    reworkBtn.scrollIntoView({ block: 'center' });
    await userEvent.click(reworkBtn);
    const reworkModal = await screen.findByRole(UI.reworkStepModal.role, {
      name: UI.reworkStepModal.name,
    });
    await forEachViewport(async (w, h) => {
      expectStoryNoTouchingRadii(reworkModal, { label: `Rework step modal @ ${w}x${h}` });
    });
  },
});

export const PlannedEpisodesRadii = meta.story({
  name: '[UIC-H8] Planned episodes card keeps clean radii and rhythm across viewports',
  parameters: {
    apiClient: seriesWithEpisodesApi,
  },
  render: () => <SeriesDetailPage channelId={channel.id} seriesId="ser_radii" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findAllByTestId(TID.episodeRow);
    const probe = document.createElement('div');
    probe.style.paddingTop = 'var(--mantine-spacing-xs)';
    canvasElement.appendChild(probe);
    const xsToken = Number.parseFloat(getComputedStyle(probe).paddingTop);
    probe.remove();

    await forEachViewport(async (w, h) => {
      const card = canvas.getByRole(UI.plannedEpisodesSection.role, {
        name: UI.plannedEpisodesSection.name,
      });
      card.scrollIntoView({ block: 'start' });
      await settle();
      expectStoryNoTouchingRadii(card, { label: `planned episodes @ ${w}x${h}` });
      const secondRow = within(card).getAllByTestId(TID.episodeRow)[1]!;
      const produceBtn = within(secondRow).getByRole(UI.produceEpisodeRow.role, {
        name: UI.produceEpisodeRow.name,
      });
      const toggleBtn = within(secondRow).getByTestId(TID.rowToggle);
      const pillEl = within(secondRow).getByTestId(TID.episodePill);
      expect(
        produceBtn.getBoundingClientRect().left - pillEl.getBoundingClientRect().right,
      ).toBeGreaterThanOrEqual(9.5);
      expect(
        toggleBtn.getBoundingClientRect().left - produceBtn.getBoundingClientRect().right,
      ).toBeGreaterThanOrEqual(9.5);
      toggleBtn.focus();
      await settle();
      expectStoryNoTouchingRadii(card, { label: `planned episodes caret focused @ ${w}x${h}` });
      const inline = w >= 992;
      expectStoryRowRhythm(within(card).getAllByTestId(TID.episodeRow), {
        label: `planned episodes rhythm @ ${w}x${h}`,
        heights: inline,
        singleLine: inline,
        ...(inline ? {} : { lineGapMax: xsToken }),
      });
    });
  },
});

export const ProductionSettingsRadii = meta.story({
  name: '[UIC-H8] Production settings page keeps clean radii across viewports',
  parameters: {
    apiClient: settingsApi,
  },
  render: () => <ProductionSettingsPage />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole(UI.settingsHeading.role, { name: UI.settingsHeading.name });
    await forEachViewport(async (w, h) => {
      expectStoryNoTouchingRadii(canvasElement, { label: `production settings @ ${w}x${h}` });
    });
  },
});
