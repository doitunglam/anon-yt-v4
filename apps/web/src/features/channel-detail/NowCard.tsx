import { Card, Stack, Text, Title } from '@mantine/core';
import type { ChannelActivitySummary } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { plural } from './channelDetailLabels';

export interface NowCardProps {
  activity: ChannelActivitySummary;
}

/**
 * Card 2 of the detail page (design.md → Frontend): what the channel is doing right now.
 *
 * Stage 1 has no production chains, so an idle channel says `Nothing in production`; a producing
 * one carries its active and waiting counts.
 */
export function NowCard({ activity }: NowCardProps) {
  return (
    <Card component="section" data-testid={TID.sectionCard}>
      <Stack gap="xs">
        <Title order={2} size="h4">
          {UI.nowSectionHeading.name}
        </Title>
        <Text size="sm" data-testid={TID.nowStatusText}>
          {activity.producing
            ? `Producing ${plural(activity.activeItemsCount, 'active item')} (${activity.waitingCount} waiting for review)`
            : 'Nothing in production'}
        </Text>
      </Stack>
    </Card>
  );
}
