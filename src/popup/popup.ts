import browser from 'webextension-polyfill';
import {
  closeGroup,
  deleteGroupEverywhere,
  findLocalNameConflicts,
  forceSyncNow,
  listSyncedGroups,
  listUnsharedLocalGroups,
  openGroup,
  shareGroup,
  type LocalGroupInfo,
  type SyncedGroupInfo,
} from '../lib/groupActions';
import { DEBUG_LOG_KEY } from '../lib/devLog';
import { buildDebugDump } from '../lib/diagnostics';
import { isDebugMode, setDebugMode } from '../lib/devMode';
import { createTripleClickDetector } from './debugToggle';
import { runMergeChoice, type MergeChoice } from './conflictChoice';
import { SyncWriteError, type SyncErrorReason } from '../lib/syncErrors';
import { setupViewTabs } from './viewTabs';
import { createCloudPanel, type CloudPanel } from './cloudPanel';
import { t } from '../lib/i18n';

const appElement = document.getElementById('app');
if (appElement === null) {
  throw new Error('#app not found');
}
const app: HTMLElement = appElement;

function section(title: string): HTMLElement {
  const wrapper = document.createElement('section');
  const heading = document.createElement('h1');
  heading.textContent = title;
  wrapper.appendChild(heading);
  return wrapper;
}

function emptyRow(text: string): HTMLElement {
  const div = document.createElement('div');
  div.className = 'empty';
  div.textContent = text;
  return div;
}

function groupRow(colorName: string, name: string, tabCount: number, buttons: HTMLButtonElement[]): HTMLElement {
  const row = document.createElement('div');
  row.className = 'group';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'group-title';

  const dot = document.createElement('span');
  dot.className = 'group-color';
  dot.style.backgroundColor = colorName;
  dot.style.color = colorName;
  titleWrap.appendChild(dot);

  const nameSpan = document.createElement('span');
  nameSpan.className = 'group-name';
  nameSpan.textContent = name || t('untitledGroup');
  titleWrap.appendChild(nameSpan);

  const countSpan = document.createElement('span');
  countSpan.className = 'group-count';
  countSpan.textContent = `(${tabCount})`;
  titleWrap.appendChild(countSpan);

  row.appendChild(titleWrap);

  const actions = document.createElement('div');
  actions.className = 'group-actions';
  for (const button of buttons) {
    actions.appendChild(button);
  }
  row.appendChild(actions);

  return row;
}

function syncErrorMessage(reason: SyncErrorReason): string {
  return t(reason === 'tooLarge' ? 'syncErrorTooLarge' : 'syncErrorWriteFailed');
}

function syncErrorRow(reason: SyncErrorReason): HTMLElement {
  const div = document.createElement('div');
  div.className = 'sync-error';
  div.setAttribute('role', 'alert');
  div.textContent = syncErrorMessage(reason);
  return div;
}

function reportActionError(error: unknown): void {
  console.error('Group action failed', error);
  if (error instanceof SyncWriteError) {
    showToast(syncErrorMessage(error.reason));
  }
  scheduleRender();
}

function makeButton(label: string, onClick: () => void, variant?: 'danger'): HTMLButtonElement {
  const button = document.createElement('button');
  button.textContent = label;
  if (variant !== undefined) {
    button.classList.add(variant);
  }
  button.addEventListener('click', () => {
    button.disabled = true;
    onClick();
  });
  return button;
}

async function render(): Promise<void> {
  const [localGroups, syncedGroups] = await Promise.all([listUnsharedLocalGroups(), listSyncedGroups()]);

  const openGroups = syncedGroups.filter((info) => info.localGroupId !== undefined);
  const closedGroups = syncedGroups.filter((info) => info.localGroupId === undefined);

  app.innerHTML = '';
  app.appendChild(renderLocalSection(localGroups));
  app.appendChild(renderOpenSection(openGroups));
  app.appendChild(renderClosedSection(closedGroups));
}

// A single popup action (share/open/close/delete) can trigger several storage writes
// (e.g. storage.sync + the local mapping + the snapshot), each firing its own
// storage.onChanged event. Without coalescing, that fans out into multiple concurrent
// render() calls racing on the same DOM, which is what caused the list to flicker/
// duplicate before settling. This queues at most one extra render while one is in flight.
let renderInFlight = false;
let renderPending = false;

function scheduleRender(): void {
  if (renderInFlight) {
    renderPending = true;
    return;
  }

  renderInFlight = true;
  render()
    .catch((error: unknown) => {
      console.error('Failed to render popup', error);
    })
    .finally(() => {
      renderInFlight = false;
      if (renderPending) {
        renderPending = false;
        scheduleRender();
      }
    });
}

function renderLocalSection(groups: LocalGroupInfo[]): HTMLElement {
  const el = section(t('sectionLocalGroups'));
  if (groups.length === 0) {
    el.appendChild(emptyRow(t('emptyLocalGroups')));
    return el;
  }

  for (const group of groups) {
    const shareBtn = makeButton(t('buttonShare'), () => {
      void shareGroup(group.localGroupId).then(scheduleRender, reportActionError);
    });
    el.appendChild(groupRow(group.color, group.title, group.tabCount, [shareBtn]));
  }

  return el;
}

function renderOpenSection(groups: SyncedGroupInfo[]): HTMLElement {
  const el = section(t('sectionOpenGroups'));
  if (groups.length === 0) {
    el.appendChild(emptyRow(t('emptyOpenGroups')));
    return el;
  }

  for (const info of groups) {
    const localGroupId = info.localGroupId;
    if (localGroupId === undefined) {
      continue;
    }
    const closeBtn = makeButton(t('buttonClose'), () => {
      void closeGroup(localGroupId).then(scheduleRender);
    });
    const deleteBtn = makeButton(
      t('buttonDelete'),
      () => {
        void deleteGroupEverywhere(info.syncId, info.group.title).then(scheduleRender);
      },
      'danger',
    );
    el.appendChild(groupRow(info.group.color, info.group.title, info.group.tabs.length, [closeBtn, deleteBtn]));
    if (info.syncError !== undefined) {
      el.appendChild(syncErrorRow(info.syncError));
    }
  }

  return el;
}

// Expanded same-name conflict area under a closed group's row. Held at module scope so
// it survives the full-DOM rerenders triggered by scheduleRender.
let expandedConflict: { syncId: string; conflicts: LocalGroupInfo[] } | null = null;
let conflictTarget: number | null = null;

function closeConflictArea(): void {
  expandedConflict = null;
  conflictTarget = null;
  scheduleRender();
}

function renderConflictChoice(info: SyncedGroupInfo, conflicts: LocalGroupInfo[]): HTMLElement {
  const area = document.createElement('div');
  area.className = 'conflict-choice';

  const needsPick = conflicts.length > 1 && conflictTarget === null;

  if (needsPick) {
    const heading = document.createElement('p');
    heading.textContent = t('mergePickLocalHeading');
    area.appendChild(heading);

    const actions = document.createElement('div');
    actions.className = 'group-actions';
    for (const conflict of conflicts) {
      actions.appendChild(
        makeButton(`${conflict.title || t('untitledGroup')} (${conflict.tabCount})`, () => {
          conflictTarget = conflict.localGroupId;
          scheduleRender();
        }),
      );
    }
    area.appendChild(actions);
    return area;
  }

  const target = conflictTarget ?? conflicts[0]?.localGroupId;
  if (target === undefined) {
    return area;
  }

  const heading = document.createElement('p');
  heading.textContent = t('mergeConflictHeading', [info.group.title]);
  area.appendChild(heading);

  const choose = (choice: MergeChoice): void => {
    void runMergeChoice(choice, info, target).then(closeConflictArea, (error: unknown) => {
      reportActionError(error);
      closeConflictArea();
    });
  };

  const actions = document.createElement('div');
  actions.className = 'group-actions';
  actions.appendChild(makeButton(t('mergeChoiceRenameLocal'), () => choose('renameLocal')));
  actions.appendChild(makeButton(t('mergeChoiceKeepLocal'), () => choose('keepLocal')));
  actions.appendChild(makeButton(t('mergeChoiceKeepCloud'), () => choose('keepCloud')));
  actions.appendChild(makeButton(t('mergeChoiceMerge'), () => choose('merge')));
  actions.appendChild(makeButton(t('buttonCancel'), closeConflictArea, 'danger'));
  area.appendChild(actions);

  return area;
}

function renderClosedSection(groups: SyncedGroupInfo[]): HTMLElement {
  const el = section(t('sectionClosedGroups'));
  if (groups.length === 0) {
    el.appendChild(emptyRow(t('emptyClosedGroups')));
    return el;
  }

  for (const info of groups) {
    const openBtn = makeButton(t('buttonOpen'), () => {
      void findLocalNameConflicts(info.group.title).then((conflicts) => {
        if (conflicts.length === 0) {
          void openGroup(info.syncId, info.group).then(scheduleRender);
          return;
        }
        expandedConflict = { syncId: info.syncId, conflicts };
        conflictTarget = null;
        scheduleRender();
      });
    });
    const deleteBtn = makeButton(
      t('buttonDelete'),
      () => {
        void deleteGroupEverywhere(info.syncId, info.group.title).then(scheduleRender);
      },
      'danger',
    );
    el.appendChild(groupRow(info.group.color, info.group.title, info.group.tabs.length, [openBtn, deleteBtn]));

    if (info.syncError !== undefined) {
      el.appendChild(syncErrorRow(info.syncError));
    }

    if (expandedConflict?.syncId === info.syncId) {
      el.appendChild(renderConflictChoice(info, expandedConflict.conflicts));
    }
  }

  return el;
}

browser.storage.onChanged.addListener((changes) => {
  // The persisted debug log is rewritten on every devLog(): reacting to it would loop,
  // since rendering itself logs.
  if (Object.keys(changes).every((key) => key === DEBUG_LOG_KEY)) {
    return;
  }
  scheduleRender();
  cloudPanel?.refresh();
});

function setupViews(): CloudPanel | undefined {
  const groupsTab = document.getElementById('tab-groups');
  const cloudTab = document.getElementById('tab-cloud');
  const cloudView = document.getElementById('cloud-panel');
  if (groupsTab === null || cloudTab === null || cloudView === null) {
    return undefined;
  }

  const panel = createCloudPanel(cloudView);
  groupsTab.textContent = t('tabGroups');
  cloudTab.textContent = t('tabCloud');
  setupViewTabs([
    { tab: groupsTab, view: app },
    { tab: cloudTab, view: cloudView, onShow: panel.open },
  ]);
  return panel;
}

const cloudPanel = setupViews();

const brandVersion = document.getElementById('brand-version');
if (brandVersion !== null) {
  brandVersion.textContent = `v${browser.runtime.getManifest().version}`;
}

const TOAST_DURATION_MS = 2500;

function showToast(message: string): void {
  document.querySelector('.toast')?.remove();

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), TOAST_DURATION_MS);
}

const brandIcon = document.querySelector('.brand-icon');
const debugBadge = document.getElementById('debug-badge');

function showDebugBadge(enabled: boolean): void {
  if (debugBadge !== null) {
    debugBadge.hidden = !enabled;
  }
}

void isDebugMode().then(showDebugBadge);

async function dumpDebugState(): Promise<void> {
  const dump = await buildDebugDump();
  const json = JSON.stringify(dump, null, 2);
  console.log('[sync-tab-group] debug dump', dump);

  let copied = false;
  try {
    await navigator.clipboard.writeText(json);
    copied = true;
  } catch {
    // clipboard unavailable: the console output above is the fallback
  }
  showToast(t(copied ? 'debugDumpDone' : 'debugDumpConsoleOnly'));
}

debugBadge?.addEventListener('click', () => {
  void dumpDebugState().catch((error: unknown) => {
    console.error('Failed to build debug dump', error);
  });
});

if (brandIcon !== null) {
  const isTripleClick = createTripleClickDetector();
  brandIcon.addEventListener('click', () => {
    if (!isTripleClick()) {
      return;
    }
    void isDebugMode()
      .then(async (current) => {
        await setDebugMode(!current);
        showDebugBadge(!current);
        if (!current) {
          showToast(t('debugModeEnabled'));
        }
        console.log(`[sync-tab-group] debug mode ${!current ? 'enabled' : 'disabled'}`);
      })
      .catch((error: unknown) => {
        console.error('Failed to toggle debug mode', error);
      });
  });
}

const syncNowButton = document.getElementById('sync-now');
if (syncNowButton instanceof HTMLButtonElement) {
  syncNowButton.title = t('syncNowTitle');
  syncNowButton.setAttribute('aria-label', t('syncNowTitle'));
  syncNowButton.addEventListener('click', () => {
    syncNowButton.disabled = true;
    void forceSyncNow()
      .then(scheduleRender)
      .catch((error: unknown) => {
        console.error('Failed to force sync', error);
      })
      .finally(() => {
        syncNowButton.disabled = false;
      });
  });
}

scheduleRender();
