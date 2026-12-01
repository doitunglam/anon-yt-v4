import { Badge, Card, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import type { ChannelSummary } from '@aio/contract';
import { TID } from '../../shared/ui/test-ids';
import classes from './ChannelsListPage.module.css';

export interface ChannelCardProps {
  channel: ChannelSummary;
  onSelect: (channelId: string) => void;
}

/**
 * One channel's summary card on `/channels` (REQ-channel-013.S1).
 *
 * The card leads with the owner's way in — the channel name button — and trails with the facts
 * that decide what to do next: niche, plan readiness (never `Ready` when the plan is refused,
 * REQ-channel-013.N1) and whether production is waiting for the owner. The meta row is one
 * identity (`TID.channelCardMeta`) so a reader takes the four counts as one run.
 */
export function ChannelCard({ channel, onSelect }: ChannelCardProps): React.ReactNode {
  const readiness = channel.planValid ? 'Ready' : (channel.planRefusal ?? 'Incomplete');

  return (
    <Card component="article" data-testid={TID.channelCard}>
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
          <UnstyledButton
            fw={600}
            miw={0}
            mih={{ base: 44, sm: 'auto' }}
            className={classes.nameLabel}
            onClick={() => onSelect(channel.id)}
          >
            {channel.name}
          </UnstyledButton>
          <Group gap={6} wrap="wrap">
            <Badge variant="light" color="gray" tt="none">
              {channel.niche}
            </Badge>
            <Badge variant="light" color={channel.planValid ? 'teal' : 'red'} tt="none">
              {readiness}
            </Badge>
            <Badge variant="light" color={channel.activity.producing ? 'blue' : 'gray'} tt="none">
              {channel.activity.producing
                ? `Producing (${channel.activity.waitingCount} waiting)`
                : 'Idle'}
            </Badge>
          </Group>
        </Group>

        {channel.description ? (
          <Text size="sm" lineClamp={2}>
            {channel.description}
          </Text>
        ) : null}

        <Group gap="md" wrap="wrap" data-testid={TID.channelCardMeta}>
          <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {channel.outputCount} outputs
          </Text>
          <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {channel.fullVibe
              ? 'Full vibe'
              : `${channel.ownerGateCount} owner gate${channel.ownerGateCount === 1 ? '' : 's'}`}
          </Text>
          <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {channel.fieldCount} field{channel.fieldCount === 1 ? '' : 's'}
          </Text>
          <Text size="xs" c="dimmed">
            {channel.language}
          </Text>
        </Group>
      </Stack>
    </Card>
  );
}
