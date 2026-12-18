import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import type { ApiClient } from '../../../shared/api';
import { TID, UI } from '../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../test/mock-api';
import { makeStressVideoFixtures } from '../../../test/video-fixtures';
import { EpisodeDetailPage } from '../page/EpisodeDetailPage';

/**
 * UI layer for `RULE-token-forms` on the episode page: a status pill always shows its whole word.
 *
 * Every pill (the header's, each step's, each output row's, each cut row's) keeps its full text in
 * the browser at 1440, 768, 375 and 320px, so a long status such as `Waiting for move` is never cut
 * to `Waiting for m…`: the row's prose gives up the width instead. The runner's iframe is resized for
 * each width and restored afterwards, as `ToastProvider.stories.tsx` does for its phone step.
 * Tagged `no-visual`: this story proves an invariant; the page stories carry the pictures.
 */

const stress = makeStressVideoFixtures();
const channel = makeDefaultChannelDetail({
  id: stress.episode.channelId,
  fieldDefinitions: stress.episodeFields,
});

function stressClient(): ApiClient {
  const base = createMockApiClient({
    channelsGet: async () => channel,
    seriesGet: async () =>
      makeDefaultSeriesDetail({ id: stress.episode.seriesId, channelId: channel.id }),
    channelsGetFieldValues: async (input) => ({
      channelId: input.channelId,
      level: input.level,
      entityId: input.entityId,
      values: { ...stress.episodeFieldValues },
    }),
  });
  const episodes = {
    get: fn(async () => structuredClone(stress.episode)),
    composition: fn(async () => structuredClone(stress.composition)),
    events: fn(() => new Promise<never>(() => {})),
  };
  return { ...base.client, episodes } as unknown as ApiClient;
}

/** Every pill on the page whose text does not fit inside it or whose box leaves its row. */
function clippedPills(root: HTMLElement): string[] {
  const issues: string[] = [];
  for (const pill of root.querySelectorAll<HTMLElement>('[data-status]')) {
    const word = pill.textContent?.trim() ?? '';
    for (const node of [pill, ...pill.querySelectorAll<HTMLElement>('*')]) {
      if (node.scrollWidth > node.clientWidth + 1) {
        issues.push(`"${word}" is cut (${node.scrollWidth}px of text in ${node.clientWidth}px)`);
        break;
      }
    }
    const row = pill.closest<HTMLElement>('[role="row"]') ?? pill.parentElement;
    if (!row) continue;
    const box = pill.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    if (box.left < bounds.left - 1 || box.right > bounds.right + 1) {
      issues.push(`"${word}" leaves its row`);
    }
  }
  return issues;
}

async function showEveryCut(root: HTMLElement): Promise<void> {
  const canvas = within(root);
  const cuts = await canvas.findByRole(UI.episodeCutsSection.role, {
    name: UI.episodeCutsSection.name,
  });
  await userEvent.click(
    within(cuts).getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name }),
  );
  await expect(within(cuts).getAllByTestId(TID.episodeCutRow)).toHaveLength(8);
}

const meta = preview.meta({
  title: 'Features/EpisodeDetailPage/Status pills',
  component: EpisodeDetailPage,
  args: { episodeId: stress.episode.id },
  tags: ['no-visual'],
  parameters: { apiClient: stressClient },
});

/** Resizes the runner's iframe to `width`, runs `check`, and restores the iframe. */
async function atWidth(width: number, check: () => Promise<void>): Promise<void> {
  const frame = window.frameElement as HTMLIFrameElement | null;
  // Backstop opens the story as a top-level page at its own viewport; only the runner's iframe resizes.
  if (!frame) return check();
  const previous = { width: frame.style.width, height: frame.style.height };
  frame.style.width = `${width}px`;
  frame.style.height = '900px';
  try {
    await waitFor(() => expect(window.innerWidth).toBe(width));
    await check();
  } finally {
    frame.style.width = previous.width;
    frame.style.height = previous.height;
  }
}

export const EveryWidth = meta.story({
  name: '[REQ-video-ui-006.S2][REQ-video-ui-010.S2] Status pills keep their whole word at every width',
  play: async ({ canvasElement, step }) => {
    await within(canvasElement).findByTestId(TID.entityStatusBadge);
    await showEveryCut(canvasElement);
    await expect(within(canvasElement).getByText('Waiting for move')).toBeVisible();
    for (const width of [1440, 768, 375, 320]) {
      await step(`no pill is cut at ${width}px`, () =>
        atWidth(width, () => waitFor(() => expect(clippedPills(canvasElement)).toEqual([]))),
      );
    }
  },
});
