import type { ReactNode } from 'react';
import { Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import type { ChannelActivitySummary } from '@aio/contract';
import { TID } from '../../shared/ui/test-ids';
import styles from './channelDetail.module.css';
import { plural } from './channelDetailLabels';

export interface ActivityZoneProps {
  activity: ChannelActivitySummary;
  /** The in-page anchor of the Review Map, where the owner's waiting work is reviewed. */
  reviewMapHref?: string;
}

/** The default anchor of the Review Map card on the detail page. */
export const REVIEW_MAP_ANCHOR = 'outputs-review-map';

/** True when the channel has live or waiting work to report (`REQ-channel-029` M1). */
function isLive(activity: ChannelActivitySummary): boolean {
  return activity.producing || activity.waitingCount > 0;
}

/**
 * The activity zone of an entity detail page (`RULE-activity-zone`, REQ-channel-029).
 *
 * It sits directly under `EntityHeader` and answers one question: what is happening right now, and
 * what does the owner do about it. Each line names the work (the task), the step it sits on, and the
 * one action that moves it on — `Review` for the items waiting on the owner, `Follow` for the work
 * the agent is running. Both lead to the Review Map, where each gated output is approved.
 *
 * It renders **nothing at all** when the channel is idle: no card, no `"Nothing in production"`
 * placeholder (`REQ-channel-029` M2, N1). An absent zone is the true statement, and an empty card
 * would push the summary cards off the first viewport.
 */
export function ActivityZone({
  activity,
  reviewMapHref = `#${REVIEW_MAP_ANCHOR}`,
}: ActivityZoneProps): ReactNode {
  if (!isLive(activity)) return null;

  const waiting = activity.waitingCount;
  const running = activity.activeItemsCount;

  return (
    <Card component="section" data-testid={TID.activityZone}>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Group gap="sm" align="center" wrap="wrap" miw={0}>
            <Title order={2} size="h4">
              Now
            </Title>
            <Badge variant="light" color={waiting > 0 ? 'yellow' : 'blue'} radius="sm" tt="none">
              {waiting > 0 ? 'Needs you' : 'Producing'}
            </Badge>
          </Group>
        </Group>

        <Stack gap="md">
          {waiting > 0 ? (
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Stack gap={2} miw={0}>
                <Text size="sm" fw={500}>
                  Episode production
                </Text>
                <Text size="xs" c="dimmed" className={styles.tabularNums}>
                  {`Review · ${plural(waiting, 'item')} waiting`}
                </Text>
              </Stack>
              <Button
                component="a"
                href={reviewMapHref}
                variant="light"
                mih={{ base: 44, sm: 'auto' }}
              >
                Review
              </Button>
            </Group>
          ) : null}

          {running > 0 ? (
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Stack gap={2} miw={0}>
                <Text size="sm" fw={500}>
                  Episode production
                </Text>
                <Text size="xs" c="dimmed" className={styles.tabularNums}>
                  {`Assembly · ${plural(running, 'active item')}`}
                </Text>
              </Stack>
              <Button
                component="a"
                href={reviewMapHref}
                variant="default"
                mih={{ base: 44, sm: 'auto' }}
              >
                Follow
              </Button>
            </Group>
          ) : null}
        </Stack>
      </Stack>
    </Card>
  );
}
