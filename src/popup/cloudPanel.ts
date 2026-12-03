import { formatKilobytes, getCloudUsage, resetCloudData } from '../lib/cloudStorage';
import { t } from '../lib/i18n';

function makeActionButton(label: string, onClick: () => void, danger = false): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.classList.toggle('danger', danger);
  button.addEventListener('click', onClick);
  return button;
}

export interface CloudPanel {
  /** To call when the view is displayed: drops any pending confirmation and renders. */
  open: () => void;
  /** Re-renders the view if it is the one displayed. */
  refresh: () => void;
}

/**
 * The cloud view: storage.sync usage and a reset action. It is independent from the group
 * list, so it stays usable even when corrupted cloud data prevents that list from rendering.
 */
export function createCloudPanel(panel: HTMLElement): CloudPanel {
  let confirming = false;
  let resetting = false;
  let errorMessage: string | null = null;
  let renderId = 0;

  async function render(): Promise<void> {
    const currentRender = ++renderId;
    const usage = await getCloudUsage().catch((error: unknown) => {
      console.error('Failed to read cloud usage', error);
      return null;
    });
    if (currentRender !== renderId) {
      return;
    }

    const heading = document.createElement('h1');
    heading.textContent = t('cloudPanelTitle');

    const text = document.createElement('p');
    text.textContent =
      usage === null
        ? t('cloudUsageUnavailable')
        : t('cloudUsage', [
            formatKilobytes(usage.usedBytes),
            formatKilobytes(usage.quotaBytes),
            String(Math.round(usage.ratio * 100)),
          ]);
    panel.replaceChildren(heading, text);

    if (usage !== null) {
      const bar = document.createElement('progress');
      bar.max = usage.quotaBytes;
      bar.value = usage.usedBytes;
      bar.classList.toggle('near-limit', usage.isNearLimit);
      panel.appendChild(bar);
    }

    if (errorMessage !== null) {
      const error = document.createElement('p');
      error.className = 'cloud-error';
      error.textContent = errorMessage;
      panel.appendChild(error);
    }

    const actions = document.createElement('div');
    actions.className = 'group-actions';
    if (confirming) {
      const warning = document.createElement('p');
      warning.textContent = t('cloudResetWarning');
      panel.appendChild(warning);

      const confirm = makeActionButton(t('cloudResetConfirm'), () => void reset(), true);
      const cancel = makeActionButton(t('buttonCancel'), () => {
        confirming = false;
        void render();
      });
      confirm.disabled = resetting;
      cancel.disabled = resetting;
      actions.append(confirm, cancel);
    } else {
      actions.appendChild(
        makeActionButton(
          t('cloudReset'),
          () => {
            confirming = true;
            errorMessage = null;
            void render();
          },
          true,
        ),
      );
    }
    panel.appendChild(actions);
  }

  async function reset(): Promise<void> {
    resetting = true;
    void render();
    try {
      await resetCloudData();
    } catch (error) {
      console.error('Failed to reset cloud data', error);
      errorMessage = t('cloudResetFailed');
    }
    resetting = false;
    confirming = false;
    await render();
  }

  return {
    open: () => {
      confirming = false;
      errorMessage = null;
      void render();
    },
    refresh: () => {
      if (!panel.hidden) {
        void render();
      }
    },
  };
}
