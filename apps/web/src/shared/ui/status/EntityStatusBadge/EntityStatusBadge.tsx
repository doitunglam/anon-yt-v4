import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Badge, Group, Popover, Text } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { IconInfoCircle } from '@tabler/icons-react';
import type { ChannelActivitySummary } from '@aio/contract';
import { TID, UI } from '../../lib/test-ids';
import { STATUS_PILL_PROPS, StatusDot } from '../StatusPill';
import classes from './EntityStatusBadge.module.css';

interface StatusPanelHandle {
  close: () => void;
}

let openStatusPanel: StatusPanelHandle | null = null;

function claimStatusPanel(panel: StatusPanelHandle): () => void {
  if (openStatusPanel && openStatusPanel !== panel) {
    openStatusPanel.close();
  }
  openStatusPanel = panel;
  return () => {
    if (openStatusPanel === panel) openStatusPanel = null;
  };
}

export type EntityStatus = 'needs-you' | 'producing' | 'ready' | 'setup';

export const ENTITY_STATUS_LABELS: Record<EntityStatus, string> = {
  'needs-you': 'Needs you',
  producing: 'Producing',
  ready: 'Ready',
  setup: 'Setup',
};

export const ENTITY_STATUS_COLORS: Record<EntityStatus, string> = {
  'needs-you': 'yellow',
  producing: 'cobalt',
  ready: 'teal',
  setup: 'red',
};

export const ENTITY_STATUS_DESCRIPTIONS: Record<EntityStatus, string | null> = {
  'needs-you': 'Work is waiting for your review.',
  producing: 'Production is running on this channel.',
  ready: 'Plan is valid and nothing is running.',
  setup: null,
};

export interface ChannelStatusSource {
  planValid: boolean;
  activity: ChannelActivitySummary;
}

export function deriveChannelStatus(channel: ChannelStatusSource): EntityStatus {
  if (channel.activity.waitingCount > 0) return 'needs-you';
  if (channel.activity.producing) return 'producing';
  if (channel.planValid) return 'ready';
  return 'setup';
}

export interface EntityStatusBadgeProps {
  status: EntityStatus;
  /** The plan refusal on `Setup` (`REQ-channel-028` M4); revealed only via the `(i)` button. */
  detail?: string | null;
}

/**
 * The shared, derived status badge for an entity (`RULE-entity-header`, REQ-channel-028, D1).
 *
 * Renders the dot-form status pill. When `detail` is present (e.g. `Setup` plan refusal), an `(i)`
 * trigger (`UI.statusRefusalInfoButton`) beside the pill opens `TID.statusRefusalPopover` only on
 * deliberate click/tap/Enter — never on hover or focus.
 */
export function EntityStatusBadge({ status, detail }: EntityStatusBadgeProps): ReactNode {
  const label = ENTITY_STATUS_LABELS[status];
  const [opened, setOpened] = useState(false);
  const openedRef = useRef(false);
  openedRef.current = opened;
  const triggerRef = useRef<HTMLButtonElement>(null);

  const hasDetail = typeof detail === 'string' && detail.trim().length > 0;

  useEffect(() => {
    if (!opened) return undefined;
    return claimStatusPanel({
      close: () => setOpened(false),
    });
  }, [opened]);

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

  const pill = (
    <Badge
      {...STATUS_PILL_PROPS}
      tt="none"
      radius="sm"
      className={classes.badge}
      leftSection={
        <StatusDot
          status={status}
          color={ENTITY_STATUS_COLORS[status]}
          pulsing={status === 'producing'}
        />
      }
      data-testid={TID.entityStatusBadge}
      data-status={status}
    >
      {label}
    </Badge>
  );

  if (!hasDetail) {
    return pill;
  }

  return (
    <Group gap={4} wrap="nowrap" align="center">
      {pill}
      <Popover
        opened={opened}
        onChange={setOpened}
        position="bottom-start"
        withArrow
        shadow="md"
        width={260}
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
            className={classes.infoButton}
            aria-label={UI.statusRefusalInfoButton.name}
            aria-haspopup="dialog"
            aria-expanded={opened ? 'true' : undefined}
            onClick={(event) => {
              event.stopPropagation();
              setOpened((current) => !current);
            }}
          >
            <IconInfoCircle size={16} stroke={1.75} />
          </ActionIcon>
        </Popover.Target>
        <Popover.Dropdown
          data-testid={TID.statusRefusalPopover}
          onClick={(event) => event.stopPropagation()}
        >
          <Text size="sm">{detail}</Text>
        </Popover.Dropdown>
      </Popover>
    </Group>
  );
}
