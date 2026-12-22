/**
 * Row-rhythm measurement (`RULE-row-rhythm`, D14, `docs/ui-checklist.md` H7).
 *
 * One self-contained measuring function shared by the two places a list has to prove its rhythm:
 *
 * - the web-e2e oracle `expectRowRhythm` (`apps/web/e2e/support/oracles/rhythm.ts`), which passes it
 *   to Playwright's `page.evaluate`;
 * - the Storybook stories (`features/*\/stories/RowRhythm.stories.tsx`), whose `play` functions call
 *   it inside the browser Storybook already runs.
 *
 * It takes ONE object argument and imports nothing on purpose: Playwright serialises a page function
 * by source, so a single argument keeps one implementation for both callers, with no module state to
 * lose on the way into the page.
 *
 * A list passes when:
 *
 * 1. every row renders the same height at rest (±1px) — the row's own layout box, never a control's
 *    hit area, so a 44px touch target drawn as a pseudo-element does not grow the row;
 * 2. every sibling gap is the same (±1px);
 * 3. each inline row is ONE line; a stacked row has two non-overlapping single-line cells, with
 *    content centred on each cell's line. Nothing wraps, actions included;
 * 4. every text line in the row shares one line-height ratio, so no component inflates its own line
 *    box above its siblings' (`--mantine-line-height-sm` for `sm` text);
 * 5. with `lineBox`, every row is exactly that tall and paints that line height (a step header:
 *    `32px`, its review control included);
 * 6. with `lineGapMax`, a row that paints more than one line (a two-line planned-episode row below
 *    `md`, P4-R3) leaves at most that gap between one painted line and the next: nothing reserves
 *    empty height between the title and the pill / `Produce` / caret line.
 *
 * `partners` index-pairs each row with one more element that must sit on the same line, so a channel
 * card's status pill can be proved against its name without an identity of its own.
 */

/** What the oracle and the Storybook stories measure. */
export interface RowRhythmOptions {
  /** The list's name in every failure message (`Production plan output rows in Script`). */
  label?: string;
  /** Expected single line-box height in px; a step header is `32` (D14). */
  lineBox?: number;
  /** Allowed delta in px for heights, gaps and centring. @default 1 */
  tolerancePx?: number;
  /**
   * Compare row heights across the list. Defaults to `true`, or to `false` when `lineBox` is given
   * (the absolute check already pins every row).
   */
  heights?: boolean;
  /** Compare sibling gaps across the list. @default true */
  gaps?: boolean;
  /** Assert each row is one line with centred content. @default true */
  singleLine?: boolean;
  /**
   * Each element is a step (a Timeline item): measure the step header inside it — the heading's
   * line-box container (D17 moved the review switch to the bottom gate row).
   */
  header?: boolean;
  /**
   * Leave out rows marked `data-expanded="true"`: an attribute row in edit mode grows to its full
   * wrapped content by design (`RULE-attribute-table`).
   */
  ignoreExpandedRows?: boolean;
  /**
   * Allow a row's own text to wrap onto later lines (a channel card's name wraps beside its status
   * pill by design, `REQ-channel-027`). The row is still measured against its first line box and a
   * control or icon on a later line is still reported.
   */
  allowWrappedText?: boolean;
  /**
   * Flag a text line whose painted line box exceeds `lineHeightRatioMax ×` its font size, which is
   * what a component overriding the shared line-height token looks like (a `42px` line on `14px`
   * text beside `23.25px` siblings). @default true
   */
  lineHeight?: boolean;
  /** Largest allowed line box ÷ font size. Mantine's body token is `~1.55`; `sm` is `1.55`. @default 1.75 */
  lineHeightRatioMax?: number;
  /**
   * Largest allowed gap in px between consecutive painted lines inside one row (text line boxes,
   * icons and controls read as in check 3; lines a clamp hides are not painted). Off by default;
   * a two-line row passes the resolved `xs` spacing token.
   */
  lineGapMax?: number;
}

/** What one measurement is handed: the rows, their optional line partners, and the options. */
export interface RowRhythmInput {
  rows: Element[];
  /** Elements index-paired with `rows` that must sit on the rows' first line. */
  partners?: Element[];
  options?: RowRhythmOptions;
}

interface Measured {
  top: number;
  bottom: number;
  centre: number;
  kind: string;
  /** Painted line height ÷ font size; `0` for a mark, which paints no text. */
  ratio: number;
  /** Computed font size in px; `0` for a mark. */
  fontSize: number;
  /** Whether this measured thing is text (only text carries the line-height token rule). */
  text: boolean;
  /** A text line an `overflow` ancestor clips away entirely (a line clamp's hidden lines). */
  clipped?: boolean;
}

/** Measures one list of rows and returns every violation, each naming the row and the pixels. */
export function measureRowRhythm({ rows, partners = [], options = {} }: RowRhythmInput): string[] {
  const tolerance = options.tolerancePx ?? 1;
  const label = options.label ?? 'row list';
  const lineBox = options.lineBox;
  const ratioMax = options.lineHeightRatioMax ?? 1.75;
  const problems: string[] = [];

  const round = (value: number): string => `${Math.round(value * 10) / 10}px`;
  const CONTROL_SELECTOR =
    'button, input, select, textarea, a[href], [role="switch"], [role="checkbox"], [role="radio"], [role="radiogroup"], [role="button"], [role="slider"]';
  const TEXT_FIELD_SELECTOR = 'textarea, select, input:not([type="checkbox"]):not([type="radio"])';

  const isVisible = (el: Element): boolean => {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2;
  };

  const isVisuallyHidden = (el: Element): boolean => {
    const style = window.getComputedStyle(el);
    return (
      style.clip === 'rect(0px, 0px, 0px, 0px)' ||
      style.clipPath.includes('inset(50%)') ||
      (style.position === 'absolute' && style.width === '1px' && style.height === '1px')
    );
  };

  /** The control wrapping an element, if any: an icon inside a button is read with its button. */
  const controlOf = (el: Element, root: Element): Element | null => {
    let parent = el.parentElement;
    while (parent && parent !== root) {
      if (parent.matches(CONTROL_SELECTOR)) return parent;
      parent = parent.parentElement;
    }
    return null;
  };

  /**
   * One text node as one measure per PAINTED LINE: `getClientRects()` returns one box per wrapped
   * line, which is what lets a wrapped name be told apart from a row that broke into two lines.
   */
  const measureText = (el: Element, rects: DOMRect[], text: string): Measured[] => {
    const style = window.getComputedStyle(el);
    const height = Number.parseFloat(style.lineHeight);
    const fontSize = Number.parseFloat(style.fontSize);
    return rects
      .filter((rect) => rect.width > 2 && rect.height > 2)
      .map((rect) => {
        const lineHeight = Number.isFinite(height) && height > 0 ? height : rect.height;
        const glyphCentre = rect.top + rect.height / 2;
        return {
          top: glyphCentre - lineHeight / 2,
          bottom: glyphCentre + lineHeight / 2,
          centre: glyphCentre,
          kind: `text "${text.slice(0, 28)}"`,
          ratio: Number.isFinite(fontSize) && fontSize > 0 ? lineHeight / fontSize : 1,
          fontSize: Number.isFinite(fontSize) ? fontSize : 0,
          text: true,
        };
      });
  };

  /**
   * One box per PAINTED line of a range: `getClientRects()` splits a line into one rect per inline
   * box, so rects whose vertical spans overlap are merged into that line's box, and only a real
   * wrap (a rect starting below the previous line) counts as a second line.
   */
  const rangeRects = (range: Range): DOMRect[] => {
    const rects = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 2 && rect.height > 2)
      .sort((a, b) => a.top - b.top);
    if (rects.length === 0) {
      const bounding = range.getBoundingClientRect();
      return bounding.width > 2 && bounding.height > 2 ? [bounding] : [];
    }
    const lines: DOMRect[] = [];
    for (const rect of rects) {
      const last = lines.at(-1);
      if (last && rect.top < last.bottom - 1) {
        lines[lines.length - 1] = new DOMRect(
          Math.min(last.left, rect.left),
          Math.min(last.top, rect.top),
          Math.max(last.right, rect.right) - Math.min(last.left, rect.left),
          Math.max(last.bottom, rect.bottom) - Math.min(last.top, rect.top),
        );
      } else {
        lines.push(rect);
      }
    }
    return lines;
  };

  /** The visible text lines of a subtree, top first, each with the line box it paints. */
  const textLines = (roots: Element[]): Measured[] => {
    const lines: Measured[] = [];
    const fieldsSeen = new Set<Element>();

    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
        const parent = node.parentElement;
        if (text.length > 0 && parent && isVisible(parent) && !isVisuallyHidden(parent)) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const clips: DOMRect[] = [];
          for (
            let el: Element | null = parent;
            el && el !== root.parentElement;
            el = el.parentElement
          ) {
            const style = window.getComputedStyle(el);
            if (style.overflow !== 'visible' || style.overflowY !== 'visible') {
              clips.push(el.getBoundingClientRect());
            }
            if (el === root) break;
          }
          lines.push(
            ...measureText(parent, rangeRects(range), text).map((line) => ({
              ...line,
              clipped: clips.some(
                (clip) => line.centre > clip.bottom + 1 || line.centre < clip.top - 1,
              ),
            })),
          );
        }
        node = walker.nextNode();
      }

      // A bare field paints no text node of its own: its value sits on the field's one line.
      for (const field of Array.from(root.querySelectorAll(TEXT_FIELD_SELECTOR))) {
        const parent = field.parentElement;
        if (fieldsSeen.has(field) || !parent || !isVisible(field) || isVisuallyHidden(field))
          continue;
        fieldsSeen.add(field);
        // A field painted transparent (an attribute cell's resting textarea under `.cellText`) shows
        // no glyphs of its own, so its value is not a line the row paints.
        const colour = window.getComputedStyle(field).color.replace(/\s+/g, '');
        if (/^(transparent|rgba\(0,0,0,0\))$/.test(colour)) continue;
        const text =
          (field as HTMLTextAreaElement).value?.trim() ||
          field.getAttribute('aria-label') ||
          field.tagName.toLowerCase();
        const fieldRect = field.getBoundingClientRect();
        lines.push(...measureText(field, [fieldRect], text));
      }
    }
    return lines.sort((a, b) => a.top - b.top);
  };

  /** Icons and controls read at their own visual centre, never at a hit area's outer box. */
  const marks = (roots: Element[]): Measured[] => {
    const out: Measured[] = [];
    const outermost = (control: Element, root: Element): boolean => {
      let parent = control.parentElement;
      while (parent && parent !== root) {
        if (parent.matches(CONTROL_SELECTOR)) return false;
        parent = parent.parentElement;
      }
      return true;
    };
    const pushRect = (rect: DOMRect, kind: string): void => {
      out.push({
        top: rect.top,
        bottom: rect.bottom,
        centre: rect.top + rect.height / 2,
        kind,
        ratio: 0,
        fontSize: 0,
        text: false,
      });
    };

    for (const root of roots) {
      for (const control of Array.from(root.querySelectorAll(CONTROL_SELECTOR))) {
        if (!isVisible(control) || !outermost(control, root)) continue;
        // A native check/radio paints a small glyph inside a label: the label's line is the mark.
        const native = control as HTMLInputElement;
        if (
          native.tagName === 'INPUT' &&
          (native.type === 'checkbox' || native.type === 'radio') &&
          control.parentElement &&
          isVisible(control.parentElement)
        ) {
          const line = textLines([control.parentElement])[0];
          if (line) {
            out.push({ ...line, kind: 'control line' });
            continue;
          }
        }
        const svg = control.querySelector('svg');
        if (svg && isVisible(svg)) {
          pushRect(svg.getBoundingClientRect(), 'icon');
          continue;
        }
        const line = textLines([control])[0];
        if (line) out.push({ ...line, kind: `control ${line.kind.slice(5)}` });
        else pushRect(control.getBoundingClientRect(), control.tagName.toLowerCase());
      }
      for (const svg of Array.from(root.querySelectorAll('svg'))) {
        if (!isVisible(svg) || controlOf(svg, root)) continue;
        pushRect(svg.getBoundingClientRect(), 'icon');
      }
    }
    return out;
  };

  /** The step header inside one Timeline item: the heading's line-box container (D17). */
  const stepHeaderOf = (step: Element): Element => {
    const heading = step.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]');
    if (!heading) return step;
    return heading.parentElement ?? heading;
  };

  const targets = rows
    .filter(isVisible)
    .filter((row) => !(options.ignoreExpandedRows && row.getAttribute('data-expanded') === 'true'))
    .map((row, index) => {
      const element = options.header ? stepHeaderOf(row) : row;
      const partner = partners[index] && isVisible(partners[index]!) ? partners[index]! : null;
      const roots = partner && !element.contains(partner) ? [element, partner] : [element];
      const first = textLines(roots)[0];
      const name =
        element.getAttribute('aria-label') ??
        element.getAttribute('data-testid') ??
        (first ? first.kind.replace(/^text "|"$/g, '') : element.tagName.toLowerCase());
      return { element, partner, roots, rect: element.getBoundingClientRect(), name, index };
    });

  // A list with no rows cannot break its rhythm; callers assert their own row counts.
  if (targets.length === 0) return [];

  // 1. Equal height across the list.
  const compareHeights = options.heights ?? lineBox === undefined;
  if (compareHeights && targets.length > 1) {
    const base = targets[0]!;
    for (const target of targets.slice(1)) {
      if (Math.abs(target.rect.height - base.rect.height) > tolerance) {
        problems.push(
          `${label}: row ${target.index + 1} "${target.name}" is ${round(target.rect.height)} tall, but row 1 "${base.name}" is ${round(base.rect.height)} (max ±${tolerance}px)`,
        );
      }
    }
  }

  // 2. Equal sibling gap.
  if (options.gaps !== false && targets.length > 2) {
    const gapBefore = (index: number): number =>
      targets[index]!.rect.top - targets[index - 1]!.rect.bottom;
    const baseGap = gapBefore(1);
    for (let index = 2; index < targets.length; index += 1) {
      const gap = gapBefore(index);
      if (Math.abs(gap - baseGap) > tolerance) {
        problems.push(
          `${label}: gap before row ${targets[index]!.index + 1} "${targets[index]!.name}" is ${round(gap)}, but the first gap is ${round(baseGap)} (max ±${tolerance}px)`,
        );
      }
    }
  }

  // 3 + 4. One line per row, centred on the row's own first line box, on the shared line-height ratio.
  if (options.singleLine !== false) {
    for (const target of targets) {
      const where = `${label}: row ${target.index + 1} "${target.name}"`;
      if (target.element.getAttribute('data-layout') === 'stacked') {
        const cells = Array.from(target.element.children).filter(
          (child) => child.getAttribute('role') === 'cell' && isVisible(child),
        );
        if (cells.length !== 2) {
          problems.push(`${where}: stacked row must have two visible cells`);
          continue;
        }
        const nameRect = cells[0]!.getBoundingClientRect();
        const valueRect = cells[1]!.getBoundingClientRect();
        if (valueRect.top < nameRect.bottom - tolerance) {
          problems.push(`${where}: stacked name and value cells overlap`);
        }
        for (const [index, cell] of cells.entries()) {
          const texts = textLines([cell]);
          const first = texts[0];
          if (!first) {
            problems.push(`${where}: stacked cell ${index + 1} has no visible text line box`);
            continue;
          }
          const items = [...texts.slice(1), ...marks([cell])];
          for (const item of items) {
            if (item.top >= first.bottom - tolerance) {
              problems.push(`${where}: stacked cell ${index + 1} breaks into a second line`);
            } else if (Math.abs(item.centre - first.centre) > tolerance) {
              problems.push(`${where}: stacked cell ${index + 1} has content off its line centre`);
            }
          }
        }
        continue;
      }
      // The row's own text names its line; a partner's text (a status pill beside the name) must sit
      // on that same line, and every icon and control centres on it.
      const ownText = textLines([target.element]);
      const texts = ownText.length > 0 ? ownText : textLines(target.roots);
      const partnerText = target.partner ? textLines([target.partner]) : [];
      const first = texts[0];
      if (!first) {
        problems.push(`${where}: has no visible text line box`);
        continue;
      }

      const rowMarks = marks(target.roots);
      // The reference line is the row's own box: D14 centres a row's text, icons and controls on its
      // one line box inside that box, and a control's 44px hit area never moves the line. A row whose
      // text may wrap (`allowWrappedText`, a channel card's name) is measured against its first line.
      const referenceCentre = options.allowWrappedText
        ? first.centre
        : (target.rect.top + target.rect.bottom) / 2;
      const referenceName = options.allowWrappedText ? 'first line box' : 'row box';

      const below: string[] = [];
      const wrappedOwnText = options.allowWrappedText ? [] : texts.slice(1);
      for (const item of [...wrappedOwnText, ...partnerText, ...rowMarks]) {
        if (item.top >= first.bottom - tolerance) {
          below.push(`${item.kind} at y=${round(item.top)}`);
        }
      }
      if (below.length > 0) {
        problems.push(
          `${where}: breaks into a second line below its first line box (${round(first.top)}–${round(first.bottom)}): ${below.join(', ')}`,
        );
        continue;
      }

      // A control that only wraps text is already measured as that text line; report it once.
      const seen = new Set(partnerText.map((line) => Math.round(line.centre * 10)));
      const uniqueMarks = rowMarks.filter((mark) => {
        const key = Math.round(mark.centre * 10);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      for (const item of [...wrappedOwnText, ...partnerText, ...uniqueMarks]) {
        const delta = Math.abs(item.centre - referenceCentre);
        if (delta > tolerance) {
          problems.push(
            `${where}: ${item.kind} centre-y ${round(item.centre)} is ${round(delta)} off the ${referenceName} centre ${round(referenceCentre)} (max ±${tolerance}px)`,
          );
        }
      }
    }
  }

  // 4. One shared line-height token: no text line paints a line box far above its own font size.
  if (options.lineHeight !== false && lineBox === undefined) {
    for (const target of targets) {
      const where = `${label}: row ${target.index + 1} "${target.name}"`;
      const texts = textLines(target.roots).filter((line) => line.text);
      if (texts.length === 0) continue;
      // The rule covers the row's body text: a smaller token in the row (a status pill's word, a step
      // count) paints its own control line height, which is not the row's text line.
      const bodySize = Math.max(...texts.map((line) => line.fontSize));
      for (const line of texts) {
        if (line.fontSize < bodySize || line.ratio <= ratioMax) continue;
        problems.push(
          `${where}: ${line.kind} paints a ${round(line.bottom - line.top)} line box (${round(line.ratio)}× its font size, max ${ratioMax}×) — a component overrode the shared line-height token`,
        );
      }
    }
  }

  // 5. Absolute line box: a step header is 32px tall and paints a 32px line, switch included.
  if (lineBox !== undefined) {
    for (const target of targets) {
      const where = `${label}: row ${target.index + 1} "${target.name}"`;
      if (Math.abs(target.rect.height - lineBox) > tolerance) {
        problems.push(
          `${where} is ${round(target.rect.height)} tall, not the ${lineBox}px line box (max ±${tolerance}px)`,
        );
      }
      const first = textLines(target.roots)[0];
      if (first) {
        const painted = first.bottom - first.top;
        if (Math.abs(painted - lineBox) > tolerance) {
          problems.push(
            `${where} paints a ${round(painted)} text line box, not the ${lineBox}px line box (max ±${tolerance}px)`,
          );
        }
      }
    }
  }

  // 6. Line gap: the painted lines of one row follow each other with no reserved space between.
  if (options.lineGapMax !== undefined) {
    const maxGap = options.lineGapMax;
    for (const target of targets) {
      const where = `${label}: row ${target.index + 1} "${target.name}"`;
      const items = [...textLines(target.roots), ...marks(target.roots)]
        .filter((item) => !item.clipped)
        .sort((a, b) => a.top - b.top);
      const lines: Array<{ top: number; bottom: number; kind: string }> = [];
      for (const item of items) {
        const last = lines.at(-1);
        if (last && item.top < last.bottom - tolerance) {
          last.bottom = Math.max(last.bottom, item.bottom);
        } else {
          lines.push({ top: item.top, bottom: item.bottom, kind: item.kind });
        }
      }
      for (let index = 1; index < lines.length; index += 1) {
        const gap = lines[index]!.top - lines[index - 1]!.bottom;
        if (gap > maxGap + tolerance) {
          problems.push(
            `${where}: line ${index + 1} (${lines[index]!.kind}) starts ${round(gap)} below line ${index} (${lines[index - 1]!.kind}), more than the ${round(maxGap)} line gap (max +${tolerance}px)`,
          );
        }
      }
    }
  }

  // One row can paint the same text in two cells (a label beside its own value): report it once.
  return [...new Set(problems)];
}
