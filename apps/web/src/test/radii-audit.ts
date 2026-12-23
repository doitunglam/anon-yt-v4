/**
 * Radius & spacing measurement (`RULE-no-touching-radii`, `docs/ui-checklist.md` H8).
 *
 * One self-contained measuring function shared by:
 * - the web-e2e oracle `expectNoTouchingRadii` (`apps/web/e2e/support/oracles/radii.ts`), which
 *   passes it to Playwright's `page.evaluate`;
 * - the Storybook stories (`apps/web/src/test/story-radii.ts` and `Radii.stories.tsx`), whose
 *   `play` functions call it inside the browser Storybook runs.
 *
 * It takes ONE object argument and imports nothing on purpose so Playwright serialises it into the
 * page cleanly with no module state.
 *
 * Enforces `RULE-no-touching-radii`:
 * 1. **Adjacent:** two visible rounded surfaces in the same layer keep at least `xs` (`10px`)
 *    between them unless joined in an approved Mantine group (`SegmentedControl`, `Button.Group`,
 *    `Input` sections).
 * 2. **Nested:** a rounded child inside a rounded parent's corner zone (`padding < outerRadius`)
 *    uses concentric radii (`max(0, outer - padding)`) rather than equal radii or overflowing
 *    radii, and flush children match the parent's corner radius (or are clipped by `overflow: hidden`).
 * 3. **Edge-flush:** dialogs and drawers flush with viewport edges carry `0px` radius on the flush
 *    corners.
 * 4. **Never double-frame:** no bordered rounded container wraps a single rounded chip (`Code`,
 *    `Badge`, or bordered box) as a second frame around one value.
 */

export interface RadiiAuditOptions {
  /** Label included in every violation message. */
  label?: string;
  /** Minimum spacing in px between adjacent non-grouped rounded surfaces (theme `xs` = 10px). @default 9.5 */
  xsPx?: number;
  /** Check adjacent rounded surfaces. @default true */
  adjacent?: boolean;
  /** Check nested concentric / flush radii. @default true */
  nested?: boolean;
  /** Check edge-flush overlays (`Modal`, `Drawer`). @default true */
  edgeFlush?: boolean;
  /** Check double-framed single values (e.g. `.keyBox > Code`). @default true */
  doubleFrame?: boolean;
}

export interface RadiiAuditInput {
  /** Optional container to scope the check to; defaults to `document.body`. */
  root?: Element | null;
  options?: RadiiAuditOptions;
}

export function measureRadii({ root, options = {} }: RadiiAuditInput = {}): string[] {
  const label = options.label ?? 'page';
  const xsPx = options.xsPx ?? 9.5;
  const checkAdjacent = options.adjacent ?? true;
  const checkNested = options.nested ?? true;
  const checkEdgeFlush = options.edgeFlush ?? true;
  const checkDoubleFrame = options.doubleFrame ?? true;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scope = root ?? document.body;
  if (!scope) return [];

  const parsePx = (value: string | null | undefined): number => {
    const parsed = Number.parseFloat(value || '0');
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const isTransparent = (color: string | null | undefined): boolean => {
    if (!color || color === 'transparent' || color === 'none') return true;
    const match = color.match(/rgba?\(([^)]+)\)/);
    if (!match) return false;
    const parts = match[1]!.split(',').map((part) => Number.parseFloat(part.trim()));
    return parts.length >= 4 && parts[3] === 0;
  };

  const hasVisibleBorder = (cs: CSSStyleDeclaration): boolean =>
    (parsePx(cs.borderTopWidth) > 0 && !isTransparent(cs.borderTopColor)) ||
    (parsePx(cs.borderRightWidth) > 0 && !isTransparent(cs.borderRightColor)) ||
    (parsePx(cs.borderBottomWidth) > 0 && !isTransparent(cs.borderBottomColor)) ||
    (parsePx(cs.borderLeftWidth) > 0 && !isTransparent(cs.borderLeftColor));

  const hasFullFrameBorder = (cs: CSSStyleDeclaration): boolean =>
    parsePx(cs.borderTopWidth) > 0 &&
    !isTransparent(cs.borderTopColor) &&
    parsePx(cs.borderRightWidth) > 0 &&
    !isTransparent(cs.borderRightColor) &&
    parsePx(cs.borderBottomWidth) > 0 &&
    !isTransparent(cs.borderBottomColor) &&
    parsePx(cs.borderLeftWidth) > 0 &&
    !isTransparent(cs.borderLeftColor);

  const hasVisibleOutline = (cs: CSSStyleDeclaration): boolean =>
    parsePx(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none' && !isTransparent(cs.outlineColor);

  const isVisible = (el: Element, cs: CSSStyleDeclaration): boolean => {
    if (cs.display === 'none' || cs.visibility === 'hidden' || parsePx(cs.opacity) <= 0.05) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    if (rect.right <= 0 || rect.left >= vw || rect.bottom <= 0 || rect.top >= vh) return false;
    return true;
  };

  /**
   * Whether a scroller between `el` and its container shows only part of it: it is on its way in or
   * out of view, so its distance from the container's edge says nothing about its padding.
   */
  const isCutByFold = (el: Element, container: Element, rect: DOMRect): boolean => {
    for (let port = el.parentElement; port && port !== container; port = port.parentElement) {
      if (!/auto|scroll/.test(window.getComputedStyle(port).overflowY)) continue;
      const view = port.getBoundingClientRect();
      if (rect.top < view.top - 0.5 || rect.bottom > view.bottom + 0.5) return true;
    }
    return false;
  };

  const radiiOf = (cs: CSSStyleDeclaration): [number, number, number, number] => [
    parsePx(cs.borderTopLeftRadius),
    parsePx(cs.borderTopRightRadius),
    parsePx(cs.borderBottomRightRadius),
    parsePx(cs.borderBottomLeftRadius),
  ];

  const hasAnyRadius = (radii: readonly number[]): boolean => radii.some((r) => r >= 1);

  const describe = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    const cls = Array.from(el.classList).find((c) => c.startsWith('mantine-') || c.startsWith('_'));
    const role = el.getAttribute('role');
    const testId = el.getAttribute('data-testid');
    const aria = el.getAttribute('aria-label');
    const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    return `${tag}${cls ? `.${cls}` : ''}${role ? `[role=${role}]` : ''}${testId ? `[tid=${testId}]` : ''}${aria ? `[aria="${aria}"]` : ''}${text ? `("${text}")` : ''}`;
  };

  const layerOf = (el: Element): Element => {
    const overlay = el.closest(
      '[role="dialog"], .mantine-Modal-content, .mantine-Drawer-content, .mantine-Popover-dropdown, .mantine-Menu-dropdown, .mantine-Tooltip-tooltip, [role="status"], .mantine-Notifications-root',
    );
    let node: Element | null = el;
    while (node && node !== overlay && node !== document.body) {
      const nodeCs = window.getComputedStyle(node);
      if (
        (nodeCs.position === 'sticky' || nodeCs.position === 'fixed') &&
        !isTransparent(nodeCs.backgroundColor)
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return overlay ?? document.getElementById('storybook-root') ?? document.body;
  };

  const isInternalPart = (el: Element): boolean => {
    // Mantine Switch thumb sits inside Switch track.
    if (el.closest('.mantine-Switch-root') && !el.classList.contains('mantine-Switch-track')) {
      return true;
    }
    // Mantine SegmentedControl floating indicator slides inside SegmentedControl root.
    if (el.classList.contains('mantine-SegmentedControl-indicator')) {
      return true;
    }
    // StatusDot inside StatusPill.
    if (el.closest('.mantine-Badge-root') && el.tagName === 'SPAN' && !el.textContent?.trim()) {
      return true;
    }
    // Loader and tiny aria-hidden dots.
    if (el.closest('.mantine-Loader-root')) return true;
    if (el.getAttribute('aria-hidden') === 'true' && el.getBoundingClientRect().width <= 12) {
      return true;
    }
    // Remotion player internal controls (keep outer player frame and top-level buttons).
    if (el.closest('[class*="player"]') && !el.matches('button, input, [class*="frame"]')) {
      return true;
    }
    // Modal / Drawer backdrop overlays.
    if (el.matches('.mantine-Modal-overlay, .mantine-Drawer-overlay')) return true;
    return false;
  };

  const isApprovedGroup = (a: Element, b: Element): boolean => {
    const g1 = a.closest(
      '.mantine-SegmentedControl-root, .mantine-ButtonGroup-root, .mantine-Input-wrapper',
    );
    const g2 = b.closest(
      '.mantine-SegmentedControl-root, .mantine-ButtonGroup-root, .mantine-Input-wrapper',
    );
    return Boolean(g1 && g1 === g2);
  };

  const openModals = Array.from(
    document.querySelectorAll('[role="dialog"].mantine-Modal-content, .mantine-Modal-content'),
  ).filter((modal) => {
    const cs = window.getComputedStyle(modal);
    return (
      cs.display !== 'none' && cs.visibility !== 'hidden' && modal.getBoundingClientRect().width > 0
    );
  });

  const pageLayer = document.getElementById('storybook-root') ?? document.body;

  interface Surface {
    el: Element;
    cs: CSSStyleDeclaration;
    radii: [number, number, number, number];
    bg: boolean;
    border: boolean;
    outline: boolean;
    rect: DOMRect;
    layer: Element;
    interactiveSubtle: boolean;
  }

  const allElements = root
    ? [scope, ...Array.from(scope.querySelectorAll('*'))]
    : Array.from(document.querySelectorAll('body *'));
  const surfaces: Surface[] = [];

  for (const el of allElements) {
    if (el.id === 'storybook-root' || el.tagName === 'HTML' || el.tagName === 'BODY') continue;
    if (isInternalPart(el)) continue;
    const cs = window.getComputedStyle(el);
    if (!isVisible(el, cs)) continue;
    const layer = layerOf(el);
    if (!root && openModals.length > 0 && layer === pageLayer) continue;
    const radii = radiiOf(cs);
    const bg = !isTransparent(cs.backgroundColor);
    const border = hasVisibleBorder(cs);
    const outline = hasVisibleOutline(cs);
    // Subtle IconActions / transparent buttons at rest have no visible surface at rest and are
    // exempt at rest; only visible painted surfaces (background, border, or outline) are measured.
    surfaces.push({
      el,
      cs,
      radii,
      bg,
      border,
      outline,
      rect: el.getBoundingClientRect(),
      layer,
      interactiveSubtle: false,
    });
  }

  const paintedSurfaces = surfaces.filter((s) => s.bg || s.border || s.outline);
  const paintedRounded = paintedSurfaces.filter((s) => hasAnyRadius(s.radii));
  const byEl = new Map(surfaces.map((s) => [s.el, s]));
  const problems: string[] = [];

  // 1. Edge-flush overlays (Modal / Drawer)
  if (checkEdgeFlush) {
    for (const s of paintedRounded) {
      if (!s.el.matches('[role="dialog"], .mantine-Modal-content, .mantine-Drawer-content')) {
        continue;
      }
      const { rect, radii, el } = s;
      const flushLeft = rect.left <= 0.5;
      const flushRight = rect.right >= vw - 0.5;
      const flushTop = rect.top <= 0.5;
      const flushBottom = rect.bottom >= vh - 0.5;
      if (
        (flushLeft && flushTop && radii[0] >= 1) ||
        (flushRight && flushTop && radii[1] >= 1) ||
        (flushRight && flushBottom && radii[2] >= 1) ||
        (flushLeft && flushBottom && radii[3] >= 1)
      ) {
        problems.push(
          `[radii:edge-flush] ${label}: edge-flush overlay ${describe(el)} has non-zero radius [${radii.join(',')}]`,
        );
      }
    }
  }

  // 2. Double-frame and nested radii
  const isControlOrToken = (el: Element, cs: CSSStyleDeclaration): boolean => {
    if (
      el.matches(
        'button, a, input, textarea, select, [role="button"], [role="switch"], [role="tab"], [role="checkbox"], [role="radio"], .mantine-Button-root, .mantine-ActionIcon-root, .mantine-Input-wrapper, .mantine-Input-input, .mantine-SegmentedControl-root, .mantine-Badge-root, .mantine-Code-root, .mantine-Avatar-root, .mantine-ThemeIcon-root, .mantine-Alert-root, .mantine-Timeline-itemBullet, .mantine-Modal-content, .mantine-Drawer-content, .mantine-Popover-dropdown, .mantine-Menu-dropdown',
      ) ||
      el.closest('.mantine-Timeline-itemBullet') !== null
    ) {
      return true;
    }
    if (cs.borderTopStyle === 'dashed' || cs.borderLeftStyle === 'dashed') return true;
    return false;
  };

  const isOverlaySurface = (el: Element): boolean =>
    el.matches('[role="dialog"], .mantine-Modal-content, .mantine-Drawer-content');

  const isCardSurface = (el: Element): boolean =>
    el.matches('.mantine-Card-root, [data-testid="proposal-card"], [data-testid="section-card"]');

  const nearestBorderedAncestor = (el: Element): Surface | null => {
    let cursor = el.parentElement;
    while (cursor && cursor !== document.body) {
      const candidate = byEl.get(cursor);
      if (candidate && hasFullFrameBorder(candidate.cs) && hasAnyRadius(candidate.radii)) {
        return candidate;
      }
      cursor = cursor.parentElement;
    }
    return null;
  };

  const nonControlChildrenPerCard = new Map<Element, number>();
  for (const child of paintedSurfaces) {
    if (
      !hasFullFrameBorder(child.cs) ||
      !hasAnyRadius(child.radii) ||
      isControlOrToken(child.el, child.cs)
    ) {
      continue;
    }
    const parent = nearestBorderedAncestor(child.el);
    if (parent && isCardSurface(parent.el)) {
      nonControlChildrenPerCard.set(parent.el, (nonControlChildrenPerCard.get(parent.el) ?? 0) + 1);
    }
  }

  for (const child of paintedSurfaces) {
    let parentEl = child.el.parentElement;
    while (parentEl && parentEl !== document.body) {
      const parent = byEl.get(parentEl);
      if (parent && hasAnyRadius(parent.radii) && (parent.bg || parent.border)) {
        const pRect = parent.rect;
        const cRect = child.rect;
        const padL = cRect.left - pRect.left;
        const padR = pRect.right - cRect.right;
        const padT = cRect.top - pRect.top;
        const padB = pRect.bottom - cRect.bottom;

        // Never double-frame one value: bordered rounded box wrapping a single Code/Badge/bordered box.
        if (
          checkDoubleFrame &&
          parent.border &&
          (child.el.matches('.mantine-Code-root, .mantine-Badge-root') ||
            (child.border && hasAnyRadius(child.radii))) &&
          parent.el.children.length === 1 &&
          Math.abs(pRect.height - cRect.height) <= 28
        ) {
          problems.push(
            `[radii:double-frame] ${label}: bordered rounded container ${describe(parent.el)} wraps ${describe(child.el)}`,
          );
        }

        // Never nest framed rows/sub-boxes inside cards, Card-in-Card, or 3+ bordered frames.
        if (
          checkDoubleFrame &&
          hasFullFrameBorder(parent.cs) &&
          !isOverlaySurface(parent.el) &&
          hasFullFrameBorder(child.cs) &&
          hasAnyRadius(child.radii) &&
          !isControlOrToken(child.el, child.cs)
        ) {
          const cardInCard = isCardSurface(parent.el) && isCardSurface(child.el);
          const framedRowOrSubbox = child.el.matches(
            '[role="listitem"], [role="row"], [data-testid="proposal-action-row"], [data-testid="proposal-understood"], [data-testid="move-use-row"]',
          );
          const multiFramedInCard =
            isCardSurface(parent.el) && (nonControlChildrenPerCard.get(parent.el) ?? 0) >= 2;
          const grandparent = nearestBorderedAncestor(parent.el);
          const tripleFrame = Boolean(grandparent && !isOverlaySurface(grandparent.el));

          if (cardInCard || framedRowOrSubbox || multiFramedInCard || tripleFrame) {
            problems.push(
              `[radii:double-frame] ${label}: nested framed container ${describe(child.el)} inside ${describe(parent.el)}`,
            );
          }
        }

        if (checkNested) {
          // Full circles (circular ThemeIcons, dots, avatars) cannot be concentric with a rounded
          // rectangle: exempt them from concentricity and require >= xs padding from the container edge.
          const isFullCircle =
            hasAnyRadius(child.radii) &&
            child.radii[0] >= Math.min(cRect.width, cRect.height) / 2 - 1 &&
            Math.abs(cRect.width - cRect.height) <= 2;
          if (isFullCircle) {
            const minPad = Math.min(padL, padR, padT, padB);
            if (minPad < xsPx && !isCutByFold(child.el, parent.el, cRect)) {
              problems.push(
                `[radii:circle-padding] ${label}: full circle ${describe(child.el)} has ${minPad.toFixed(1)}px (< xs) padding inside ${describe(parent.el)}`,
              );
            }
          } else {
            const parentClips =
              parent.cs.overflow === 'hidden' ||
              parent.cs.overflow === 'clip' ||
              parent.cs.overflowX === 'hidden' ||
              parent.cs.overflowX === 'clip' ||
              parent.cs.overflowX === 'auto' ||
              parent.cs.overflowY === 'hidden' ||
              parent.cs.overflowY === 'clip' ||
              parent.cs.overflowY === 'auto';
            const corners = [
              { name: 'TL', pr: parent.radii[0], cr: child.radii[0], dx: padL, dy: padT },
              { name: 'TR', pr: parent.radii[1], cr: child.radii[1], dx: padR, dy: padT },
              { name: 'BR', pr: parent.radii[2], cr: child.radii[2], dx: padR, dy: padB },
              { name: 'BL', pr: parent.radii[3], cr: child.radii[3], dx: padL, dy: padB },
            ];
            for (const corner of corners) {
              if (corner.pr <= 1.5) continue;
              const d = Math.max(0, Math.min(corner.dx, corner.dy));
              if (
                corner.dx < corner.pr &&
                corner.dy < corner.pr &&
                corner.dx >= -1 &&
                corner.dy >= -1
              ) {
                if (d <= 1.5) {
                  if (Math.abs(corner.cr - corner.pr) > 1.5 && !parentClips) {
                    problems.push(
                      `[radii:nested-flush] ${label}: ${corner.name} flush child ${describe(child.el)} (${corner.cr}px) vs parent ${describe(parent.el)} (${corner.pr}px)`,
                    );
                    break;
                  }
                } else if (corner.cr > 0) {
                  const expected = Math.max(0, corner.pr - d);
                  if (Math.abs(corner.cr - corner.pr) <= 1.5 && corner.cr > 2 && d >= 2) {
                    problems.push(
                      `[radii:nested-equal] ${label}: ${corner.name} equal radius (${corner.cr}px == ${corner.pr}px) at ${Math.round(d)}px pad: ${describe(parent.el)} >> ${describe(child.el)}`,
                    );
                    break;
                  }
                  if (corner.cr > expected + 2 && corner.cr < 900) {
                    problems.push(
                      `[radii:nested-non-concentric] ${label}: ${corner.name} child ${describe(child.el)} (${corner.cr}px) > concentric ${Math.round(expected)}px (parent ${corner.pr}px, pad ${Math.round(d)}px)`,
                    );
                    break;
                  }
                }
              }
            }
          }
        }
        break;
      }
      parentEl = parentEl.parentElement;
    }
  }

  // 3. Adjacent rounded surfaces (< xs spacing)
  const scrollRegionOf = (el: Element): Element | null => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const { overflowY } = window.getComputedStyle(node);
      if (overflowY === 'auto' || overflowY === 'scroll') return node;
      node = node.parentElement;
    }
    return null;
  };
  if (checkAdjacent) {
    const candidates = surfaces.filter(
      (s) => (hasAnyRadius(s.radii) && (s.bg || s.border || s.outline)) || s.interactiveSubtle,
    );
    for (let i = 0; i < candidates.length; i += 1) {
      const a = candidates[i]!;
      const aPainted = a.bg || a.border || a.outline;
      for (let j = i + 1; j < candidates.length; j += 1) {
        const b = candidates[j]!;
        const bPainted = b.bg || b.border || b.outline;
        // At least one must be painted; if both are subtle transparent icon buttons at rest, ignore
        // unless one has an active focus/hover background or outline.
        if (!aPainted && !bPainted) continue;
        if (a.layer !== b.layer) continue;
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        if (isApprovedGroup(a.el, b.el)) continue;
        // Content inside a scrolling region is cut at that region's edge, so its layout box may lie
        // under a fixed neighbour (the assistant's composer) without ever being drawn beside it.
        if (scrollRegionOf(a.el) !== scrollRegionOf(b.el)) continue;

        const gx = Math.max(0, b.rect.left - a.rect.right, a.rect.left - b.rect.right);
        const gy = Math.max(0, b.rect.top - a.rect.bottom, a.rect.top - b.rect.bottom);
        const gap = Math.hypot(gx, gy);
        if (gap < xsPx) {
          problems.push(
            `[radii:adjacent] ${label}: gap ${gap.toFixed(1)}px (< xs) between ${describe(a.el)} [${a.radii[0]}px] and ${describe(b.el)} [${b.radii[0]}px]`,
          );
        }
      }
    }
  }

  return [...new Set(problems)];
}
