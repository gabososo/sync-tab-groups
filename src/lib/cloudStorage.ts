import browser from 'webextension-polyfill';
import { devLog } from './devLog';
import { clearAllMappings } from './localGroupMap';
import { clearAllSnapshots } from './snapshot';
import { clearAllSyncErrors } from './syncErrors';

/** Total storage.sync quota Firefox grants to each extension. */
export const SYNC_QUOTA_BYTES = 102_400;

export const SYNC_WARNING_RATIO = 0.8;

export interface CloudUsage {
  usedBytes: number;
  quotaBytes: number;
  ratio: number;
  isNearLimit: boolean;
}

export async function getCloudUsage(): Promise<CloudUsage> {
  const usedBytes = await browser.storage.sync.getBytesInUse(null);
  const ratio = usedBytes / SYNC_QUOTA_BYTES;

  return { usedBytes, quotaBytes: SYNC_QUOTA_BYTES, ratio, isNearLimit: ratio >= SYNC_WARNING_RATIO };
}

export function formatKilobytes(bytes: number, locale?: string): string {
  return (bytes / 1024).toLocaleString(locale, { maximumFractionDigits: 1 });
}

/**
 * Wipes everything stored in the cloud, including unreadable entries. Open tabs are left
 * untouched: their groups simply become plain local groups. Mappings go first so that a
 * pending local sync cannot write a group back right after the wipe.
 */
export async function resetCloudData(): Promise<void> {
  await clearAllMappings();
  await clearAllSnapshots();
  await clearAllSyncErrors();
  await browser.storage.sync.clear();
  devLog('Données cloud réinitialisées');
}
