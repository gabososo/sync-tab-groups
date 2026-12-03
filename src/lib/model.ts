export interface SyncedContainer {
  name: string;
  color: string;
  icon: string;
}

export interface SyncedTab {
  url: string;
  title: string;
  index: number;
  customTitle?: string;
  /** `null`: outside any container. Absent: unknown (written by a version without container support). */
  container?: SyncedContainer | null;
}

export interface SyncedGroup {
  id: string;
  title: string;
  color: string;
  collapsed: boolean;
  tabs: SyncedTab[];
  updatedAt: number;
  updatedBy: string;
}

export const SYNCED_GROUP_KEY_PREFIX = 'group:';

export function syncedGroupKey(id: string): string {
  return `${SYNCED_GROUP_KEY_PREFIX}${id}`;
}

export function isSyncedGroupKey(key: string): boolean {
  return key.startsWith(SYNCED_GROUP_KEY_PREFIX);
}

export function syncedGroupIdFromKey(key: string): string {
  return key.slice(SYNCED_GROUP_KEY_PREFIX.length);
}

/**
 * Containers are identified by their name: color and icon only matter when the container
 * has to be created, so devices that disagree on them do not keep overwriting each other.
 */
export function containersEqual(a: SyncedContainer | null | undefined, b: SyncedContainer | null | undefined): boolean {
  return a?.name === b?.name && (a === undefined) === (b === undefined);
}

/** Whether a local tab's container satisfies a synced one; an unknown synced container accepts any. */
export function containerMatches(
  synced: SyncedContainer | null | undefined,
  local: SyncedContainer | null | undefined,
): boolean {
  return synced === undefined || synced?.name === local?.name;
}

export function tabsEqual(a: SyncedTab[], b: SyncedTab[]): boolean {
  if (a.length !== b.length) {
    return false;
  }

  return a.every((tabA, i) => {
    const tabB = b[i];
    return (
      tabB !== undefined &&
      tabA.url === tabB.url &&
      tabA.title === tabB.title &&
      tabA.index === tabB.index &&
      tabA.customTitle === tabB.customTitle &&
      containersEqual(tabA.container, tabB.container)
    );
  });
}

export interface TabUrlDiff {
  added: string[];
  removed: string[];
}

export function diffTabUrls(previous: SyncedTab[], current: SyncedTab[]): TabUrlDiff {
  const previousUrls = previous.map((tab) => tab.url);
  const currentUrls = current.map((tab) => tab.url);

  return {
    added: currentUrls.filter((url) => !previousUrls.includes(url)),
    removed: previousUrls.filter((url) => !currentUrls.includes(url)),
  };
}

export function groupContentEqual(a: SyncedGroup, b: SyncedGroup): boolean {
  return (
    a.title === b.title &&
    a.color === b.color &&
    a.collapsed === b.collapsed &&
    tabsEqual(a.tabs, b.tabs)
  );
}

export interface SyncedGroupSummary {
  id: string;
  title: string;
  tabCount: number;
  updatedAt: number;
  updatedBy: string;
}

/** Compact, log-friendly view of a synced group (no tab payload). */
export function summarizeGroup(group: SyncedGroup): SyncedGroupSummary {
  return {
    id: group.id,
    title: group.title,
    tabCount: group.tabs.length,
    updatedAt: group.updatedAt,
    updatedBy: group.updatedBy,
  };
}
