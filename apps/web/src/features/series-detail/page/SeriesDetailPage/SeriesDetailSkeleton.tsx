import type { ReactNode } from 'react';
import { Alert, Anchor, Skeleton, Stack } from '@mantine/core';

/** The profile header's loading shape: one card, no headings and no actions yet. */
export function SeriesHeaderSkeleton(): ReactNode {
  return <Skeleton height={132} radius="md" />;
}

/** The three section cards' loading shape, in the order the page renders them. */
export function SeriesCardsSkeleton(): ReactNode {
  return (
    <Stack gap="lg">
      <Skeleton height={220} radius="md" />
      <Skeleton height={180} radius="md" />
      <Skeleton height={140} radius="md" />
    </Stack>
  );
}

/** The load failure that is not a missing series: what failed and the server's reason. */
export function SeriesLoadErrorAlert({ reason }: { reason: string }): ReactNode {
  return (
    <Stack gap="md">
      <Alert color="red" variant="light" role="alert">
        {`Could not load series: ${reason}`}
      </Alert>
      <Anchor href="/channels">Back to channels</Anchor>
    </Stack>
  );
}

/**
 * A series that no longer exists is named, never shown as live (`REQ-series-019` M9 pattern,
 * `REQ-series-ui-010.S2`): the page says `Series not found` and offers the way back.
 */
export function SeriesNotFoundAlert(): ReactNode {
  return (
    <Stack gap="md">
      <Alert color="red" variant="light" role="alert">
        Series not found
      </Alert>
      <Anchor href="/channels">Back to channels</Anchor>
    </Stack>
  );
}
