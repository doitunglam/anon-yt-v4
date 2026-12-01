import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Popover, Tooltip, type ActionIconProps } from '@mantine/core';
import styles from './IconAction.module.css';

/**
 * One icon-only action (`RULE-hover-feedback`, `RULE-layers`, docs/ui-guide.md §8).
 *
 * Mantine's `ActionIcon` already paints a token-backed hover surface, a pressed state and the stock
 * `:focus-visible` ring; this wrapper adds what an icon alone cannot carry:
 *
 * - a `Tooltip` naming the action on pointer hover AND on keyboard focus, which stays open while
 *   the pointer is over it and closes on `Escape` (WCAG 2.2 SC 1.4.13). The label is the
 *   `aria-label` too, so the visible and the accessible name can never drift apart;
 * - a 44×44px touch target below `sm` (`RULE-responsive`, ui-checklist B7).
 *
 * An action that opens a structured detail (the layer map's `Popover`) passes `popover` instead of
 * `onClick`: one trigger shows its label on hover and its detail on click/tap. The detail is
 * read-only, so focus stays on the trigger; `Escape` closes it from wherever focus is and returns
 * focus to the trigger (`REQ-channel-027` M5). That layer is controlled here, so the trigger is the
 * only thing that opens it and the label layer steps aside while it is open.
 */
export interface IconActionPopover {
  /** The structured detail shown on click/tap. */
  content: ReactNode;
  /** `data-testid` of the dropdown, from `shared/ui/test-ids.ts` when a test locates it. */
  dropdownTestId?: string;
}

export interface IconActionProps extends Omit<ActionIconProps, 'children' | 'aria-label'> {
  /** The action's name: the `Tooltip` label and the `ActionIcon` `aria-label`. */
  label: string;
  children: ReactNode;
  /** The action the button performs. Omitted when it opens `popover` instead. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** The detail layer this action opens on click/tap. */
  popover?: IconActionPopover;
}

export function IconAction({ label, children, popover, onClick, ...actionProps }: IconActionProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // The detail keeps focus on its trigger, so `Escape` is dismissed here rather than by a focus
  // trap: it closes from the trigger, the dropdown or anywhere else, and focus goes back.
  useEffect(() => {
    if (!detailOpen) return undefined;
    const dismiss = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setDetailOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [detailOpen]);

  const button = (
    <ActionIcon
      {...actionProps}
      ref={triggerRef}
      aria-label={label}
      aria-haspopup={popover ? 'dialog' : undefined}
      aria-expanded={popover ? detailOpen : undefined}
      className={[styles.action, actionProps.className].filter(Boolean).join(' ')}
      mih={{ base: 44, sm: 'auto' }}
      miw={{ base: 44, sm: 'auto' }}
      onClick={(event) => {
        if (popover) {
          // The detail layer is controlled, so this trigger is the only thing that opens it.
          setDetailOpen((open) => !open);
          return;
        }
        onClick?.(event);
      }}
    >
      {children}
    </ActionIcon>
  );

  const labelled = (
    <Tooltip
      label={label}
      position="top"
      withArrow
      openDelay={300}
      interactive
      transitionProps={{ duration: 0 }}
      disabled={detailOpen}
      events={{ hover: true, focus: true, touch: false }}
    >
      {button}
    </Tooltip>
  );

  if (!popover) {
    return labelled;
  }

  return (
    <Popover
      opened={detailOpen}
      onChange={setDetailOpen}
      position="bottom-end"
      withArrow
      shadow="md"
      width={280}
      // The panel is read-only and small: it appears at once, so the click answers immediately and
      // the layer is never present-but-invisible while a fade runs (ui-checklist E6, C6).
      transitionProps={{ duration: 0 }}
      // The trigger keeps its own role and name; the dropdown is a read-only panel, not a dialog.
      withRoles={false}
    >
      <Popover.Target>{labelled}</Popover.Target>
      <Popover.Dropdown data-testid={popover.dropdownTestId}>{popover.content}</Popover.Dropdown>
    </Popover>
  );
}
