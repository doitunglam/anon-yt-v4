import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Group, Popover, Text } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { InfoIcon } from '@phosphor-icons/react';
import type { SeriesDetail } from '@aio/contract';
import { StatusPill, TID, UI } from '../../../../shared/ui';
import { seriesStatusPill } from '../../model/seriesDetailModel';
import classes from './SeriesStatus.module.css';

export interface SeriesStatusProps {
  series: SeriesDetail;
}

/**
 * The series' plan status in the profile header (`REQ-series-ui-003`, `RULE-token-forms`).
 *
 * The page's one dot pill: `No plan` for none (never `None`), `Drafting` (its dot breathes while
 * work runs), `Proposed`, `Approved`, `Failed`. A failed plan adds one `(i)` trigger named `About
 * series status` that opens the server's failure reason on click, tap or `Enter` — never on hover —
 * and `Escape` closes it and returns focus to the trigger (`REQ-series-ui-003.S2`, ui-009.S1).
 *
 * The badge is the shared `StatusPill` and this trigger is the shared `EntityStatusBadge` trigger
 * shape; the popover is its own because a series' status word (`Failed`) and its explanation are not
 * the channel's derived status, and the two must not be confused in one control.
 */
export function SeriesStatus({ series }: SeriesStatusProps): ReactNode {
  const pill = seriesStatusPill(series.planStatus);
  const reason = series.planStatus === 'failed' ? (series.failedError ?? '').trim() : '';
  const [opened, setOpened] = useState(false);
  const openedRef = useRef(false);
  openedRef.current = opened;
  const triggerRef = useRef<HTMLButtonElement>(null);

  useHotkeys(
    [
      [
        'Escape',
        () => {
          if (!openedRef.current) return;
          setOpened(false);
          triggerRef.current?.focus({ preventScroll: true });
        },
        { preventDefault: false },
      ],
    ],
    [],
  );

  // A recovered series shows a different status word; its old explanation must not stay open.
  const failed = series.planStatus === 'failed';
  useEffect(() => {
    if (!failed) setOpened(false);
  }, [failed]);

  const statusPill = (
    <StatusPill
      label={pill.label}
      color={pill.color}
      status={pill.status}
      testId={TID.entityStatusBadge}
      pulsing={pill.status === 'drafting'}
    />
  );

  if (reason.length === 0) {
    return statusPill;
  }

  return (
    <Group gap={4} wrap="nowrap" align="center" className={classes.badgeGroup}>
      {statusPill}
      <Popover
        opened={opened}
        onChange={setOpened}
        position="bottom-start"
        withArrow
        shadow="md"
        width={280}
        transitionProps={{ duration: 0 }}
        withRoles={false}
      >
        <Popover.Target>
          <ActionIcon
            ref={triggerRef}
            variant="subtle"
            color="gray"
            mih={{ base: 44, sm: 22 }}
            miw={{ base: 44, sm: 22 }}
            aria-label={UI.seriesStatusInfoButton.name}
            aria-haspopup="dialog"
            aria-expanded={opened ? 'true' : undefined}
            onClick={() => setOpened((current) => !current)}
          >
            <InfoIcon size={16} />
          </ActionIcon>
        </Popover.Target>
        <Popover.Dropdown data-testid={TID.statusRefusalPopover}>
          <Text size="sm">{reason}</Text>
        </Popover.Dropdown>
      </Popover>
    </Group>
  );
}
