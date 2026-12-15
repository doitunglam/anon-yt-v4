import { useEffect, useRef, useState } from 'react';
import { Box, Card, Group, Stack, Title } from '@mantine/core';
import { EpisodeComposition, type EpisodeCompositionProps } from '@aio/video';
import { Player, type PlayerRef } from '@remotion/player';
import { InfoTip, TID, UI } from '../../../../shared/ui';
import classes from './EpisodePlayer.module.css';

export interface EpisodePlayerProps {
  props: Record<string, unknown>;
  initialFrame?: number;
}

export function EpisodePlayer({ props, initialFrame }: EpisodePlayerProps) {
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
        <Group gap={4}>
          <Title order={2} id="episode-preview-heading">
            {UI.episodePreviewSection.name}
          </Title>
          <InfoTip
            subject="episode preview"
            description="Preview the assembled episode and its cuts."
          />
        </Group>
        <Box
          className={classes.frame}
          data-testid={TID.episodePlayerFrame}
          data-preview-frame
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
      </Stack>
    </Card>
  );
}
