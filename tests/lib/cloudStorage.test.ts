import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browserMock } from '../setup';
import { formatKilobytes, getCloudUsage, resetCloudData, SYNC_QUOTA_BYTES } from '../../src/lib/cloudStorage';
import { getAllMappings, setMapping } from '../../src/lib/localGroupMap';
import { getSnapshot, setSnapshot } from '../../src/lib/snapshot';
import type { SyncedGroup } from '../../src/lib/model';

const group: SyncedGroup = {
  id: 'g1',
  title: 'Work',
  color: 'blue',
  collapsed: false,
  tabs: [],
  updatedAt: 1,
  updatedBy: 'device-1',
};

beforeEach(() => {
  browserMock.storage.local.__reset();
  browserMock.storage.sync.__reset();
  vi.clearAllMocks();
  browserMock.management.getSelf.mockResolvedValue({ installType: 'normal' });
});

describe('getCloudUsage', () => {
  it('reports the bytes used against the quota', async () => {
    browserMock.storage.sync.getBytesInUse.mockResolvedValueOnce(SYNC_QUOTA_BYTES / 4);

    expect(await getCloudUsage()).toEqual({
      usedBytes: SYNC_QUOTA_BYTES / 4,
      quotaBytes: SYNC_QUOTA_BYTES,
      ratio: 0.25,
      isNearLimit: false,
    });
  });

  it('flags a usage close to the quota', async () => {
    browserMock.storage.sync.getBytesInUse.mockResolvedValueOnce(SYNC_QUOTA_BYTES * 0.8);

    expect((await getCloudUsage()).isNearLimit).toBe(true);
  });
});

describe('formatKilobytes', () => {
  it('formats with at most one decimal', () => {
    expect(formatKilobytes(0, 'en')).toBe('0');
    expect(formatKilobytes(1536, 'en')).toBe('1.5');
    expect(formatKilobytes(SYNC_QUOTA_BYTES, 'en')).toBe('100');
  });
});

describe('resetCloudData', () => {
  it('wipes the cloud storage, mappings and snapshots', async () => {
    await browserMock.storage.sync.set({ 'group:g1': group, garbage: 'corrupted' });
    await browserMock.storage.local.set({ deviceId: 'device-1' });
    await setMapping(42, 'g1');
    await setSnapshot('g1', group);

    await resetCloudData();

    expect(await browserMock.storage.sync.get(null)).toEqual({});
    expect(await getAllMappings()).toEqual([]);
    expect(await getSnapshot('g1')).toBeUndefined();
    expect(await browserMock.storage.local.get('deviceId')).toEqual({ deviceId: 'device-1' });
    expect(browserMock.tabs.remove).not.toHaveBeenCalled();
  });
});
