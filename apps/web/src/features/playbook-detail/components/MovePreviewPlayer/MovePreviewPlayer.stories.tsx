import { expect, userEvent, within } from 'storybook/test';
import type { MoveUse, MoveVersionDetail } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { UI } from '../../../../shared/ui';
import { makeDefaultMoveUse, makeDefaultMoveVersionDetail } from '../../../../test/mock-api';
import { MovePreviewPlayer } from './MovePreviewPlayer';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-playbook-015.S2: one story per preview state (a
 * `document`/`graphic` move with a filled sample, an `illustration`/`text` move switched to the
 * `compact` variant, a recorded Move Use selected as the source, and a proposed version with no
 * sample yet).
 *
 * The preview renders the real `@remotion/player` <Player> over the fixed `MovePreviewComposition`,
 * so a story proves the frame count, the `data-beat` elements and the variant/source switching on
 * the composition the browser actually paints.
 */

/** A `document` + `graphic` move with a `figure` slot and a filled `$4.2B` sample. */
const DOCUMENT_GRAPHIC: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_1',
  versionNumber: 1,
  status: 'approved',
  buildStatus: 'ready',
  carries: 'graphic',
  family: 'document',
  sample: {
    narrationText: 'Revenue climbed to four point two billion this quarter.',
    variant: 'default',
    fills: [
      { slot: 'value', kind: 'figure', text: '$4.2B', refs: ['F1'] },
      { slot: 'label', kind: 'phrase', text: 'Quarterly Revenue', refs: [] },
    ],
    anchors: [{ beat: 'land', wordIndex: 3 }],
  },
});

/** An `illustration` + `text` move with a `headline` slot and a filled sample. */
const ILLUSTRATION_TEXT: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_3',
  versionNumber: 1,
  status: 'approved',
  buildStatus: 'ready',
  carries: 'text',
  family: 'illustration',
  slots: [{ name: 'headline', material: 'headline', maxChars: 60, required: true }],
  sample: {
    narrationText: 'The headline says it before the chart does.',
    variant: 'default',
    fills: [{ slot: 'headline', kind: 'headline', text: 'Margins Compress', refs: [] }],
    anchors: [{ beat: 'land', wordIndex: 1 }],
  },
});

/** A `compact` use pinned to `DOCUMENT_GRAPHIC`, with its own fills. */
const COMPACT_USE: MoveUse = makeDefaultMoveUse({
  id: 'mu_1',
  moveVersionId: 'mv_1',
  cutRef: 'cut_09',
  variant: 'compact',
  fills: [
    { slot: 'value', kind: 'figure', text: '$9.8M', refs: ['F2'] },
    { slot: 'label', kind: 'phrase', text: 'Net Margin', refs: [] },
  ],
  anchors: [{ beat: 'land', wordIndex: 2 }],
});

/** A proposed `idle` version that has not been built, so it carries no sample. */
const NO_SAMPLE: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_2',
  versionNumber: 2,
  status: 'proposed',
  buildStatus: 'idle',
  sample: null,
  reviewRun: null,
  activeRunId: null,
});

/** The beats the composition paints, as the `data-beat` elements inside the mounted `<Player>`. */
function beats(canvasElement: HTMLElement): Element[] {
  return [...canvasElement.querySelectorAll('[data-beat]')];
}

const meta = preview.meta({
  title: 'Features/MovePreviewPlayer',
  component: MovePreviewPlayer,
  args: { moveName: 'Number Lands', version: DOCUMENT_GRAPHIC, uses: [] },
});

/**
 * [REQ-playbook-015.S2] The default state: a 30 fps `<Player>` over a filled `document`/`graphic`
 * move, with one element per beat and the sample's fills and narration.
 */
export const SampleDefaultDocumentGraphic = meta.story({
  name: '[REQ-playbook-015.S2] [REQ-playbook-ui-005.S1] [REQ-playbook-ui-005.S4] Sample default document graphic',
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header omits inline frame-count explainer and provides About move preview', async () => {
      await expect(
        canvas.queryByText(/Data-driven composition at 30 fps/i),
      ).toBeNull();
      await expect(
        canvas.getByRole(UI.movePreviewInfoButton.role, { name: UI.movePreviewInfoButton.name }),
      ).toBeInTheDocument();
    });

    await step('the player mounts with a data-beat element per beat', async () => {
      // Remotion renders the composition into its own container; the beats are its DOM.
      await expect(canvas.getByText('Number Lands — default')).toBeInTheDocument();
      await expect(beats(canvasElement)).toHaveLength(2);
      await expect(beats(canvasElement)[0]).toHaveAttribute('data-beat', 'land');
      await expect(beats(canvasElement)[1]).toHaveAttribute('data-beat', 'settle');
    });

    await step('the sample fills and narration render inside the composition', async () => {
      await expect(await canvas.findByText('$4.2B')).toBeInTheDocument();
      await expect(canvas.getByText('Quarterly Revenue')).toBeInTheDocument();
      await expect(
        canvas.getByText(/Revenue climbed to four point two billion/),
      ).toBeInTheDocument();
      await expect(canvas.getByText('land (0–63f)')).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-playbook-015.S2] An `illustration`/`text` move whose Variant select switches to `compact`:
 * the composition header and its props follow the selector.
 */
export const IllustrationTextVariantSwitched = meta.story({
  name: '[REQ-playbook-015.S2] [REQ-playbook-ui-005.S2] Illustration text variant switched',
  args: { moveName: 'Headline Lands', version: ILLUSTRATION_TEXT, uses: [] },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the default variant header renders first', async () => {
      await expect(await canvas.findByText('Headline Lands — default')).toBeInTheDocument();
      await expect(canvas.getByText('illustration · text · variant: default')).toBeInTheDocument();
    });

    await step('selecting compact updates the composition header', async () => {
      await userEvent.click(
        canvas.getByRole(UI.previewVariantSelect.role, { name: UI.previewVariantSelect.name }),
      );
      await userEvent.click(within(document.body).getByRole('option', { name: 'compact' }));
      await expect(await canvas.findByText('Headline Lands — compact')).toBeInTheDocument();
      await expect(canvas.getByText('illustration · text · variant: compact')).toBeInTheDocument();
      await expect(canvas.queryByText('Headline Lands — default')).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-015.S2] Switching Preview Source to a recorded `cut_09` use updates the variant
 * and the rendered fills and narration to that use's data.
 */
export const MoveUseSourceSelected = meta.story({
  name: '[REQ-playbook-015.S2] [REQ-playbook-ui-005.S2] Move use source selected',
  args: { moveName: 'Number Lands', version: DOCUMENT_GRAPHIC, uses: [COMPACT_USE] },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the sample is the default source', async () => {
      await expect(await canvas.findByText('$4.2B')).toBeInTheDocument();
      await expect(
        canvas.getByRole(UI.previewSourceSelect.role, { name: UI.previewSourceSelect.name }),
      ).toHaveValue('Version sample');
    });

    await step('selecting the Move Use switches variant and fills', async () => {
      await userEvent.click(
        canvas.getByRole(UI.previewSourceSelect.role, { name: UI.previewSourceSelect.name }),
      );
      await userEvent.click(within(document.body).getByRole('option', { name: /cut_09/i }));
      await expect(await canvas.findByText('$9.8M')).toBeInTheDocument();
      await expect(canvas.getByText('Net Margin')).toBeInTheDocument();
      await expect(canvas.queryByText('$4.2B')).toBeNull();
      await expect(
        canvas.getByRole(UI.previewVariantSelect.role, { name: UI.previewVariantSelect.name }),
      ).toHaveValue('compact');
      await expect(canvas.getByText('Number Lands — compact')).toBeInTheDocument();
    });

    await step('the narration switches to the use cut reference', async () => {
      await expect(await canvas.findByText('“Cut cut_09”')).toBeInTheDocument();
      await expect(canvas.queryByText(/Revenue climbed to four point two billion/)).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-015.S2] A proposed version with `sample: null`: the composition still paints,
 * showing each slot's `[slotName]` placeholder token instead of crashing.
 */
export const NoSamplePlaceholderSlots = meta.story({
  name: '[REQ-playbook-015.S2] [REQ-playbook-ui-005.S3] No sample placeholder slots',
  args: { moveName: 'Number Lands', version: NO_SAMPLE, uses: [] },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the composition renders each slot placeholder token', async () => {
      await expect(await canvas.findByText('[value]')).toBeInTheDocument();
      await expect(canvas.getByText('[label]')).toBeInTheDocument();
      await expect(canvas.queryByText('$4.2B')).toBeNull();
    });

    await step('the beats still paint without an inline frame-count explainer', async () => {
      await expect(beats(canvasElement)).toHaveLength(2);
      await expect(
        canvas.queryByText(/Data-driven composition at 30 fps/i),
      ).toBeNull();
      await expect(canvas.queryByText(/Revenue climbed/)).toBeNull();
    });
  },
});
