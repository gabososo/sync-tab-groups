import { describe, expect, it } from 'vitest';
import { computeMergeAdditions, computeReconcileActions, type LocalTabRef } from '../../src/lib/reconciler';
import type { SyncedTab } from '../../src/lib/model';

function tab(url: string, index: number, title = url): SyncedTab {
  return { url, title, index };
}

function urls(...list: string[]) {
  return list.map((url) => ({ url }));
}

const work = { name: 'Work', color: 'blue', icon: 'briefcase' };
const home = { name: 'Home', color: 'red', icon: 'circle' };

describe('container matching', () => {
  const url = 'https://a.example';

  it('replaces a tab open in another container', () => {
    const actions = computeReconcileActions([{ id: 1, url, container: home }], [{ ...tab(url, 0), container: work }]);

    expect(actions).toEqual([
      { type: 'removeTab', tabId: 1 },
      { type: 'createTab', url, title: url, groupIndex: 0, container: work },
    ]);
  });

  it('pairs identical URLs with the tab of the same container', () => {
    const local = [
      { id: 1, url, container: work },
      { id: 2, url, container: null },
    ];
    const remote = [
      { ...tab(url, 0), container: null },
      { ...tab(url, 1), container: work },
    ];

    expect(computeReconcileActions(local, remote)).toEqual([
      { type: 'moveTab', tabId: 2, groupIndex: 0 },
      { type: 'moveTab', tabId: 1, groupIndex: 1 },
    ]);
  });

  it('keeps a contained tab when the remote container is unknown', () => {
    const actions = computeReconcileActions([{ id: 1, url, container: work }], [tab(url, 0)]);

    expect(actions).toEqual([{ type: 'moveTab', tabId: 1, groupIndex: 0 }]);
  });

  it('matches containers by name even when color and icon differ', () => {
    const actions = computeReconcileActions(
      [{ id: 1, url, container: { ...work, color: 'green' } }],
      [{ ...tab(url, 0), container: work }],
    );

    expect(actions).toEqual([{ type: 'moveTab', tabId: 1, groupIndex: 0 }]);
  });

  it('merges a remote tab whose URL is only open in another container', () => {
    const remote = [{ ...tab(url, 0), container: work }];

    expect(computeMergeAdditions([{ url, container: null }], remote)).toEqual(remote);
    expect(computeMergeAdditions([{ url, container: work }], remote)).toEqual([]);
  });
});

describe('computeReconcileActions', () => {
  it('returns only moveTab actions when local already matches remote', () => {
    const local: LocalTabRef[] = [
      { id: 1, url: 'https://a.example' },
      { id: 2, url: 'https://b.example' },
    ];
    const remote = [tab('https://a.example', 0), tab('https://b.example', 1)];

    const actions = computeReconcileActions(local, remote);

    expect(actions).toEqual([
      { type: 'moveTab', tabId: 1, groupIndex: 0 },
      { type: 'moveTab', tabId: 2, groupIndex: 1 },
    ]);
  });

  it('creates a tab present remotely but missing locally', () => {
    const local: LocalTabRef[] = [{ id: 1, url: 'https://a.example' }];
    const remote = [tab('https://a.example', 0), tab('https://new.example', 1, 'New')];

    const actions = computeReconcileActions(local, remote);

    expect(actions).toContainEqual({ type: 'moveTab', tabId: 1, groupIndex: 0 });
    expect(actions).toContainEqual({ type: 'createTab', url: 'https://new.example', title: 'New', groupIndex: 1 });
  });

  it('removes a local tab absent from the remote state', () => {
    const local: LocalTabRef[] = [
      { id: 1, url: 'https://a.example' },
      { id: 2, url: 'https://gone.example' },
    ];
    const remote = [tab('https://a.example', 0)];

    const actions = computeReconcileActions(local, remote);

    expect(actions).toContainEqual({ type: 'removeTab', tabId: 2 });
    expect(actions).toContainEqual({ type: 'moveTab', tabId: 1, groupIndex: 0 });
  });

  it('emits removeTab actions before create/move actions', () => {
    const local: LocalTabRef[] = [{ id: 1, url: 'https://gone.example' }];
    const remote = [tab('https://new.example', 0)];

    const actions = computeReconcileActions(local, remote);

    expect(actions[0]).toEqual({ type: 'removeTab', tabId: 1 });
    expect(actions[1]).toEqual({ type: 'createTab', url: 'https://new.example', title: 'https://new.example', groupIndex: 0 });
  });

  it('reorders matched tabs to follow the remote order', () => {
    const local: LocalTabRef[] = [
      { id: 1, url: 'https://a.example' },
      { id: 2, url: 'https://b.example' },
    ];
    const remote = [tab('https://b.example', 0), tab('https://a.example', 1)];

    const actions = computeReconcileActions(local, remote);

    expect(actions).toEqual([
      { type: 'moveTab', tabId: 2, groupIndex: 0 },
      { type: 'moveTab', tabId: 1, groupIndex: 1 },
    ]);
  });

  it('matches duplicate URLs greedily in remote order rather than duplicating them', () => {
    const local: LocalTabRef[] = [
      { id: 1, url: 'https://dup.example' },
      { id: 2, url: 'https://dup.example' },
    ];
    const remote = [tab('https://dup.example', 0), tab('https://dup.example', 1)];

    const actions = computeReconcileActions(local, remote);

    expect(actions).toEqual([
      { type: 'moveTab', tabId: 1, groupIndex: 0 },
      { type: 'moveTab', tabId: 2, groupIndex: 1 },
    ]);
  });
});

describe('computeMergeAdditions', () => {
  it('returns nothing when every remote tab is already local', () => {
    const remote = [tab('https://a.example', 0), tab('https://b.example', 1)];

    expect(computeMergeAdditions(urls('https://a.example', 'https://b.example'), remote)).toEqual([]);
  });

  it('returns every remote tab when there is no overlap', () => {
    const remote = [tab('https://a.example', 0), tab('https://b.example', 1)];

    expect(computeMergeAdditions(urls('https://c.example'), remote)).toEqual(remote);
  });

  it('dedups on exact URL only and keeps remote order', () => {
    const remote = [
      tab('https://a.example', 0),
      tab('https://b.example', 1),
      tab('https://a.example/', 2),
    ];

    expect(computeMergeAdditions(urls('https://b.example'), remote)).toEqual([
      tab('https://a.example', 0),
      tab('https://a.example/', 2),
    ]);
  });

  it('handles duplicate local URLs', () => {
    const remote = [tab('https://a.example', 0), tab('https://new.example', 1, 'New')];

    expect(computeMergeAdditions(urls('https://a.example', 'https://a.example'), remote)).toEqual([
      tab('https://new.example', 1, 'New'),
    ]);
  });
});
