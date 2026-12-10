import type { ReactNode } from 'react';
import { Button, Card, Group, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { HandPalmIcon, FilmSlateIcon } from '@phosphor-icons/react';
import type { ChannelActivitySummary } from '@aio/contract';
import { TID } from '../../../../shared/ui';
import styles from './ActivityZone.module.css';
import { plural } from '../../model/channelDetailLabels';

export interface ActivityZoneProps {
  activity: ChannelActivitySummary;
  /** The in-page anchor of the Production plan card, where waiting work is reviewed. */
  reviewMapHref?: string;
}

/** The anchor of the Production plan card on the detail page (`REQ-channel-029`). */
export const REVIEW_MAP_ANCHOR = 'production-plan';

/** True when the channel has live or waiting work to report (`REQ-channel-029` M1). */
function isLive(activity: ChannelActivitySummary): boolean {
  return activity.producing || activity.waitingCount > 0;
}

/**
 * The activity zone of an entity detail page (`RULE-activity-zone`, REQ-channel-029).
 *
 * Sits directly under `EntityHeader` when production work is running or waiting, linking to
 * `#production-plan`. Omitted completely from the DOM when idle (`REQ-channel-029` M2, N1).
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
        <Group gap="xs" align="center" wrap="nowrap" miw={0}>
          <ThemeIcon
            size={28}
            radius="sm"
            variant="light"
            color={waiting > 0 ? 'yellow' : 'cobalt'}
            aria-hidden="true"
          >
            {waiting > 0 ? <HandPalmIcon size={16} /> : <FilmSlateIcon size={16} />}
          </ThemeIcon>
          <Title order={2}>Now</Title>
        </Group>

        <Stack gap="md">
          {waiting > 0 ? (
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Stack gap={2} miw={0}>
                <Text size="sm" fw={600}>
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
                color="cobalt"
                mih={{ base: 44, sm: 'auto' }}
              >
                Review
              </Button>
            </Group>
          ) : null}

          {running > 0 ? (
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Stack gap={2} miw={0}>
                <Text size="sm" fw={600}>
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
