import type { ReactNode } from 'react';
import { Alert, Anchor, Skeleton, Stack, Text } from '@mantine/core';
import { TID, UI } from '../../../../shared/ui';

/** The profile header's loading shape: one card, no heading, no status and no action yet. */
export function MoveHeaderSkeleton(): ReactNode {
  return <Skeleton height={168} radius="md" />;
}

/** The section cards' loading shape, in the order the page renders them. */
export function MoveCardsSkeleton(): ReactNode {
  return (
    <Stack gap="lg">
      <Skeleton height={260} radius="md" />
      <Skeleton height={200} radius="md" />
      <Skeleton height={160} radius="md" />
    </Stack>
  );
}

/** A move that does not exist is named, with the way back to the library (`REQ-playbook-ui-010.M2`). */
export function MoveNotFoundAlert(): ReactNode {
  return (
    <Alert
      color="red"
      variant="light"
      role="alert"
      title="Move not found"
      data-testid={TID.playbookNotFoundAlert}
    >
      <Anchor href="/playbook" size="sm">
        {UI.backToPlaybookLink.name}
      </Anchor>
    </Alert>
  );
}

/** A load failure that is not a missing move: what failed and the server's reason. */
export function MoveLoadErrorAlert({ reason }: { reason: string }): ReactNode {
  return (
    <Alert
      color="red"
      variant="light"
      role="alert"
      title="Could not load move"
      data-testid={TID.playbookLoadErrorAlert}
    >
      <Text size="sm">{reason}</Text>
    </Alert>
  );
}
