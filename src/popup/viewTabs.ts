export interface ViewTab {
  tab: Pick<HTMLElement, 'setAttribute' | 'addEventListener'>;
  view: Pick<HTMLElement, 'hidden'>;
  onShow?: () => void;
}

/** Wires a tab bar so that exactly one view is visible; the first one is shown by default. */
export function setupViewTabs(entries: ViewTab[]): void {
  const select = (selected: ViewTab): void => {
    for (const entry of entries) {
      entry.view.hidden = entry !== selected;
      entry.tab.setAttribute('aria-selected', String(entry === selected));
    }
    selected.onShow?.();
  };

  for (const entry of entries) {
    entry.tab.addEventListener('click', () => select(entry));
  }

  const first = entries[0];
  if (first !== undefined) {
    select(first);
  }
}
