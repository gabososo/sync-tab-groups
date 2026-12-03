import browser from 'webextension-polyfill';
import type { TabGroups, Tabs } from 'webextension-polyfill';
import { createTabInContainer, describeContainer } from './containers';
import { containerMatches, type SyncedContainer, type SyncedGroup, type SyncedTab } from './model';
import { applyRemoteCustomTitle } from './tabTitle';

export interface LocalTabContent {
  url: string;
  container?: SyncedContainer | null;
}

export interface LocalTabRef extends LocalTabContent {
  id: number;
}

export type ReconcileAction =
  | { type: 'removeTab'; tabId: number }
  | { type: 'createTab'; url: string; title: string; groupIndex: number; container?: SyncedContainer | null }
  | { type: 'moveTab'; tabId: number; groupIndex: number };

/**
 * Pure diff: matches local tabs to remote tabs by URL and container (first unmatched match wins,
 * greedy in remote order), so duplicate URLs and reordering are handled deterministically.
 */
export function computeReconcileActions(localTabs: LocalTabRef[], remoteTabs: SyncedTab[]): ReconcileAction[] {
  const remaining = localTabs.map((tab) => ({ ...tab, matched: false }));
  const matchedByRemoteIndex = new Map<number, LocalTabRef>();

  remoteTabs.forEach((remoteTab, i) => {
    const match = remaining.find(
      (tab) => !tab.matched && tab.url === remoteTab.url && containerMatches(remoteTab.container, tab.container),
    );
    if (match) {
      match.matched = true;
      matchedByRemoteIndex.set(i, match);
    }
  });

  const actions: ReconcileAction[] = [];

  for (const tab of remaining) {
    if (!tab.matched) {
      actions.push({ type: 'removeTab', tabId: tab.id });
    }
  }

  remoteTabs.forEach((remoteTab, i) => {
    const match = matchedByRemoteIndex.get(i);
    if (match) {
      actions.push({ type: 'moveTab', tabId: match.id, groupIndex: i });
    } else {
      actions.push({
        type: 'createTab',
        url: remoteTab.url,
        title: remoteTab.title,
        groupIndex: i,
        ...(remoteTab.container !== undefined && { container: remoteTab.container }),
      });
    }
  });

  return actions;
}

/**
 * Pure diff for merging (never deletes): returns the remote tabs whose URL is not
 * already present locally in the same container, keeping the remote relative order. Used when two same-named
 * groups are combined and every local tab must be preserved.
 */
export function computeMergeAdditions(localTabs: LocalTabContent[], remoteTabs: SyncedTab[]): SyncedTab[] {
  return remoteTabs.filter(
    (remoteTab) =>
      !localTabs.some((tab) => tab.url === remoteTab.url && containerMatches(remoteTab.container, tab.container)),
  );
}

export async function toLocalTabRefs(tabs: Tabs.Tab[]): Promise<LocalTabRef[]> {
  return Promise.all(
    tabs
      .filter((tab): tab is Tabs.Tab & { id: number } => tab.id !== undefined)
      .map(async (tab) => ({
        id: tab.id,
        url: tab.url ?? '',
        container: await describeContainer(tab.cookieStoreId),
      })),
  );
}

export async function applyRemoteGroup(
  localGroupId: number,
  remoteGroup: SyncedGroup,
  onAction?: (action: ReconcileAction) => void,
): Promise<void> {
  const tabGroup = await browser.tabGroups.get(localGroupId);
  const localTabs = await browser.tabs.query({ groupId: localGroupId });
  const sorted = [...localTabs].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const localRefs = await toLocalTabRefs(sorted);

  const actions = computeReconcileActions(localRefs, remoteGroup.tabs);
  actions.forEach((action) => onAction?.(action));

  // Create (and group) the incoming tabs *before* removing the obsolete local ones.
  // If every current local tab is obsolete (e.g. the remote content diverged completely
  // after a "keep my tabs" merge on another device), removing first would empty the group
  // and the browser would destroy it mid-reconcile, dropping the new tabs on the floor.
  const tabIdByGroupIndex = new Map<number, number>();
  for (const action of actions) {
    if (action.type === 'createTab') {
      const created = await createTabInContainer(
        { url: action.url, windowId: tabGroup.windowId, active: false },
        action.container,
      );
      if (created.id !== undefined) {
        await browser.tabs.group({ tabIds: created.id, groupId: localGroupId });
        tabIdByGroupIndex.set(action.groupIndex, created.id);
      }
    } else if (action.type === 'moveTab') {
      tabIdByGroupIndex.set(action.groupIndex, action.tabId);
    }
  }

  for (const action of actions) {
    if (action.type === 'removeTab') {
      await browser.tabs.remove(action.tabId);
    }
  }

  const remainingTabs = await browser.tabs.query({ groupId: localGroupId });
  const baseIndex =
    remainingTabs.length > 0
      ? Math.min(...remainingTabs.map((tab) => tab.index ?? 0))
      : (await browser.tabs.query({ windowId: tabGroup.windowId })).length;

  for (const [groupIndex, tabId] of [...tabIdByGroupIndex.entries()].sort((a, b) => a[0] - b[0])) {
    await browser.tabs.move(tabId, { index: baseIndex + groupIndex });
  }

  for (const [groupIndex, tabId] of tabIdByGroupIndex) {
    await applyRemoteCustomTitle(tabId, remoteGroup.tabs[groupIndex]?.customTitle);
  }

  await browser.tabGroups.update(localGroupId, {
    title: remoteGroup.title,
    color: remoteGroup.color as TabGroups.Color,
    collapsed: remoteGroup.collapsed,
  });
}

/**
 * The local-group mapping can go stale (browser crash, forced quit, service worker
 * suspended mid-event) leaving a localGroupId that no longer points to a real tabGroup.
 * Callers use this to detect that before acting on a possibly-orphaned mapping.
 */
export async function localGroupExists(localGroupId: number): Promise<boolean> {
  try {
    await browser.tabGroups.get(localGroupId);
    return true;
  } catch {
    return false;
  }
}

export async function closeLocalGroup(localGroupId: number): Promise<void> {
  const tabs = await browser.tabs.query({ groupId: localGroupId });
  const ids = tabs.map((tab) => tab.id).filter((id): id is number => id !== undefined);
  if (ids.length > 0) {
    await browser.tabs.remove(ids);
  }
}
