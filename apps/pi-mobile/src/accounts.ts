import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { demoAccount, createDemoTransport } from './features/demo';
import { createTransport, loginAsync } from './features/mattermost';
import { eraseStore } from './features/storage';
import { eraseFiles } from './features/workspace/files';
import type { Account, Preferences } from './model';
import type { Login } from './transport';

export type Device = { accounts: Account[]; active?: string; setupDone: boolean; prefs: Preferences };
const key = 'device-v1';
const demoPrefix = 'demo:';
const tokenKey = (id: string) => `mattermost.${id}`;

export function loadDevice(): Device {
  const value = Storage.getItemSync(key);
  return value ? JSON.parse(value) : {
    accounts: [], setupDone: false,
    prefs: { theme: 'system', compact: false, fontSize: 16, background: false, previews: false },
  };
}

export function saveDevice(device: Device) {
  Storage.setItemSync(key, JSON.stringify(device));
}

export async function authenticateAsync(input: Login | 'demo', accounts: Account[], signal: AbortSignal): Promise<Account> {
  if (input === 'demo') return demoAccount;
  const session = await loginAsync(input);
  if (signal.aborted) throw new Error('Login cancelled.');
  const known = accounts.find(account => account.url === session.url && account.user.id === session.user.id && !account.demo);
  const id = known?.id ?? randomUUID();
  SecureStore.setItem(tokenKey(id), session.token);
  const { username, first_name, last_name, nickname } = session.user;
  return { id, url: session.url, user: { id: session.user.id, username, first_name, last_name, nickname } };
}

export function openSession(account: Account) {
  if (account.demo) return {
    api: createDemoTransport({
      read(key, fallback) {
        const data = Storage.getItemSync(demoPrefix + key);
        return data ? JSON.parse(data) : fallback;
      },
      put(key, value) { Storage.setItemSync(demoPrefix + key, JSON.stringify(value)); },
    }),
    token: '',
  };
  const token = SecureStore.getItem(tokenKey(account.id));
  if (!token) throw new Error('Sign in again to unlock this account.');
  return { api: createTransport({ token, url: account.url, user: account.user }), token };
}

export async function eraseAccountAsync(account: Account) {
  if (account.demo) {
    for (const name of Storage.getAllKeysSync()) if (name.startsWith(demoPrefix)) Storage.removeItemSync(name);
  } else {
    await SecureStore.deleteItemAsync(tokenKey(account.id));
  }
  eraseStore(account.id);
  eraseFiles(account.id);
}
