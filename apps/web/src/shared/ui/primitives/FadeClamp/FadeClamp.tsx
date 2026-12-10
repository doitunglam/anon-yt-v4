import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  Box,
  Button,
  Spoiler,
  Text,
  factory,
  useProps,
  useStyles,
  type BoxProps,
  type ElementProps,
  type Factory,
  type MantineSize,
  type StylesApiProps,
} from '@mantine/core';
import { useUncontrolled } from '@mantine/hooks';
import classes from './FadeClamp.module.css';

export type FadeClampStylesNames = 'root' | 'content' | 'control';
export type FadeClampMode = 'text' | 'list';

export interface FadeClampProps
  extends BoxProps, StylesApiProps<FadeClampFactory>, ElementProps<'div'> {
  /** Accessible subject name used in `Show all <label>` / `Show less <label>` (`UI.fadeClampExpand`). */
  label: string;
  /** Clamping mode: `text` clamps to `lines`; `list` bounds height with `maxHeight` via `Spoiler`. @default 'text' */
  mode?: FadeClampMode;
  /** Number of visible lines in `text` mode before fading. @default 2 */
  lines?: number;
  /** Maximum height in px in `list` mode before fading. @default 180 */
  maxHeight?: number;
  /** Text size in `text` mode. @default 'sm' */
  size?: MantineSize;
  /** Text colour in `text` mode. */
  c?: string;
  /** Controlled expanded state. */
  expanded?: boolean;
  /** Initial expanded state when uncontrolled. */
  defaultExpanded?: boolean;
  /** Called when expanded state changes. */
  onExpandedChange?: (expanded: boolean) => void;
  children: ReactNode;
}

export type FadeClampFactory = Factory<{
  props: FadeClampProps;
  ref: HTMLDivElement;
  stylesNames: FadeClampStylesNames;
}>;

const defaultProps = {
  mode: 'text',
  lines: 2,
  maxHeight: 180,
  size: 'sm',
} satisfies Partial<FadeClampProps>;

/**
 * Diminishing-bottom clamp for overflowing text and bounded lists/modal bodies (D3).
 *
 * - `text` mode clamps to `lines` with a bottom fade-out when overflowing; clicking or pressing
 *   Enter on the clamped text expands to the full value, and `Show less <label>` collapses it.
 * - `list` mode wraps Mantine `Spoiler` with `transitionDuration={0}` and a bottom fade-out,
 *   toggling via `Show all` / `Show less` (`Show all <label>` / `Show less <label>`).
 * - Never renders an inner scrollbar and never opens a layer on hover (D1/D3).
 */
export const FadeClamp = factory<FadeClampFactory>((_props) => {
  const props = useProps('FadeClamp', defaultProps, _props);
  const {
    label,
    mode,
    lines,
    maxHeight,
    size,
    c,
    expanded,
    defaultExpanded,
    onExpandedChange,
    children,
    classNames,
    className,
    style,
    styles,
    unstyled,
    vars,
    attributes,
    ref,
    ...others
  } = props;

  const getStyles = useStyles<FadeClampFactory>({
    name: 'FadeClamp',
    classes,
    props,
    className,
    style,
    classNames,
    styles,
    unstyled,
    vars,
    attributes,
    rootSelector: 'root',
  });

  const [isExpanded, setExpanded] = useUncontrolled({
    value: expanded,
    defaultValue: defaultExpanded,
    finalValue: false,
    onChange: onExpandedChange,
  });

  const textRef = useRef<HTMLSpanElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    if (mode !== 'text') return undefined;
    const el = textRef.current;
    if (!el) return undefined;

    const check = () => {
      if (isExpanded) return;
      setOverflowing(el.scrollHeight > el.clientHeight + 1);
    };

    check();
    // A webfont can change the hidden scroll height without changing the clamped box size,
    // so ResizeObserver alone cannot detect a changed overflow decision.
    const fonts = document.fonts;
    fonts?.addEventListener?.('loadingdone', check);
    let active = true;
    void fonts?.ready?.then(() => {
      if (active) check();
    });
    const rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(check) : 0;
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        active = false;
        fonts?.removeEventListener?.('loadingdone', check);
        if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      };
    }
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => {
      active = false;
      fonts?.removeEventListener?.('loadingdone', check);
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [mode, isExpanded, lines, children]);

  const showLabel = `Show all ${label}`;
  const hideLabel = `Show less ${label}`;

  if (mode === 'list') {
    return (
      <Box {...getStyles('root')} ref={ref} {...others}>
        <Spoiler
          maxHeight={maxHeight}
          expanded={isExpanded}
          onExpandedChange={setExpanded}
          showLabel="Show all"
          hideLabel="Show less"
          showAriaLabel={showLabel}
          hideAriaLabel={hideLabel}
          transitionDuration={0}
          classNames={{
            root: classes.spoilerRoot,
            content: `${classes.content}${!isExpanded ? ` ${classes.clamped}` : ''}`,
            control: classes.control,
          }}
        >
          {children}
        </Spoiler>
      </Box>
    );
  }

  const clamped = overflowing && !isExpanded;
  const textNode = (
    <Text
      ref={textRef}
      component="span"
      size={size}
      c={c}
      lineClamp={isExpanded ? undefined : lines}
      {...getStyles('content', {
        className: clamped ? classes.clamped : undefined,
      })}
    >
      {children}
    </Text>
  );

  return (
    <Box {...getStyles('root')} ref={ref} data-clamped={clamped ? 'true' : undefined} {...others}>
      {textNode}

      {clamped ? (
        <Button
          type="button"
          variant="subtle"
          size="compact-xs"
          {...getStyles('control')}
          aria-label={showLabel}
          aria-expanded={false}
          onClick={() => setExpanded(true)}
        >
          Show all
        </Button>
      ) : null}

      {overflowing && isExpanded ? (
        <Button
          type="button"
          variant="subtle"
          size="compact-xs"
          {...getStyles('control')}
          aria-label={hideLabel}
          aria-expanded={true}
          onClick={() => setExpanded(false)}
        >
          Show less
        </Button>
      ) : null}
    </Box>
  );
});

FadeClamp.displayName = 'FadeClamp';
FadeClamp.classes = classes;
