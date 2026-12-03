import type { ReactNode } from 'react';
import { Avatar, Box, Group, HoverCard, Stack, Text } from '@mantine/core';
import { IconChartLine, IconFlask, type TablerIcon } from '@tabler/icons-react';
import type { ChannelSummary, NicheId } from '@aio/contract';
import { CategoryText } from '../../shared/ui/CategoryText';
import { ClickableCard } from '../../shared/ui/ClickableCard';
import { EntityStatusBadge, deriveChannelStatus } from '../../shared/ui/EntityStatusBadge';
import { plural } from '../../shared/ui/plural';
import { TID } from '../../shared/ui/test-ids';
import classes from './ChannelsListPage.module.css';

const NICHE_META: Record<NicheId, { label: string; icon: TablerIcon }> = {
  finance: { label: 'Finance', icon: IconChartLine },
  custom: { label: 'Custom', icon: IconFlask },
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
 * One Studio desk channel card on `/channels` (`REQ-channel-013.S1`, `REQ-channel-027.S1/S2`,
 * `REQ-channel-028 M3`, `REQ-channel-036.S1`, `REQ-channel-037.S1`).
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
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" miw={0}>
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
            <HoverCard
              width={360}
              shadow="md"
              position="bottom-start"
              classNames={{ dropdown: classes.previewDropdown }}
              events={{ hover: true, focus: true, touch: false }}
              closeOnEscape
              transitionProps={{ duration: 0 }}
              withRoles={false}
            >
              <HoverCard.Target>
                <ClickableCard.Layer data-testid={TID.channelCardDescription}>
                  <Text
                    size="sm"
                    c="dimmed"
                    lineClamp={2}
                    component="span"
                    className={classes.descriptionText}
                  >
                    {channel.description}
                  </Text>
                </ClickableCard.Layer>
              </HoverCard.Target>
              <HoverCard.Dropdown data-testid={TID.channelCardPreview}>
                <Text size="sm" className={classes.previewText}>
                  {channel.description}
                </Text>
              </HoverCard.Dropdown>
            </HoverCard>
          ) : null}

          <Group gap="md" wrap="wrap" align="center" mt="xs" data-testid={TID.channelCardMeta}>
            <CategoryText icon={niche.icon} gap={6}>
              {niche.label}
            </CategoryText>
            <Text size="xs" c="dimmed" className={classes.tabularNums}>
              {plural(channel.outputCount, 'output')}
            </Text>
            <Text size="xs" c="dimmed" className={classes.tabularNums}>
              {channel.ownerGateCount === 0
                ? 'No review pauses'
                : plural(channel.ownerGateCount, 'review pause')}
            </Text>
            <Text size="xs" c="dimmed" className={classes.tabularNums}>
              {plural(channel.fieldCount, 'field')}
            </Text>
          </Group>
        </Stack>
      </Group>
    </ClickableCard>
  );
}
