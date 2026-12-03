import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browserMock } from '../setup';
import {
  clearSyncError,
  getSyncErrors,
  pushSyncedGroup,
  SyncWriteError,
  writeSyncedGroup,
} from '../../src/lib/syncErrors';
import type { SyncedGroup } from '../../src/lib/model';

function makeGroup(url = 'https://a.example'): SyncedGroup {
  return {
    id: 'g1',
    title: 'Work',
    color: 'blue',
    collapsed: false,
    tabs: [{ url, title: 'A', index: 0 }],
    updatedAt: 1,
    updatedBy: 'device-1',
  };
}

const bigGroup = makeGroup(`https://a.example/${'x'.repeat(9000)}`);

beforeEach(() => {
  browserMock.storage.local.__reset();
  browserMock.storage.sync.__reset();
  vi.clearAllMocks();
  browserMock.management.getSelf.mockResolvedValue({ installType: 'normal' });
});

describe('pushSyncedGroup', () => {
  it('records an oversized group rejected by the browser', async () => {
    browserMock.storage.sync.set.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(pushSyncedGroup(bigGroup)).rejects.toBeInstanceOf(SyncWriteError);
    expect(await getSyncErrors()).toEqual({ g1: 'tooLarge' });
  });

  it('records any other rejected write', async () => {
    browserMock.storage.sync.set.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(pushSyncedGroup(makeGroup())).rejects.toThrow('writeFailed');
    expect(await getSyncErrors()).toEqual({ g1: 'writeFailed' });
  });

  it('forgets the error once a write succeeds', async () => {
    browserMock.storage.sync.set.mockRejectedValueOnce(new Error('QuotaExceededError'));
    await expect(pushSyncedGroup(makeGroup())).rejects.toThrow();

    await pushSyncedGroup(makeGroup());

    expect(await getSyncErrors()).toEqual({});
  });
});

describe('writeSyncedGroup', () => {
  it('throws without recording anything, for groups not shared yet', async () => {
    browserMock.storage.sync.set.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(writeSyncedGroup(bigGroup)).rejects.toThrow('tooLarge');
    expect(await getSyncErrors()).toEqual({});
  });
});

describe('clearSyncError', () => {
  it('ignores an unknown group', async () => {
    await clearSyncError('missing');

    expect(browserMock.storage.local.set).not.toHaveBeenCalled();
  });
});
