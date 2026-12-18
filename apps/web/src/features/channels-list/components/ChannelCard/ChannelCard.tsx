import type { ReactNode } from 'react';
import { Avatar, Box, Group, Stack } from '@mantine/core';
import { ChartLineIcon, FlaskIcon, type Icon as PhosphorIcon } from '@phosphor-icons/react';
import type { ChannelSummary, NicheId } from '@aio/contract';
import {
  CategoryText,
  ClickableCard,
  EntityStatusBadge,
  FadeClamp,
  TID,
  deriveChannelStatus,
} from '../../../../shared/ui';
import classes from './ChannelCard.module.css';

const NICHE_META: Record<NicheId, { label: string; icon: PhosphorIcon }> = {
  finance: { label: 'Finance', icon: ChartLineIcon },
  custom: { label: 'Custom', icon: FlaskIcon },
};

function channelInitials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return letters || 'CH';
}

export interface ChannelCardProps {
  channel: ChannelSummary;
  onSelect: (channelId: string) => void;
}

/**
 * One Studio desk channel card on `/channels` (`REQ-channel-013.S1`, `REQ-channel-027.S2`,
 * `REQ-channel-028`, `REQ-channel-036.S1`, `REQ-channel-037.S1`, D1/D3/D6).
 */
export function ChannelCard({ channel, onSelect }: ChannelCardProps): ReactNode {
  const status = deriveChannelStatus({
    planValid: channel.planValid,
    activity: channel.activity,
  });
  const niche = NICHE_META[channel.niche];

  return (
    <ClickableCard
      component="article"
      data-testid={TID.channelCard}
      className={classes.channelCard}
    >
      <Group align="flex-start" wrap="nowrap" gap="md" miw={0}>
        <Avatar
          size={48}
          radius="md"
          classNames={{ root: classes.avatar, placeholder: classes.avatarPlaceholder }}
          aria-hidden
        >
          {channelInitials(channel.name)}
        </Avatar>

        <Stack gap={4} miw={0} flex={1}>
          {/* The status pill keeps a fixed trailing column: a long name wraps beside it, never pushes it under. */}
          <Group
            justify="space-between"
            align="flex-start"
            wrap="nowrap"
            gap={4}
            miw={0}
            className={classes.titleRow}
          >
            <ClickableCard.Trigger
              fw={650}
              fz="lg"
              miw={{ base: 44, sm: 'auto' }}
              maw="100%"
              className={classes.nameLabel}
              onClick={() => onSelect(channel.id)}
            >
              {channel.name}
            </ClickableCard.Trigger>
            <Box className={classes.statusCell}>
              <EntityStatusBadge status={status} detail={channel.planRefusal} />
            </Box>
          </Group>

          {channel.description ? (
            <ClickableCard.Layer data-testid={TID.channelCardDescription}>
              <FadeClamp label="description" lines={2} c="dimmed">
                {channel.description}
              </FadeClamp>
            </ClickableCard.Layer>
          ) : null}

          <Group gap="md" wrap="wrap" align="center" mt="xs" data-testid={TID.channelCardMeta}>
            <CategoryText icon={niche.icon} gap={6}>
              {niche.label}
            </CategoryText>
          </Group>
        </Stack>
      </Group>
    </ClickableCard>
  );
}
