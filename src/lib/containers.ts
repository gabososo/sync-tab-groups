import browser from 'webextension-polyfill';
import type { Tabs } from 'webextension-polyfill';
import { devLog } from './devLog';
import type { SyncedContainer } from './model';

const NON_CONTAINER_STORE_IDS = ['firefox-default', 'firefox-private'];

/**
 * Describes the container a local tab lives in: `null` outside any container, `undefined`
 * when the container cannot be read. The cookieStoreId itself differs between devices and
 * is therefore never synced.
 */
export async function describeContainer(cookieStoreId: string | undefined): Promise<SyncedContainer | null | undefined> {
  if (cookieStoreId === undefined || NON_CONTAINER_STORE_IDS.includes(cookieStoreId)) {
    return null;
  }

  try {
    const { name, color, icon } = await browser.contextualIdentities.get(cookieStoreId);
    return { name, color, icon };
  } catch (error) {
    devLog('Container could not be read', { cookieStoreId, error: String(error) });
    return undefined;
  }
}

async function findOrCreateContainer(container: SyncedContainer): Promise<string> {
  const sameName = await browser.contextualIdentities.query({ name: container.name });
  const match =
    sameName.find((identity) => identity.color === container.color && identity.icon === container.icon) ?? sameName[0];

  if (match !== undefined) {
    return match.cookieStoreId;
  }

  const created = await browser.contextualIdentities.create({ ...container });
  devLog(`Container "${container.name}" created on this device`);
  return created.cookieStoreId;
}

// Lookups run one at a time: two groups applied concurrently would otherwise both miss a
// container and create it twice.
let pendingLookup: Promise<unknown> = Promise.resolve();

export function resolveCookieStoreId(container: SyncedContainer): Promise<string> {
  const lookup = pendingLookup.then(() => findOrCreateContainer(container));
  pendingLookup = lookup.catch(() => undefined);
  return lookup;
}

/**
 * Opens a tab in the requested container. Falls back to a regular tab when that is not
 * possible (containers disabled, private window...) so the synced tab is never lost.
 */
export async function createTabInContainer(
  properties: Tabs.CreateCreatePropertiesType,
  container: SyncedContainer | null | undefined,
): Promise<Tabs.Tab> {
  if (container) {
    try {
      const cookieStoreId = await resolveCookieStoreId(container);
      return await browser.tabs.create({ ...properties, cookieStoreId });
    } catch (error) {
      devLog(`Tab could not be opened in container "${container.name}"`, { error: String(error) });
    }
  }

  return browser.tabs.create(properties);
}
