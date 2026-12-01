import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Badge, Popover, type BadgeProps } from '@mantine/core';
import styles from './BadgeButton.module.css';

/**
 * A `Badge` that is a real `<button>` (`RULE-hover-feedback`, `RULE-layers`, docs/ui-guide.md §8).
 *
 * Use it whenever a status or count badge opens a `Popover`, toggles a mode or triggers an action;
 * a read-only badge stays a plain `Badge`. The button answers the pointer with `cursor: pointer`,
 * the role colour's own `-light-hover` token as its hover surface (so it flips with the scheme and
 * keeps the badge's role colour), a pressed state, Mantine's stock `:focus-visible` ring, and a
 * 24×24px hit area that becomes a 44px touch target below `sm` (`RULE-responsive`).
 *
 * A badge that opens a structured detail (`popover` in the layer map) gets that `Popover` here: it
 * opens on click/tap, `Escape` closes it from wherever focus is and returns focus to the badge, and
 * the same detail is reachable from the keyboard (`REQ-channel-027` M5).
 */
export interface BadgeButtonPopover {
  /** The structured detail shown on click/tap. */
  content: ReactNode;
  /** `data-testid` of the dropdown, from `shared/ui/test-ids.ts` when a test locates it. */
  dropdownTestId?: string;
}

export interface BadgeButtonProps extends BadgeProps {
  /** Click handler of the underlying `<button>`. */
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  /** `disabled` of the underlying `<button>`. */
  disabled?: boolean;
  /** Registered `data-testid`, from `shared/ui/test-ids.ts` when a test locates it. */
  'data-testid'?: string;
  /** `data-status` of the underlying `<button>`, when the badge shows a state. */
  'data-status'?: string;
  children?: ReactNode;
  /** The detail layer this badge opens on click/tap. */
  popover?: BadgeButtonPopover;
}

export function BadgeButton({
  color = 'gray',
  variant = 'light',
  className,
  style,
  children,
  popover,
  ...badgeProps
}: BadgeButtonProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // The detail is read-only and leaves focus on its trigger, so `Escape` is dismissed here rather
  // than by a focus trap: it closes from the trigger, the dropdown or anywhere else.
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

  const inlineStyle = {
    ...(typeof style === 'object' ? style : {}),
    // `default`/`outline` badges sit on the neutral surface, so they hover on the neutral token;
    // a `light`/`filled` badge hovers on its own role colour's `-light-hover` step.
    '--badge-btn-bg-hover':
      variant === 'default' || variant === 'outline'
        ? 'var(--mantine-color-default-hover)'
        : `var(--mantine-color-${color}-light-hover)`,
  } as unknown as CSSProperties;

  const badge = (
    <Badge
      {...badgeProps}
      component="button"
      type="button"
      tt="none"
      radius="sm"
      color={color}
      variant={variant}
      className={[styles.badge, className].filter(Boolean).join(' ')}
      style={inlineStyle}
      mih={{ base: 44, sm: 'auto' }}
      // The narrowest badge is a single short word (`You`), which lands at 43px on its own; the
      // 44px touch target below `sm` needs the floor on both axes (`RULE-responsive`, B7).
      miw={{ base: 44, sm: 'auto' }}
      {...(popover
        ? { ref: triggerRef, 'aria-haspopup': 'dialog' as const, 'aria-expanded': detailOpen }
        : {})}
      onClick={(event) => {
        badgeProps.onClick?.(event);
        // The detail layer is controlled, so this handler is the only thing that opens it.
        if (popover && !event.defaultPrevented) setDetailOpen((open) => !open);
      }}
    >
      {children}
    </Badge>
  );

  if (!popover) {
    return badge;
  }

  return (
    <Popover
      opened={detailOpen}
      onChange={setDetailOpen}
      position="bottom-start"
      withArrow
      shadow="md"
      width={240}
      // The panel is read-only and small: it appears at once, so the click answers immediately and
      // the layer is never present-but-invisible while a fade runs (ui-checklist E6, C6).
      transitionProps={{ duration: 0 }}
      // The badge keeps its own role and name; the dropdown is a read-only panel, not a dialog.
      withRoles={false}
    >
      <Popover.Target>{badge}</Popover.Target>
      <Popover.Dropdown data-testid={popover.dropdownTestId}>{popover.content}</Popover.Dropdown>
    </Popover>
  );
}
