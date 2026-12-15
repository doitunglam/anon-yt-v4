import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureRowRhythm } from './row-rhythm';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function row(top: number, height: number, valueTop: number, stacked: boolean): HTMLElement {
  const root = document.createElement('div');
  root.setAttribute('data-layout', stacked ? 'stacked' : 'inline');
  const name = document.createElement('div');
  const value = document.createElement('div');
  name.setAttribute('role', 'cell');
  value.setAttribute('role', 'cell');
  name.textContent = 'Name';
  value.textContent = 'Value';
  root.append(name, value);
  document.body.append(root);
  for (const [element, y, h] of [
    [root, top, height],
    [name, top, 20],
    [value, valueTop, 20],
  ] as const) {
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, y, 100, h));
    element.style.lineHeight = '20px';
    element.style.fontSize = '14px';
  }
  return root;
}

function mockTextRects(): void {
  vi.spyOn(document, 'createRange').mockImplementation(() => {
    let node: Node;
    return {
      selectNodeContents(target: Node) {
        node = target;
      },
      getClientRects() {
        return [node.parentElement!.getBoundingClientRect()] as unknown as DOMRectList;
      },
      getBoundingClientRect() {
        return node.parentElement!.getBoundingClientRect();
      },
    } as Range;
  });
}

describe('row rhythm', () => {
  it('[REQ-series-ui-004.S3] accepts equal stacked rows and rejects unequal or overlapping cells', () => {
    mockTextRects();
    const first = row(0, 44, 24, true);
    const second = row(50, 44, 74, true);
    expect(measureRowRhythm({ rows: [first, second] })).toEqual([]);
    vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 50, 100, 50));
    expect(measureRowRhythm({ rows: [first, second] }).join(' ')).toContain('tall');
    vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 50, 100, 44));
    vi.spyOn(second.children[1]!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 60, 100, 20),
    );
    expect(measureRowRhythm({ rows: [first, second] }).join(' ')).toContain('overlap');
  });

  it('[RULE-row-rhythm] still rejects a second line in an inline row', () => {
    mockTextRects();
    const valid = row(0, 20, 0, false);
    expect(measureRowRhythm({ rows: [valid] })).toEqual([]);
    const inline = row(0, 44, 24, false);
    expect(measureRowRhythm({ rows: [inline] }).join(' ')).toContain('second line');
  });
});
