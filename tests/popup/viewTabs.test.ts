import { describe, expect, it, vi } from 'vitest';
import { setupViewTabs, type ViewTab } from '../../src/popup/viewTabs';

function makeEntry(onShow?: () => void) {
  let click = (): void => {};
  const attributes: Record<string, string> = {};
  return {
    entry: {
      tab: ({
        setAttribute: (name: string, value: string) => {
          attributes[name] = value;
        },
        addEventListener: (_type: string, listener: () => void) => {
          click = listener;
        },
      } as unknown) as ViewTab['tab'],
      view: { hidden: false },
      onShow,
    },
    attributes,
    click: () => click(),
  };
}

describe('setupViewTabs', () => {
  it('shows only the first view by default', () => {
    const onShow = vi.fn();
    const first = makeEntry();
    const second = makeEntry(onShow);

    setupViewTabs([first.entry, second.entry]);

    expect(first.entry.view.hidden).toBe(false);
    expect(second.entry.view.hidden).toBe(true);
    expect(first.attributes['aria-selected']).toBe('true');
    expect(onShow).not.toHaveBeenCalled();
  });

  it('switches views, never showing both', () => {
    const onShow = vi.fn();
    const first = makeEntry();
    const second = makeEntry(onShow);
    setupViewTabs([first.entry, second.entry]);

    second.click();

    expect(first.entry.view.hidden).toBe(true);
    expect(second.entry.view.hidden).toBe(false);
    expect(second.attributes['aria-selected']).toBe('true');
    expect(onShow).toHaveBeenCalledTimes(1);

    first.click();

    expect(first.entry.view.hidden).toBe(false);
    expect(second.entry.view.hidden).toBe(true);
  });
});
