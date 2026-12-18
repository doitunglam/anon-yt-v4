import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Anchor, Box, Card, Group, Stack, Title } from '@mantine/core';
import { DownloadSimpleIcon } from '@phosphor-icons/react';
import { EpisodeComposition, type EpisodeCompositionProps } from '@aio/video';
import { Player, type PlayerRef } from '@remotion/player';
import { InfoTip, TID, UI } from '../../../../shared/ui';
import classes from './EpisodePlayer.module.css';

export interface EpisodePlayerProps {
  props: Record<string, unknown>;
  initialFrame?: number;
  /** The rendered draft, offered as `Download draft` inside the card (`P4-R6`). */
  draft?: { path: string; durationSec: number } | null;
}

/**
 * `Episode preview` (`REQ-video-ui-007`): the fixed `EpisodeComposition` from `@aio/video` in a
 * `@remotion/player` `<Player>` (never agent-written code), in a 16:9 frame that scales from 320px to
 * 1440px. The frame reports `data-preview-frame` and `data-preview-buffering` from the player's
 * `waiting` / `resume` events, and the space key never steals focus. Technical context lives in the
 * click-only `About episode preview`.
 */
export function EpisodePlayer({ props, initialFrame, draft = null }: EpisodePlayerProps): ReactNode {
  const composition = props as unknown as EpisodeCompositionProps;
  const fps = Number(composition.fps ?? 30);
  const durationInFrames = Math.max(1, Number(composition.durationInFrames ?? fps));
  const [buffering, setBuffering] = useState(false);
  const playerRef = useRef<PlayerRef>(null);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const waiting = () => setBuffering(true);
    const resume = () => setBuffering(false);
    player.addEventListener('waiting', waiting);
    player.addEventListener('resume', resume);
    return () => {
      player.removeEventListener('waiting', waiting);
      player.removeEventListener('resume', resume);
    };
  }, [initialFrame]);

  return (
    <Card component="section" aria-labelledby="episode-preview-heading">
      <Stack gap="md">
        <Group gap="xs">
          <Title order={2} id="episode-preview-heading">
            {UI.episodePreviewSection.name}
          </Title>
          <InfoTip
            subject="episode preview"
            description="Plays the fixed episode composition: every cut's Playbook move with its fills, over the narration. The preview is built from the episode's composition, never from generated code."
          />
        </Group>
        <Box
          className={classes.frame}
          data-testid={TID.episodePlayerFrame}
          data-preview-frame=""
          data-preview-buffering={buffering ? 'true' : 'false'}
        >
          <Player
            key={initialFrame ?? 0}
            ref={playerRef}
            component={EpisodeComposition}
            inputProps={composition}
            durationInFrames={durationInFrames}
            fps={fps}
            compositionWidth={Number(composition.width ?? 640)}
            compositionHeight={Number(composition.height ?? 360)}
            initialFrame={initialFrame}
            className={classes.player}
            spaceKeyToPlayOrPause={false}
            controls
          />
        </Box>
        {draft ? (
          <Anchor href={draft.path} download size="sm" className={classes.draft}>
            <DownloadSimpleIcon size={16} aria-hidden />
            {UI.downloadDraftLink(draft.durationSec.toFixed(1)).name}
          </Anchor>
        ) : null}
      </Stack>
    </Card>
  );
}
