import { useRef, useState, type ReactNode } from 'react';
import { Badge, Popover, Stack, Text } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import type { ChannelActivitySummary } from '@aio/contract';
import { BadgeButton } from './BadgeButton';
import { TID } from './test-ids';

/**
 * The derived status of one entity (design.md → Definitions → Channel status, REQ-channel-028).
 *
 * A status is always derived from what the page already read — it is never stored — so the same
 * entity can never report two different states on two surfaces.
 */
export type EntityStatus = 'needs-you' | 'producing' | 'ready' | 'setup';

/** The visible word for each status (`docs/ui-guide.md` §11 status vocabulary). */
export const ENTITY_STATUS_LABELS: Record<EntityStatus, string> = {
  'needs-you': 'Needs you',
  producing: 'Producing',
  ready: 'Ready',
  setup: 'Setup',
};

/**
 * The one status→colour map of the app (palette roles, `docs/ui-guide.md` §2): warning, primary,
 * success, danger. Detail headers and list cards both read this module, so a status can never be
 * one colour on a card and another in a header.
 */
export const ENTITY_STATUS_COLORS: Record<EntityStatus, string> = {
  'needs-you': 'yellow',
  producing: 'blue',
  ready: 'teal',
  setup: 'red',
};

/** What deriving a channel's status needs: its plan validity and its activity summary. */
export interface ChannelStatusSource {
  planValid: boolean;
  activity: ChannelActivitySummary;
}

/**
 * A channel's status in priority order (`design.md` → Definitions): `Needs you`
 * (`waitingCount > 0`) > `Producing` (`activity.producing`) > `Ready` (`planValid`) > `Setup`
 * (`!planValid`). A refused plan is never reported as `Ready` (`REQ-channel-028` M2, N1).
 */
export function deriveChannelStatus(channel: ChannelStatusSource): EntityStatus {
  if (channel.activity.waitingCount > 0) return 'needs-you';
  if (channel.activity.producing) return 'producing';
  if (channel.planValid) return 'ready';
  return 'setup';
}

export interface EntityStatusBadgeProps {
  status: EntityStatus;
  /**
   * The detail the status must not hide — the plan refusal on `Setup` (`REQ-channel-028` M4).
   * With one, hover, keyboard focus and click/tap all open it; without one the badge is plain text.
   */
  detail?: string | null;
}

/**
 * The shared, derived status badge for an entity (`RULE-entity-header`, REQ-channel-028).
 *
 * It always carries its word, so colour is never the only signal (ui-checklist E4). A status with a
 * detail behind it is a `BadgeButton`: hover and keyboard focus open a read-only `Popover`, a
 * click/tap opens it on touch, and `Escape` closes it from anywhere and returns focus to the badge
 * (WCAG 2.2 SC 1.4.13, ui-checklist E6). A status with nothing behind it stays a plain `Badge`.
 */
export function EntityStatusBadge({ status, detail }: EntityStatusBadgeProps): ReactNode {
  const label = ENTITY_STATUS_LABELS[status];
  const color = ENTITY_STATUS_COLORS[status];

  const [opened, setOpened] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hasDetail = typeof detail === 'string' && detail.trim().length > 0;

  // The panel leaves focus on its trigger, so `Escape` is handled here rather than by a focus trap:
  // it closes from the badge, the panel or anywhere else. The handler never swallows the key and
  // never fires from a form control, so an enclosing `Modal` still closes on the same `Escape` once
  // this layer is closed (ui-checklist E1). Focus is already on the badge in the keyboard flow that
  // opened the panel, so closing moves nothing — and a panel opened by hover must not steal focus.
  useHotkeys(
    [
      [
        'Escape',
        () => {
          if (!opened) return;
          setOpened(false);
        },
        { preventDefault: false },
      ],
    ],
    [],
  );

  if (!hasDetail) {
    return (
      <Badge
        variant="light"
        color={color}
        radius="sm"
        tt="none"
        data-testid={TID.entityStatusBadge}
        data-status={status}
      >
        {label}
      </Badge>
    );
  }

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      withArrow
      shadow="md"
      width={260}
      transitionProps={{ duration: 0 }}
      // The badge keeps its own name and role; the panel is read-only text, not a dialog.
      withRoles={false}
    >
      <Popover.Target>
        <BadgeButton
          ref={triggerRef}
          variant="light"
          color={color}
          data-testid={TID.entityStatusBadge}
          data-status={status}
          onMouseEnter={() => setOpened(true)}
          onMouseLeave={() => setOpened(false)}
          onFocus={() => setOpened(true)}
          onBlur={() => setOpened(false)}
          onClick={() => setOpened(true)}
        >
          {label}
        </BadgeButton>
      </Popover.Target>
      <Popover.Dropdown
        data-testid={TID.statusRefusalPopover}
        onMouseEnter={() => setOpened(true)}
        onMouseLeave={() => setOpened(false)}
      >
        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            {label}
          </Text>
          <Text size="sm">{detail}</Text>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
