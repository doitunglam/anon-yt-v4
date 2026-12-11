import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../../test/render';
import { UI } from '../../lib/test-ids';
import { FadeClamp } from './FadeClamp';

const measureStyles = readFileSync(`${import.meta.dirname}/FadeClamp.module.css`, 'utf8');

function mockOverflow(scrollHeight: number, clientHeight: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.getAttribute('data-measure') === 'natural' ? scrollHeight : clientHeight;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    height: scrollHeight,
    width: 300,
    top: 0,
    left: 0,
    bottom: scrollHeight,
    right: 300,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  vi.spyOn(window, 'ResizeObserver').mockImplementation(
    class {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        this.cb(
          [
            {
              target,
              contentRect: {
                height: scrollHeight,
                width: 300,
                top: 0,
                left: 0,
                bottom: scrollHeight,
                right: 300,
                x: 0,
                y: 0,
                toJSON: () => ({}),
              },
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
}

describe('FadeClamp primitive (D3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[RULE-fade-clamp] clips both measuring mirrors inside one hidden wrapper', () => {
    renderWithProviders(<FadeClamp label="description">Channel description</FadeClamp>);

    const natural = document.querySelector('[data-measure="natural"]');
    const clamped = document.querySelector('[data-measure="clamped"]');
    expect(natural).not.toBeNull();
    expect(clamped).not.toBeNull();

    const wrapper = natural!.parentElement;
    expect(wrapper).not.toBeNull();
    expect(clamped!.parentElement).toBe(wrapper);
    expect(wrapper).toHaveAttribute('aria-hidden', 'true');
    // The wrapper is part of the hidden measuring apparatus, not page content: its clipped box is
    // excluded from overflow-leak checks the same way both mirrors are.
    expect(wrapper).toHaveAttribute('data-measure', 'wrapper');
    expect(wrapper!.parentElement).toContainElement(screen.getByText('Channel description'));

    const wrapperRule =
      new RegExp('\\.measureWrapper\\s*\\{([^}]*)\\}').exec(measureStyles)?.[1] ?? '';
    expect(wrapperRule).toContain('position: absolute');
    expect(wrapperRule).toContain('inset: 0');
    expect(wrapperRule).toContain('overflow: hidden');
    expect(wrapperRule).toContain('visibility: hidden');
    expect(wrapperRule).toContain('pointer-events: none');
  });

  it('[REQ-channel-027.S2] follows observed natural height in both directions with a fixed clamp', () => {
    let natural = 80;
    let observer: ResizeObserverCallback | undefined;
    const observed: Element[] = [];
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => natural);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('data-measure') === 'natural' ? natural : 40;
    });
    vi.spyOn(window, 'ResizeObserver').mockImplementation(
      class {
        constructor(cb: ResizeObserverCallback) {
          observer = cb;
        }
        observe(target: Element) {
          observed.push(target);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    renderWithProviders(<FadeClamp label="description">Description</FadeClamp>);
    const expand = () =>
      screen.queryByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      });
    expect(expand()).toBeInTheDocument();
    const notifyNatural = () => {
      const target = observed.find((el) => el.getAttribute('data-measure') === 'natural');
      if (target && observer) observer([{ target } as ResizeObserverEntry], {} as ResizeObserver);
    };
    act(() => {
      notifyNatural();
      notifyNatural();
      notifyNatural();
    });
    expect(expand()).toBeInTheDocument();
    natural = 40;
    act(notifyNatural);
    expect(expand()).not.toBeInTheDocument();
    natural = 80;
    act(notifyNatural);
    expect(expand()).toBeInTheDocument();
  });

  it('[REQ-channel-027.S2] shows collapse for text initially expanded', () => {
    mockOverflow(120, 40);
    renderWithProviders(
      <FadeClamp label="description" defaultExpanded>
        Long description
      </FadeClamp>,
    );
    expect(
      screen.getByRole(UI.fadeClampCollapse('description').role, {
        name: UI.fadeClampCollapse('description').name,
      }),
    ).toBeInTheDocument();
  });

  it('[REQ-channel-027.S2] re-evaluates overflow when the line limit changes', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(60);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.getAttribute('data-measure') === 'natural') return 60;
      if (this.getAttribute('data-measure') === 'clamped') {
        return Math.min(60, Number(this.getAttribute('data-lines')) * 20);
      }
      return 40;
    });
    const { rerender } = renderWithProviders(
      <FadeClamp label="description" lines={2}>
        Description
      </FadeClamp>,
    );
    expect(
      screen.getByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      }),
    ).toBeInTheDocument();
    rerender(
      <FadeClamp label="description" lines={4}>
        Description
      </FadeClamp>,
    );
    expect(
      screen.queryByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      }),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-027.S2] untruncated text renders without an expand control or hover layer', () => {
    mockOverflow(20, 20);
    renderWithProviders(
      <FadeClamp label="description" lines={2}>
        Short channel description.
      </FadeClamp>,
    );

    expect(screen.getByText('Short channel description.')).toBeInTheDocument();
    expect(
      screen.queryByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
  });

  it('[REQ-channel-027.S2] truncated text clamps with fade, ignores hover, and toggles via click and Show less', () => {
    mockOverflow(120, 40);
    renderWithProviders(
      <FadeClamp label="description" lines={2}>
        A very long channel description that overflows two lines in the card and needs to expand on
        deliberate activation rather than hover.
      </FadeClamp>,
    );

    const expandBtn = screen.getByRole(UI.fadeClampExpand('description').role, {
      name: UI.fadeClampExpand('description').name,
    });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');

    fireEvent.pointerEnter(expandBtn, { pointerType: 'mouse' });
    expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.fadeClampCollapse('description').role, {
        name: UI.fadeClampCollapse('description').name,
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(expandBtn);
    const collapseBtn = screen.getByRole(UI.fadeClampCollapse('description').role, {
      name: UI.fadeClampCollapse('description').name,
    });
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(collapseBtn);
    expect(
      screen.getByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('[REQ-channel-027.S2] updates the disclosure after fonts load without a box resize', async () => {
    let height = 40;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('data-measure') === 'natural' ? height : 40;
    });
    const fonts = document.fonts;
    const events = new EventTarget();
    const add = fonts.addEventListener;
    const remove = fonts.removeEventListener;
    fonts.addEventListener = events.addEventListener.bind(events);
    fonts.removeEventListener = events.removeEventListener.bind(events);
    const { unmount } = renderWithProviders(
      <FadeClamp label="description">A channel description</FadeClamp>,
    );
    try {
      expect(
        screen.queryByRole(UI.fadeClampExpand('description').role, {
          name: UI.fadeClampExpand('description').name,
        }),
      ).not.toBeInTheDocument();
      height = 60;
      await act(async () => {
        events.dispatchEvent(new Event('loadingdone'));
      });
      expect(
        screen.getByRole(UI.fadeClampExpand('description').role, {
          name: UI.fadeClampExpand('description').name,
        }),
      ).toBeInTheDocument();
    } finally {
      unmount();
      fonts.addEventListener = add;
      fonts.removeEventListener = remove;
    }
  });

  it('[REQ-channel-027.S2] list mode clamps to maxHeight and toggles Show all / Show less without inner scrollbars', async () => {
    mockOverflow(320, 320);
    renderWithProviders(
      <FadeClamp mode="list" label="fields" maxHeight={120}>
        <div>Row 1</div>
        <div>Row 2</div>
        <div>Row 3</div>
        <div>Row 4</div>
      </FadeClamp>,
    );

    const expandBtn = await screen.findByRole(UI.fadeClampExpand('fields').role, {
      name: UI.fadeClampExpand('fields').name,
    });
    expect(expandBtn).toHaveTextContent('Show all');

    fireEvent.click(expandBtn);
    const collapseBtn = screen.getByRole(UI.fadeClampCollapse('fields').role, {
      name: UI.fadeClampCollapse('fields').name,
    });
    expect(collapseBtn).toHaveTextContent('Show less');
  });

  it('[REQ-channel-027.S2] ignores collapsed sub-glyph widths without showing Show all', () => {
    let width = 300;
    let natural = 20;
    let clamped = 20;
    let observer: ResizeObserverCallback | undefined;
    const observed: Element[] = [];

    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => natural);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('data-measure') === 'natural' ? natural : clamped;
    });
    vi.spyOn(window, 'ResizeObserver').mockImplementation(
      class {
        constructor(cb: ResizeObserverCallback) {
          observer = cb;
        }
        observe(target: Element) {
          observed.push(target);
        }
        unobserve() {}
        disconnect() {}
      },
    );

    renderWithProviders(
      <FadeClamp label="description" lines={2}>
        Plain-English breakdowns of public filings.
      </FadeClamp>,
    );

    const expand = () =>
      screen.queryByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      });
    const notifyNatural = () => {
      const target = observed.find((el) => el.getAttribute('data-measure') === 'natural');
      if (target && observer) observer([{ target } as ResizeObserverEntry], {} as ResizeObserver);
    };

    expect(expand()).not.toBeInTheDocument();

    // Collapsed 0px box (as in Chromium captureBeyondViewport 1px viewport pass).
    width = 0;
    natural = 792;
    clamped = 41;
    act(notifyNatural);
    expect(expand()).not.toBeInTheDocument();

    // Sub-glyph 1px box (narrower than 14px fontSize).
    width = 1;
    natural = 792;
    clamped = 41;
    act(notifyNatural);
    expect(expand()).not.toBeInTheDocument();

    // Real narrow width where text genuinely overflows: disclosure appears.
    width = 120;
    natural = 80;
    clamped = 40;
    act(notifyNatural);
    expect(expand()).toBeInTheDocument();

    // Collapsing while genuinely overflowing preserves state rather than flickering off.
    width = 0;
    natural = 20;
    clamped = 20;
    act(notifyNatural);
    expect(expand()).toBeInTheDocument();

    // Restoring to a wide fitting width clears the disclosure.
    width = 300;
    natural = 20;
    clamped = 20;
    act(notifyNatural);
    expect(expand()).not.toBeInTheDocument();
  });
});
