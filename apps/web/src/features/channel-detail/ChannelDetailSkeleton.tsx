import { Card, Skeleton, Stack, Text } from '@mantine/core';
import { TID } from '../../shared/ui/test-ids';

/**
 * The loading state of the detail page: the shape of the summary cards, so the data arriving causes
 * no layout shift (ui-checklist D2). The page names what it is loading while the read is in flight.
 */
export function ChannelDetailSkeleton() {
  return (
    <Stack gap="md" data-testid={TID.channelDetailLoading}>
      <Text size="sm" c="dimmed">
        Loading channel…
      </Text>
      <Card component="section">
        <Stack gap="xs">
          <Skeleton height={28} width="45%" />
          <Skeleton height={14} width="25%" />
        </Stack>
      </Card>
      {[0, 1, 2].map((row) => (
        <Card component="section" key={row}>
          <Stack gap="xs">
            <Skeleton height={20} width="35%" />
            <Skeleton height={14} width="80%" />
            <Skeleton height={14} width="60%" />
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}
