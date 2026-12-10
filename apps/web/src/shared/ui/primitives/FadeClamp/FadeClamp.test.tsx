import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../../test/render';
import { UI } from '../../lib/test-ids';
import { FadeClamp } from './FadeClamp';

function mockOverflow(scrollHeight: number, clientHeight: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(clientHeight);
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
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40);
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
});
