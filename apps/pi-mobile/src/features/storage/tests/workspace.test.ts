import { expect, test } from 'bun:test';
import { openStore, useTestStorage } from './sqlite';
import { createDemoTransport, demoAccount } from '../../demo';
import { createWorkspace } from '../../workspace';
import type { Post } from '../../../model';

const { stores } = useTestStorage();
const tick = () => new Promise<void>(resolve => setImmediate(() => resolve()));

test('an offline thread reply survives closing the account and drains once after membership reconciliation', async () => {
  const persisted = new Map<string, unknown>();
  function launch() {
    const api = createDemoTransport({
      read<T>(key: string, fallback: T) { return (persisted.get(key) as T) ?? fallback; },
      put(key, value) { persisted.set(key, value); },
    });
    const store = openStore(demoAccount, api, () => {});
    stores.push(store);
    return createWorkspace({ account: demoAccount, store, api, changed() {}, notice: message => { throw new Error(message); } });
  }

  const first = launch();
  first.start();
  await tick();
  const target = { channelId: 'demo-release', rootId: 'demo-release-checklist' };
  first.snapshot().watch(target);
  await tick();
  first.pause();
  first.snapshot().send(target, { text: 'sent while offline', uploads: [] });
  first.close();

  const second = launch();
  const cached = second.snapshot();
  expect(cached.rooms.find(room => room.id === target.channelId)?.title).toBe('Release');
  expect(cached.messages(target, 20).at(-1)?.delivery).toBe('queued');
  expect(cached.messages(target, 20)[0]?.id).toBe(target.rootId);
  second.start();
  await tick();
  second.snapshot().watch(target);
  await tick();
  const copies = second.snapshot().messages(target, 20).filter(post => post.message === 'sent while offline');
  expect(copies).toHaveLength(1);
  expect(copies[0].delivery).toBeUndefined();
  expect(second.snapshot().search('sent while offline').map(row => row.id)).toEqual([copies[0].id]);
  second.close();
});

test('in-app permalinks target a specific reply; external links never enter the signed-in transport', async () => {
  const api = createDemoTransport();
  const store = openStore(demoAccount, api, () => {});
  stores.push(store);
  const workspace = createWorkspace({ account: demoAccount, store, api, changed() {}, notice() {} });
  workspace.start();
  await tick();
  const view = workspace.snapshot();
  const reply = await api.postAsync('demo-release-reply');
  const url = view.permalink(reply);
  const expected = { channelId: reply.channel_id, rootId: reply.root_id, focusId: reply.id };
  expect(await view.resolvePermalinkAsync(url)).toEqual(expected);
  store.merge([reply]);
  api.postAsync = async () => { throw new Error('Unexpected network access'); };
  expect(await view.resolvePermalinkAsync(url)).toEqual(expected);
  expect(await view.resolvePermalinkAsync('https://demo.invalid.example/field-notes/pl/unknown')).toBeUndefined();
  expect(await view.resolvePermalinkAsync('https://demo.invalid/another-team/pl/unknown')).toBeUndefined();
  workspace.close();
});

test('a late first sync cannot replace cached access after pausing or re-enable offline delivery', async () => {
  const api = createDemoTransport();
  const directory = await api.directoryAsync();
  const deferred = Promise.withResolvers<typeof directory>();
  api.directoryAsync = () => deferred.promise;
  const store = openStore(demoAccount, api, () => {});
  stores.push(store);
  const workspace = createWorkspace({ account: demoAccount, store, api, changed() {}, notice() {} });
  workspace.start();
  await tick();
  workspace.pause();
  store.queue({ channelId: 'demo-general' }, { text: 'offline', uploads: [] });
  deferred.resolve(directory);
  await tick();
  expect(workspace.snapshot().rooms).toEqual([]);
  expect(store.pendingCount()).toBe(1);
  workspace.close();
});


test('a late read timer cannot acknowledge cached or unfocused messages before a full catch-up', async () => {
  const api = createDemoTransport();
  const seen: number[] = [];
  api.readAsync = async (_channel, _thread, _team, timestamp) => { seen.push(timestamp!); };
  const history = await api.threadAsync('demo-release-checklist');
  const delayed = Promise.withResolvers<Post[]>();
  api.threadAsync = () => delayed.promise;
  const store = openStore(demoAccount, api, () => {});
  stores.push(store);
  const workspace = createWorkspace({ account: demoAccount, store, api, changed() {}, notice() {} });
  workspace.start();
  await tick();
  const view = workspace.snapshot();
  const target = { channelId: history[0].channel_id, rootId: history[0].id };
  const unfocus = view.watch(target);
  store.merge(history);
  const latest = history.at(-1)!;
  expect(await view.markReadAsync(target, latest.id)).toBe(false);
  expect(seen).toEqual([]);
  delayed.resolve(history);
  await tick();
  expect(await view.markReadAsync(target, latest.id)).toBe(true);
  unfocus();
  expect(await view.markReadAsync(target, latest.id)).toBe(false);
  expect(seen).toEqual([latest.create_at]);
  const root = history[0];
  expect(workspace.snapshot().threads.some(item => item.post.id === root.id)).toBe(true);
  store.merge([{ ...root, delete_at: root.update_at + 1 }]);
  expect(workspace.snapshot().threads.some(item => item.post.id === root.id)).toBe(false);
  workspace.close();
});

test('reconnecting the native listener can wake a background queue but only for a joined channel', async () => {
  const api = createDemoTransport();
  const store = openStore(demoAccount, api, () => {});
  stores.push(store);
  const workspace = createWorkspace({ account: demoAccount, store, api, changed() {}, notice() {} });
  store.queue({ channelId: 'demo-general' }, { text: 'available', uploads: [] });
  store.queue({ channelId: 'gone' }, { text: 'not a member', uploads: [] });
  await workspace.backgroundConnectionAsync(true);
  await tick();
  expect(store.pendingCount()).toBe(1);
  expect(store.search('available').some(row => row.message === 'available')).toBe(true);
  expect(store.messages({ channelId: 'gone' }, 1)[0].delivery).toBe('failed');
  workspace.close();
});
