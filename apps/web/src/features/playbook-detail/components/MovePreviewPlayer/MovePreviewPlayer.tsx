import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, Select, SimpleGrid } from '@mantine/core';
import { Player, type PlayerRef } from '@remotion/player';
import { PLAYBOOK_DEFAULTS, type MoveUse, type MoveVersionDetail } from '@aio/contract';
import { InfoTip, UI } from '../../../../shared/ui';
import { INSTANT_DROPDOWN } from '../../model/moveDetailModel';
import { DetailSection } from '../DetailSection';
import {
  MovePreviewComposition,
  computeTotalDurationInFrames,
  type MovePreviewCompositionProps,
} from './MovePreviewComposition';
import classes from './MovePreviewPlayer.module.css';

export interface MovePreviewPlayerProps {
  moveName: string;
  version: MoveVersionDetail;
  uses?: ReadonlyArray<MoveUse>;
}

/** The `Preview source` value of the version's own sample. */
const SAMPLE_SOURCE = 'sample';

function defaultVariantOf(version: MoveVersionDetail): string {
  return version.sample?.variant ?? version.variants[0] ?? 'default';
}

/**
 * `Move preview` (`REQ-playbook-015`, `REQ-playbook-ui-005`).
 *
 * The fixed, data-driven `MovePreviewComposition` inside `@remotion/player` at
 * `PLAYBOOK_DEFAULTS.fps` with a deterministic frame count — no agent-written code is ever
 * evaluated (`N1`). `Variant` and `Preview source` are Mantine `Select`s: a recorded use as the
 * source brings its own variant and fills, and switching the page's version resets both to the
 * version's sample (`M2`, `M3`). The frame and timing context lives behind `About move preview`,
 * never in an inline paragraph (`N2`); the 16:9 frame scales with the card from 320px up (`M5`).
 * `spaceKeyToPlayOrPause` is off because the Player would otherwise move focus to its play button
 * on mount, pulling keyboard focus into the preview on page load; the focused button still plays
 * on Space as a native button.
 */
export function MovePreviewPlayer({
  moveName,
  version,
  uses = [],
}: MovePreviewPlayerProps): ReactNode {
  const [sourceId, setSourceId] = useState<string>(SAMPLE_SOURCE);
  const [variant, setVariant] = useState<string>(defaultVariantOf(version));
  const [buffering, setBuffering] = useState(false);
  const playerRef = useRef<PlayerRef>(null);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onWaiting = () => setBuffering(true);
    const onResume = () => setBuffering(false);
    player.addEventListener('waiting', onWaiting);
    player.addEventListener('resume', onResume);
    return () => {
      player.removeEventListener('waiting', onWaiting);
      player.removeEventListener('resume', onResume);
    };
  }, []);

  useEffect(() => {
    setSourceId(SAMPLE_SOURCE);
    setVariant(defaultVariantOf(version));
    // A new version (or a rebuilt sample) starts from its own sample and default variant.
  }, [version.id, version.sample?.variant]);

  const activeUse =
    sourceId === SAMPLE_SOURCE ? null : (uses.find((use) => use.id === sourceId) ?? null);
  const durationInFrames = computeTotalDurationInFrames(version.beats, PLAYBOOK_DEFAULTS.fps);

  const inputProps: MovePreviewCompositionProps = {
    moveName,
    variant,
    carries: version.carries,
    family: version.family,
    slots: version.slots,
    beats: version.beats,
    fills: activeUse ? activeUse.fills : (version.sample?.fills ?? []),
    narrationText: activeUse ? `Cut ${activeUse.cutRef}` : version.sample?.narrationText,
  };

  const variantOptions = Array.from(new Set([...version.variants, variant]));
  const sourceOptions = [
    { value: SAMPLE_SOURCE, label: 'Version sample' },
    ...uses.map((use) => ({ value: use.id, label: `${use.cutRef} (${use.variant})` })),
  ];

  function changeSource(next: string | null): void {
    const value = next ?? SAMPLE_SOURCE;
    setSourceId(value);
    if (value === SAMPLE_SOURCE) {
      setVariant(defaultVariantOf(version));
      return;
    }
    const use = uses.find((candidate) => candidate.id === value);
    if (use) setVariant(use.variant);
  }

  return (
    <DetailSection
      title={UI.movePreviewSection.name}
      headingId="move-preview-heading"
      headingAside={
        <InfoTip
          subject="move preview"
          description={`A fixed composition at ${PLAYBOOK_DEFAULTS.fps} fps, ${durationInFrames} frames long, timed from the beats.`}
        />
      }
    >
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <Select
          label={UI.previewVariantSelect.name}
          data={variantOptions}
          value={variant}
          allowDeselect={false}
          comboboxProps={INSTANT_DROPDOWN}
          classNames={{ input: classes.touchInput }}
          onChange={(next) => {
            if (next) setVariant(next);
          }}
        />
        <Select
          label={UI.previewSourceSelect.name}
          data={sourceOptions}
          value={sourceId}
          allowDeselect={false}
          comboboxProps={INSTANT_DROPDOWN}
          classNames={{ input: classes.touchInput }}
          onChange={changeSource}
        />
      </SimpleGrid>
      <Box
        className={classes.frame}
        data-preview-frame
        data-preview-buffering={buffering ? 'true' : 'false'}
      >
        <Player
          ref={playerRef}
          component={MovePreviewComposition}
          inputProps={inputProps}
          fps={PLAYBOOK_DEFAULTS.fps}
          durationInFrames={durationInFrames}
          compositionWidth={1280}
          compositionHeight={720}
          controls
          spaceKeyToPlayOrPause={false}
          className={classes.player}
        />
      </Box>
    </DetailSection>
  );
}
