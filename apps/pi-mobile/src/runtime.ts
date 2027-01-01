import { AppState, ToastAndroid } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as Background from '../modules/pi-background';
import { openSession } from './accounts';
import { openStore } from './features/storage';
import { createWorkspace } from './features/workspace';
import { createFiles } from './features/workspace/files';
import type { Account, Preferences } from './model';

export type Runtime = ReturnType<typeof openRuntime>;

export function openRuntime(account: Account, notify: () => void) {
  const { api, token } = openSession(account);
  let closed = false;
  let frame: number | undefined;
  function changed() {
    if (closed || frame != null) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (!closed) notify();
    });
  }
  const files = createFiles(account.id, api);
  const store = openStore(account, api, changed);
  const workspace = createWorkspace({ account, api, store, changed, notice: text => ToastAndroid.show(text, ToastAndroid.LONG) });
  let available = true;
  let foreground = AppState.currentState !== 'background';
  let backgroundKey = '';

  function wakeOutbox(connected: boolean) {
    if (foreground || closed) return;
    void workspace.backgroundConnectionAsync(connected).catch(() => {
      // Membership could not be verified. Keep the queue until the next foreground sync.
    });
  }
  const connection = Background.onConnection(event => {
    if (event.accountId === account.id) wakeOutbox(event.connected);
  });

  function reconcile() {
    if (closed) return;
    // The native service handles background alerts. Don't mark new messages read in a hidden conversation.
    if (foreground && (account.demo || available)) workspace.start();
    else {
      workspace.pause();
      if (!account.demo && !foreground && available && Background.getStatus().connected) wakeOutbox(true);
    }
  }
  const listener = AppState.addEventListener('change', next => {
    foreground = next === 'active';
    backgroundKey = '';
    reconcile();
    changed();
  });
  const network = account.demo ? undefined : NetInfo.addEventListener(state => {
    const online = state.isConnected !== false;
    if (available === online) return;
    available = online;
    reconcile();
  });
  reconcile();

  function configureBackground(prefs: Preferences) {
    if (closed || !foreground) return;
    const muted = workspace.muted();
    const enabled = !account.demo && !workspace.expired() && prefs.background && Background.getStatus().notifications;
    const key = JSON.stringify([enabled, prefs.previews, muted]);
    if (key === backgroundKey) return;
    backgroundKey = key;
    if (!enabled) { Background.stop(); return; }
    Background.start({ accountId: account.id, url: account.url, token, userId: account.user.id,
      username: account.user.username, muted, previews: prefs.previews });
  }

  function close() {
    if (closed) return;
    closed = true;
    if (frame != null) cancelAnimationFrame(frame);
    listener.remove();
    network?.();
    connection?.remove();
    Background.stop();
    files.close();
    workspace.close();
  }

  return {
    account, close, configureBackground,
    pendingCount: store.pendingCount,
    snapshot: workspace.snapshot,
    keepAsync: files.keepAsync,
    downloadAsync: files.downloadAsync,
    async logoutAsync() {
      close();
      await api.logoutAsync();
    },
  };
}
