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

interface FadeClampDiagEntry {
  t: number;
  id: number;
  trigger: string;
  text: string;
  lines: number;
  natH: number;
  natW: number;
  natRectH: number;
  natRectW: number;
  clH: number;
  clW: number;
  clRectH: number;
  clRectW: number;
  elSH: number;
  elCH: number;
  elCW: number;
  rootW: number;
  lh: string;
  fs: string;
  natDisp: string;
  clDisp: string;
  clLC: string;
  fonts: string;
  loadedFonts: number;
  bodyClass: string;
  innerW: number;
  overflowing: boolean;
}

const MAX_DIAG_LOG = 300;
let nextDiagId = 1;

function recordFadeClampDiag(entry: FadeClampDiagEntry): void {
  const host = globalThis as typeof globalThis & { __fadeClampLog?: FadeClampDiagEntry[] };
  const log = (host.__fadeClampLog ??= []);
  if (log.length >= MAX_DIAG_LOG) log.shift();
  log.push(entry);
}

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
  const naturalRef = useRef<HTMLSpanElement | null>(null);
  const clampedRef = useRef<HTMLSpanElement | null>(null);
  const diagIdRef = useRef<number | null>(null);
  if (diagIdRef.current === null) diagIdRef.current = nextDiagId++;
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    if (mode !== 'text') return undefined;
    const el = textRef.current;
    const natural = naturalRef.current;
    const clamp = clampedRef.current;
    if (!el || !natural || !clamp) return undefined;
    const diagId = diagIdRef.current ?? 0;

    const check = (trigger: string) => {
      const natH = natural.clientHeight;
      const clH = clamp.clientHeight;
      const next = natH > clH + 1;
      const natRect = natural.getBoundingClientRect();
      const clRect = clamp.getBoundingClientRect();
      const rootEl = el.parentElement;
      const natStyle = getComputedStyle(natural);
      const clStyle = getComputedStyle(clamp);
      const fontSet = document.fonts;
      let loadedFonts = 0;
      if (fontSet && typeof fontSet.forEach === 'function') {
        fontSet.forEach((face) => {
          if (face.status === 'loaded') loadedFonts++;
        });
      }
      recordFadeClampDiag({
        t: Math.round(performance.now() * 10) / 10,
        id: diagId,
        trigger,
        text: (el.textContent ?? '').slice(0, 30),
        lines,
        natH,
        natW: natural.clientWidth,
        natRectH: Math.round(natRect.height * 100) / 100,
        natRectW: Math.round(natRect.width * 100) / 100,
        clH,
        clW: clamp.clientWidth,
        clRectH: Math.round(clRect.height * 100) / 100,
        clRectW: Math.round(clRect.width * 100) / 100,
        elSH: el.scrollHeight,
        elCH: el.clientHeight,
        elCW: el.clientWidth,
        rootW: rootEl ? Math.round(rootEl.getBoundingClientRect().width * 100) / 100 : -1,
        lh: natStyle.lineHeight,
        fs: natStyle.fontSize,
        natDisp: natStyle.display,
        clDisp: clStyle.display,
        clLC: clStyle.webkitLineClamp,
        fonts: fontSet?.status ?? 'none',
        loadedFonts,
        bodyClass: document.body?.className ?? '',
        innerW: window.innerWidth,
        overflowing: next,
      });
      setOverflowing(next);
    };

    const sync = (trigger: string) => {
      const child = el.children.length === 1 ? el.firstElementChild : null;
      const parentStyle = getComputedStyle(el);
      const computed = child ? getComputedStyle(child) : parentStyle;
      for (const mirror of [natural, clamp]) {
        mirror.dataset.mirror = el.textContent ?? '';
        mirror.style.fontFamily = parentStyle.fontFamily;
        mirror.style.lineHeight = parentStyle.lineHeight;
        mirror.style.fontWeight = computed.fontWeight;
        mirror.style.fontSize = computed.fontSize;
        mirror.style.letterSpacing = computed.letterSpacing;
      }
      check(trigger);
    };
    sync('mount');
    const onMutation = () => sync('mutation');
    const onFontsDone = () => sync('fonts-loadingdone');
    const onResize = () => check('resize-observer');
    const mutations = new MutationObserver(onMutation);
    mutations.observe(el, { characterData: true, childList: true, subtree: true });
    const fonts = document.fonts;
    fonts?.addEventListener?.('loadingdone', onFontsDone);
    let active = true;
    void fonts?.ready?.then(() => {
      if (active) sync('fonts-ready');
    });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onResize);
    observer?.observe(natural);
    observer?.observe(clamp);
    return () => {
      active = false;
      fonts?.removeEventListener?.('loadingdone', onFontsDone);
      mutations.disconnect();
      observer?.disconnect();
    };
  }, [mode, lines, children]);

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

      <Box
        component="span"
        aria-hidden="true"
        className={classes.measureWrapper}
        data-measure="wrapper"
      >
        <Text
          ref={naturalRef}
          component="span"
          size={size}
          data-measure="natural"
          className={classes.measure}
        />
        <Text
          ref={clampedRef}
          component="span"
          size={size}
          data-measure="clamped"
          data-lines={lines}
          lineClamp={lines}
          className={classes.measure}
        />
      </Box>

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
