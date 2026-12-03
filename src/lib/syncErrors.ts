import browser from 'webextension-polyfill';
import { devLog } from './devLog';
import { syncedGroupKey, type SyncedGroup } from './model';
import { createSerialQueue } from './serialQueue';
import { setSyncedGroup } from './syncStorage';

/** Maximum size Firefox accepts for a single storage.sync item. */
export const SYNC_ITEM_QUOTA_BYTES = 8192;

export type SyncErrorReason = 'tooLarge' | 'writeFailed';

const ERRORS_KEY = 'syncErrors';
const enqueue = createSerialQueue();

type RawErrors = Record<string, SyncErrorReason>;

export async function getSyncErrors(): Promise<RawErrors> {
  const stored = await browser.storage.local.get(ERRORS_KEY);
  return (stored[ERRORS_KEY] as RawErrors | undefined) ?? {};
}

async function updateErrors(update: (errors: RawErrors) => boolean): Promise<void> {
  await enqueue(async () => {
    const errors = await getSyncErrors();
    if (update(errors)) {
      await browser.storage.local.set({ [ERRORS_KEY]: errors });
    }
  });
}

export async function clearSyncError(syncId: string): Promise<void> {
  await updateErrors((errors) => {
    if (!(syncId in errors)) {
      return false;
    }
    delete errors[syncId];
    return true;
  });
}

export async function clearAllSyncErrors(): Promise<void> {
  await enqueue(() => browser.storage.local.remove(ERRORS_KEY));
}

export function syncedGroupBytes(group: SyncedGroup): number {
  return new TextEncoder().encode(syncedGroupKey(group.id) + JSON.stringify(group)).length;
}

export function syncErrorReason(group: SyncedGroup): SyncErrorReason {
  return syncedGroupBytes(group) > SYNC_ITEM_QUOTA_BYTES ? 'tooLarge' : 'writeFailed';
}

export class SyncWriteError extends Error {
  constructor(
    readonly reason: SyncErrorReason,
    cause: unknown,
  ) {
    super(`storage.sync write failed (${reason}): ${String(cause)}`, { cause });
  }
}

/** Writes a group to the cloud, turning a rejection by the browser into a typed error. */
export async function writeSyncedGroup(group: SyncedGroup): Promise<void> {
  try {
    await setSyncedGroup(group);
  } catch (error) {
    const reason = syncErrorReason(group);
    devLog(`Écriture refusée pour "${group.title}"`, {
      reason,
      bytes: syncedGroupBytes(group),
      error: String(error),
    });
    throw new SyncWriteError(reason, error);
  }
}

/** Same as writeSyncedGroup for an already shared group: remembers the failure for the popup. */
export async function pushSyncedGroup(group: SyncedGroup): Promise<void> {
  try {
    await writeSyncedGroup(group);
  } catch (error) {
    if (error instanceof SyncWriteError) {
      await updateErrors((errors) => {
        errors[group.id] = error.reason;
        return true;
      });
    }
    throw error;
  }
  await clearSyncError(group.id);
}
