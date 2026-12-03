import { Card, Group, Skeleton, Stack, Text } from '@mantine/core';
import { TID } from '../../shared/ui/test-ids';

/**
 * The loading state of the detail page: mirrors the three Studio desk bands (profile header,
 * Production plan, Asked for each series and episode) so arriving data causes no layout shift
 * (ui-checklist D2).
 */
export function ChannelDetailSkeleton() {
  return (
    <Stack gap="lg" data-testid={TID.channelDetailLoading}>
      <Text size="sm" c="dimmed">
        Loading channel…
      </Text>
      <Card component="section" p={{ base: 'md', sm: 'lg' }}>
        <Group align="flex-start" wrap="nowrap" gap="md">
          <Skeleton height={72} width={72} radius="lg" />
          <Stack gap="xs" flex={1}>
            <Skeleton height={28} width="45%" />
            <Skeleton height={14} width="35%" />
            <Skeleton height={16} width="70%" />
          </Stack>
        </Group>
      </Card>
      <Card component="section">
        <Stack gap="sm">
          <Skeleton height={22} width="30%" />
          <Skeleton height={16} width="85%" />
          <Skeleton height={16} width="75%" />
          <Skeleton height={16} width="65%" />
        </Stack>
      </Card>
      <Card component="section">
        <Stack gap="sm">
          <Skeleton height={22} width="40%" />
          <Skeleton height={14} width="80%" />
          <Skeleton height={14} width="60%" />
        </Stack>
      </Card>
    </Stack>
  );
}
