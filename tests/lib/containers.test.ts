import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browserMock } from '../setup';
import { createTabInContainer, describeContainer, resolveCookieStoreId } from '../../src/lib/containers';
import { openGroup } from '../../src/lib/groupActions';
import { readLocalGroupState } from '../../src/lib/localState';

const work = { name: 'Work', color: 'blue', icon: 'briefcase' };

beforeEach(() => {
  browserMock.storage.local.__reset();
  vi.resetAllMocks();
  browserMock.management.getSelf.mockResolvedValue({ installType: 'normal' });
});

describe('describeContainer', () => {
  it('returns null outside any container', async () => {
    expect(await describeContainer(undefined)).toBeNull();
    expect(await describeContainer('firefox-default')).toBeNull();
    expect(await describeContainer('firefox-private')).toBeNull();
  });

  it('keeps only the portable properties', async () => {
    browserMock.contextualIdentities.get.mockResolvedValue({ ...work, cookieStoreId: 'firefox-container-1' });

    expect(await describeContainer('firefox-container-1')).toEqual(work);
  });

  it('returns undefined when the container cannot be read', async () => {
    browserMock.contextualIdentities.get.mockRejectedValue(new Error('disabled'));

    expect(await describeContainer('firefox-container-1')).toBeUndefined();
  });
});

describe('resolveCookieStoreId', () => {
  it('prefers the same-name container with the same look', async () => {
    browserMock.contextualIdentities.query.mockResolvedValue([
      { ...work, color: 'red', cookieStoreId: 'firefox-container-1' },
      { ...work, cookieStoreId: 'firefox-container-2' },
    ]);

    expect(await resolveCookieStoreId(work)).toBe('firefox-container-2');
    expect(browserMock.contextualIdentities.create).not.toHaveBeenCalled();
  });

  it('creates the missing container once for concurrent lookups', async () => {
    const identities: unknown[] = [];
    browserMock.contextualIdentities.query.mockImplementation(async () => [...identities]);
    browserMock.contextualIdentities.create.mockImplementation(async () => {
      const identity = { ...work, cookieStoreId: 'firefox-container-3' };
      identities.push(identity);
      return identity;
    });

    const ids = await Promise.all([resolveCookieStoreId(work), resolveCookieStoreId(work)]);

    expect(ids).toEqual(['firefox-container-3', 'firefox-container-3']);
    expect(browserMock.contextualIdentities.create).toHaveBeenCalledTimes(1);
    expect(browserMock.contextualIdentities.create).toHaveBeenCalledWith(work);
  });
});

describe('createTabInContainer', () => {
  it('falls back to a regular tab when containers are unavailable', async () => {
    browserMock.contextualIdentities.query.mockRejectedValue(new Error('disabled'));
    browserMock.tabs.create.mockResolvedValue({ id: 1 });

    await createTabInContainer({ url: 'https://a.example' }, work);

    expect(browserMock.tabs.create).toHaveBeenCalledWith({ url: 'https://a.example' });
  });
});

describe('group capture and restore', () => {
  it('records the container of each tab', async () => {
    browserMock.tabGroups.get.mockResolvedValue({ id: 7, title: 'G', color: 'grey', collapsed: false });
    browserMock.tabs.query.mockResolvedValue([
      { id: 1, index: 0, url: 'https://a.example', title: 'A', cookieStoreId: 'firefox-container-1' },
      { id: 2, index: 1, url: 'https://b.example', title: 'B', cookieStoreId: 'firefox-default' },
    ]);
    browserMock.contextualIdentities.get.mockResolvedValue(work);

    const state = await readLocalGroupState(7, 'sync-1', 'device-1');

    expect(state.tabs.map((tab) => tab.container)).toEqual([work, null]);
  });

  it('opens synced tabs in their container', async () => {
    browserMock.windows.getCurrent.mockResolvedValue({ id: 1 });
    browserMock.contextualIdentities.query.mockResolvedValue([{ ...work, cookieStoreId: 'firefox-container-5' }]);
    browserMock.tabs.create.mockResolvedValue({ id: 3 });
    browserMock.tabs.group.mockResolvedValue(7);

    await openGroup('sync-1', {
      id: 'sync-1',
      title: 'G',
      color: 'grey',
      collapsed: false,
      tabs: [{ url: 'https://a.example', title: 'A', index: 0, container: work }],
      updatedAt: 1,
      updatedBy: 'device-2',
    });

    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: 'https://a.example',
      windowId: 1,
      active: false,
      cookieStoreId: 'firefox-container-5',
    });
  });
});
