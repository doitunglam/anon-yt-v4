import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Box, Popover, Text, Tooltip } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import type { ChannelActivitySummary } from '@aio/contract';
import { BadgeButton } from '../../primitives/BadgeButton';
import { TID } from '../../lib/test-ids';
import classes from './EntityStatusBadge.module.css';

/**
 * One status panel at a time, and a keyboard blur closes it at once (WCAG 2.2 SC 1.4.13,
 * ui-checklist E6).
 *
 * A pointer keeps its 150 ms grace so it can cross from the badge onto the panel — that grace exists
 * for the pointer and for nothing else. Keyboard focus moves instantly, so a `Tab` from one badge to
 * the next (or into a field) must not leave two panels painted at once, and must not leave this one
 * painted for another 150 ms either: the blur closes it in the same task.
 *
 * The registry also gives the app its single-open invariant, so the state a screenshot, an oracle or
 * a reader sees can never be two refusals floating over the page.
 */
interface StatusPanelHandle {
  /** Closes this panel (and clears its pin), in the same task. */
  close: () => void;
}

let openStatusPanel: StatusPanelHandle | null = null;

/** Makes `panel` the one open status panel, closing the panel that held the place before it. */
function claimStatusPanel(panel: StatusPanelHandle): () => void {
  if (openStatusPanel && openStatusPanel !== panel) {
    openStatusPanel.close();
  }
  openStatusPanel = panel;
  return () => {
    if (openStatusPanel === panel) openStatusPanel = null;
  };
}

/**
 * Closes the open panel the instant a status badge loses focus to anything outside a panel.
 *
 * The listener sits in the capture phase on `document` because `blur` does not bubble; it only acts
 * while a panel is open, so a page with many badges installs listeners that do nothing at rest.
 * Focus that moves inside a status panel keeps it open, which is what a reader selecting the
 * refusal text needs.
 */
function subscribeToKeyboardBlur(): () => void {
  const onBlur = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.dataset.testid !== TID.entityStatusBadge) return;
    if (!openStatusPanel) return;
    const next = (event as FocusEvent).relatedTarget;
    if (
      next instanceof HTMLElement &&
      next.closest(`[data-testid="${TID.statusRefusalPopover}"]`)
    ) {
      return;
    }
    openStatusPanel.close();
  };
  document.addEventListener('blur', onBlur, true);
  return () => document.removeEventListener('blur', onBlur, true);
}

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
  producing: 'cobalt',
  ready: 'teal',
  setup: 'red',
};

/**
 * The consequence tip each status pill carries (`RULE-explain` rung 3, REQ-channel-035). `Setup`
 * explains itself through its refusal detail instead, so it has none here.
 */
export const ENTITY_STATUS_DESCRIPTIONS: Record<EntityStatus, string | null> = {
  'needs-you': 'Work is waiting for your review.',
  producing: 'Production is running on this channel.',
  ready: 'Plan is valid and nothing is running.',
  setup: null,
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

/**
 * The one mark a status pill adds to its word (`RULE-token-forms`, docs/ui-guide.md §12.4): a
 * coloured dot. Only a status uses a dot anywhere in the app, and the word is always present, so
 * colour is never the only signal. `Producing` pulses while work runs; the pulse is decorative and
 * turns off under `prefers-reduced-motion: reduce` (`EntityStatusBadge.module.css`).
 */
function StatusDot({ status }: { status: EntityStatus }) {
  const color = ENTITY_STATUS_COLORS[status];
  return (
    <Box
      component="span"
      aria-hidden
      w={8}
      h={8}
      bdrs="50%"
      bg={`var(--mantine-color-${color}-6)`}
      className={`${classes.dot} ${status === 'producing' ? classes.pulse : ''}`}
      data-status-dot={status}
    />
  );
}

/**
 * The layer opens and closes on the same 150 ms a stock `HoverCard` uses, so a pointer crossing the
 * arrow toward the panel never loses it, and a pointer merely passing over the badge does not open
 * it (`docs/ui-guide.md` §9 layer map).
 */
const OPEN_DELAY = 150;
const CLOSE_DELAY = 150;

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
 * detail behind it is a `BadgeButton`: the panel is a `Popover` that opens after a short hover delay,
 * stays open while the pointer travels onto it (the panel reopens the layer on hover), and opens on
 * keyboard focus and on click/tap. A click or tap **pins** it open, so the page's scroll-under-touch
 * gesture can no longer dismiss it the way the old raw `mouseleave` handler did; `Escape` and a
 * press outside close it and return the badge to hover behaviour (WCAG 2.2 SC 1.4.13, ui-checklist
 * E6).
 *
 * Only mouse pointers drive the hover timers: a touch pointer's synthetic enter/leave pair is
 * ignored, so a tap pins the panel instead of opening and immediately dismissing it. A status with
 * nothing behind it stays a plain `Badge`.
 */
export function EntityStatusBadge({ status, detail }: EntityStatusBadgeProps): ReactNode {
  const label = ENTITY_STATUS_LABELS[status];

  const [opened, setOpened] = useState(false);
  const openedRef = useRef(false);
  openedRef.current = opened;
  const pinnedRef = useRef(false);
  const pointerOverRef = useRef(false);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);

  const hasDetail = typeof detail === 'string' && detail.trim().length > 0;

  useEffect(
    () => () => {
      window.clearTimeout(openTimer.current);
      window.clearTimeout(closeTimer.current);
    },
    [],
  );

  const clearTimers = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
  };

  /** Opens at once, cancelling whichever timer was about to run (`focus`, `click`, `Escape`). */
  const openNow = () => {
    clearTimers();
    setOpened(true);
  };

  const scheduleOpen = () => {
    clearTimers();
    openTimer.current = window.setTimeout(() => setOpened(true), OPEN_DELAY);
  };

  /** Closes after the shared delay, unless the click/tap pinned the layer open. */
  const scheduleClose = () => {
    clearTimers();
    closeTimer.current = window.setTimeout(() => {
      if (!pinnedRef.current) {
        setOpened(false);
      }
    }, CLOSE_DELAY);
  };

  const pin = () => {
    pinnedRef.current = true;
    openNow();
  };

  const unpin = () => {
    pinnedRef.current = false;
  };

  // The panel leaves focus on its trigger, so `Escape` is handled here rather than by a focus trap:
  // it closes from the badge, the panel or anywhere else. The handler never swallows the key and
  // never fires from a form control, so an enclosing `Modal` still closes on the same `Escape` once
  // this layer is closed (ui-checklist E1). Focus is already on the badge in the keyboard flow that
  // opened the panel, so closing moves nothing — and a panel opened by hover must not steal focus.
  // A keyboard blur leaves for another control, so the panel closes in the same task instead of
  // lingering over the next stop (`subscribeToKeyboardBlur`, above); the pointer's own 150 ms grace
  // is unchanged, because crossing from the badge onto the panel never blurs the badge.
  useEffect(() => subscribeToKeyboardBlur(), []);

  // One status panel at a time: opening this one closes whichever held the place before it, so the
  // page can never show two refusals at once.
  useEffect(() => {
    if (!opened) return undefined;
    return claimStatusPanel({
      close: () => {
        clearTimers();
        unpin();
        setOpened(false);
      },
    });
  }, [opened]);

  useHotkeys(
    [
      [
        'Escape',
        () => {
          if (!openedRef.current) return;
          clearTimers();
          unpin();
          setOpened(false);
        },
        { preventDefault: false },
      ],
    ],
    [],
  );

  if (!hasDetail) {
    const description = ENTITY_STATUS_DESCRIPTIONS[status];
    const pill = (
      <Badge
        variant="light"
        color="gray"
        radius="xl"
        size="lg"
        tt="none"
        tabIndex={description ? 0 : undefined}
        leftSection={<StatusDot status={status} />}
        data-testid={TID.entityStatusBadge}
        data-status={status}
      >
        {label}
      </Badge>
    );

    if (!description) {
      return pill;
    }

    return (
      <Tooltip
        label={description}
        position="top"
        withArrow
        openDelay={350}
        multiline
        maw={280}
        transitionProps={{ duration: 0 }}
        events={{ hover: true, focus: true, touch: true }}
      >
        {pill}
      </Tooltip>
    );
  }

  /** Hover handling shared by the badge and its panel, so the pointer can cross between them. */
  const hoverProps = {
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType !== 'mouse') return;
      pointerOverRef.current = true;
      if (opened) {
        clearTimers();
        return;
      }
      scheduleOpen();
    },
    onPointerLeave: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType !== 'mouse') return;
      pointerOverRef.current = false;
      scheduleClose();
    },
  };

  return (
    <Popover
      opened={opened}
      onChange={(next) => {
        setOpened(next);
        if (!next) unpin();
      }}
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
          variant="light"
          color="gray"
          radius="xl"
          size="lg"
          leftSection={<StatusDot status={status} />}
          data-testid={TID.entityStatusBadge}
          data-status={status}
          {...hoverProps}
          // Keyboard focus opens at once; the delayed hover never delays a `Tab`.
          onFocus={openNow}
          onBlur={() => {
            // Keyboard focus leaving closes the layer; a pointer that is still on the badge or its
            // panel keeps it open until it leaves.
            if (!pinnedRef.current && !pointerOverRef.current) scheduleClose();
          }}
          onClick={pin}
        >
          {label}
        </BadgeButton>
      </Popover.Target>
      <Popover.Dropdown
        data-testid={TID.statusRefusalPopover}
        {...hoverProps}
        // A press inside the panel (selecting the refusal text) must not count as an outside press.
        onClick={(event) => event.stopPropagation()}
      >
        <Text size="sm">{detail}</Text>
      </Popover.Dropdown>
    </Popover>
  );
}
