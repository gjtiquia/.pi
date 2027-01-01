import { afterEach, expect, test } from 'bun:test';
import type { Account, Draft, Post, Upload } from '../../model';
import { HttpError, type CreatePost, type Transport } from '../../transport';
import { openStore, eraseStore, sqlite, useTestStorage } from './tests/sqlite';

const account: Account = { id: 'demo', user: { id: 'me', username: 'alice' }, url: 'https://example.invalid' };
const channel = { channelId: 'town' };
const thread = { ...channel, rootId: 'root' };
const other = { channelId: 'other' };
const file = (name: string): Upload => ({ name, mime: 'text/plain', uri: `file:///app/${name}` });
const draft = (text: string, ...uploads: Upload[]): Draft => ({ text, uploads });
function post(id: string, fields: Partial<Post> = {}): Post {
  return { id, user_id: 'me', channel_id: 'town', root_id: '', message: id, create_at: 10, update_at: 10, ...fields };
}
const ids = (posts: Post[]) => posts.map(row => row.id);
const tick = () => new Promise<void>(resolve => setImmediate(() => resolve()));
const { stores } = useTestStorage();
const sent: CreatePost[] = [];
const uploaded: string[] = [];

function open(overrides: Partial<Transport> = {}, changed = () => {}, id = account.id) {
  const transport: Partial<Transport> = {
    async createAsync(value) {
      sent.push(value);
      return post(`confirmed-${sent.length}`, { ...value, pending_post_id: undefined });
    },
    async uploadAsync(_channelId, upload) {
      uploaded.push(upload.name);
      return `file-${upload.name}`;
    },
    ...overrides,
  };
  const store = openStore({ ...account, id }, transport as Transport, changed);
  stores.push(store);
  return store;
}

afterEach(() => { sent.length = uploaded.length = 0; });

test('account databases isolate history, drafts and pending work across reopen and erase', () => {
  let revisions = 0;
  const a = open({}, () => { revisions++; });
  a.put('draft:town:', draft('secret'));
  expect(revisions).toBe(0);
  a.merge([post('a')]);
  a.queue(other, draft('private'));
  expect(revisions).toBe(2);
  const b = open({}, undefined, 'another-account');
  expect(b.messages(channel, 10)).toEqual([]);
  expect(b.read('draft:town:', null)).toBeNull();
  expect(b.pendingCount()).toBe(0);
  b.merge([post('b')]);
  a.close();
  const reopened = open();
  expect(reopened.read<Draft | null>('draft:town:', null)).toEqual(draft('secret'));
  expect(ids(reopened.messages(channel, 10))).toEqual(['a']);
  expect(reopened.pendingCount()).toBe(1);
  eraseStore(account.id);
  eraseStore(account.id);
  const empty = open();
  expect(empty.pendingCount()).toBe(0);
  expect(empty.search('a')).toEqual([]);
  expect(b.post('b')).toEqual(post('b'));
});

test('bounded timelines separate roots and replies, retain thread context and break timestamp ties consistently', () => {
  const store = open();
  store.merge([post('root', { create_at: 1 }), post('third'), post('second'), post('first', { create_at: 2 }),
    post('answer', { root_id: 'root' }), post('older', { root_id: 'root', create_at: 3 }),
    post('different', { root_id: 'root', channel_id: 'other' })]);
  expect(ids(store.messages(channel, 2))).toEqual(['second', 'third']);
  expect(ids(store.messages(thread, 1))).toEqual(['root', 'answer']);
  expect(ids(store.messages({ ...other, rootId: 'root' }, 5))).toEqual(['different']);
  store.queue(thread, draft('pending reply'));
  expect(store.messages(thread, 3).map(row => row.message)).toEqual(['root', 'older', 'answer', 'pending reply']);
  expect(ids(store.messages(channel, 5))).toEqual(['root', 'first', 'second', 'third']);
});

test('new messages do not evict a reader even if a burst is larger than the window', () => {
  const store = open();
  store.merge(Array.from({ length: 120 }, (_, i) => post(String(i), { create_at: i + 1 })));
  expect(ids(store.messages(channel, 2))).toEqual(['118', '119']);
  const held = store.messages(channel, 2, '15');
  expect(held[0].id).toBe('14');
  expect(held.at(-1)?.id).toBe('119');
  expect(ids(store.messages(channel, 2, 'absent'))).toEqual(['118', '119']);
});

test('sparse saved roots do not skip the gap before a full page', () => {
  const store = open();
  const item = (n: number) => post(String(n), { create_at: n, update_at: n });
  store.merge([item(10)]);
  store.mergeChannelPage('town', [item(151), item(152)]);
  expect(ids(store.messages(channel, 10))).toEqual(['151', '152']);
  expect(store.post('10')?.message).toBe('10');
  store.mergeChannelPage('town', [item(149), item(150)], '151');
  expect(ids(store.messages(channel, 10))).toEqual(['149', '150', '151', '152']);
  store.mergeChannelPage('town', [item(1501), item(1502)]);
  expect(ids(store.messages(channel, 10))).toEqual(['1501', '1502']);
});

test('a complete thread drops vanished replies without losing racing events', () => {
  const store = open();
  const reply = (id: string) => post(id, { root_id: 'root' });
  store.merge([post('root'), reply('deleted'), reply('stays')]);
  const finish = store.beginThreadSync('town', 'root');
  store.merge([reply('arrived')]);
  finish([post('root'), reply('stays')]);
  expect(ids(store.messages(thread, 10))).toEqual(['root', 'arrived', 'stays']);
  expect(store.search('deleted')).toEqual([]);
});

test('edits, stale pages, tombstones and pins stay consistent with literal offline phrase search', () => {
  const store = open();
  const original = post('one', { message: 'Secret token', is_pinned: true });
  const edited = { ...original, update_at: 20, message: 'Hello "World" OR good morning' };
  store.merge([original, post('two', { message: 'World trip' }), post('extra', { channel_id: 'other', is_pinned: true })]);
  store.merge([edited, original]);
  expect(store.post('one')).toEqual(edited);
  expect(store.pins('town')).toEqual([edited]);
  expect(store.search('secret')).toEqual([]);
  expect(store.search(' hello wo ')).toEqual([edited]);
  expect(store.search('"world" OR')).toEqual([edited]);
  expect(store.search('   ')).toEqual([]);
  expect(store.search('"*()')).toEqual([]);
  store.merge([{ ...edited, delete_at: 21 }, edited]);
  expect(store.post('one')).toBeUndefined();
  expect(store.pins('town')).toEqual([]);
  expect(ids(store.search('world'))).toEqual(['two']);
  expect(ids(store.messages(channel, 5))).toEqual(['two']);
  const reopened = open();
  reopened.merge([original]);
  expect(reopened.post('one')).toBeUndefined();
});

test('queue commits the echo and draft removal atomically, supports editing and cancelling before dispatch', async () => {
  const store = open();
  store.put('draft:town:root', draft('reply'));
  store.put('draft:town:', draft('channel'));
  sqlite.exec("CREATE TRIGGER reject_clear BEFORE DELETE ON kv BEGIN SELECT RAISE(ABORT, 'full'); END;");
  expect(() => store.queue(thread, draft('reply'))).toThrow();
  expect(store.pendingCount()).toBe(0);
  expect(store.read<Draft | null>('draft:town:root', null)).toEqual(draft('reply'));
  sqlite.exec('DROP TRIGGER reject_clear');
  store.queue(thread, draft('reply'));
  store.queue(thread, draft('reply'));
  expect(store.read('draft:town:root', null)).toBeNull();
  expect(store.read<Draft | null>('draft:town:', null)).toEqual(draft('channel'));
  const [first, second] = store.messages(thread, 10);
  expect(first.id).not.toBe(second.id);
  expect(first.delivery).toBe('queued');
  store.editPending(second.id, 'edited');
  store.setOnline(true);
  store.cancel(first.id);
  await tick();
  expect(sent).toEqual([{ channel_id: 'town', root_id: 'root', pending_post_id: second.id, message: 'edited', file_ids: [] }]);
  expect(store.pendingCount()).toBe(0);
  expect(ids(store.messages(thread, 5))).toEqual(['confirmed-1']);
});

test('only the exact account, channel, thread and pending ID reconcile; echo wins over late HTTP failure', async () => {
  const request = Promise.withResolvers<Post>();
  const store = open({ createAsync: () => request.promise });
  store.queue(thread, draft('same'));
  const pending = store.messages(thread, 1)[0];
  store.setOnline(true);
  await tick();
  const echo = post('canonical', { root_id: 'root', message: 'same', pending_post_id: pending.id });
  store.merge([{ ...echo, id: 'wrong-room', channel_id: 'other' }, { ...echo, id: 'wrong-author', user_id: 'them' },
    { ...echo, id: 'wrong-root', root_id: '' }, { ...echo, pending_post_id: undefined }]);
  expect(store.pendingCount()).toBe(1);
  store.merge([echo, echo]);
  expect(store.pendingCount()).toBe(0);
  request.reject(new Error('timed out'));
  await tick();
  expect(store.pendingCount()).toBe(0);
  expect(ids(store.messages(thread, 10))).toEqual(['canonical', 'wrong-author']);
});

test('HTTP acknowledgement without pending ID converges with repeated echoes, even if a newer edit arrived first', async () => {
  const store = open();
  store.queue(channel, draft('sent'));
  const pending = store.messages(channel, 1)[0];
  const newer = post('confirmed-1', { message: 'newer', update_at: 20 });
  store.merge([newer]);
  store.setOnline(true);
  store.setOnline(true);
  await tick();
  expect(sent).toHaveLength(1);
  expect(store.pendingCount()).toBe(0);
  const echo = post('confirmed-1', { message: 'sent', pending_post_id: pending.id });
  store.merge([echo, echo]);
  expect(store.messages(channel, 10)).toEqual([newer]);
});

test('a failed local commit after server success keeps the pending row; only an exact later echo clears uncertainty', async () => {
  const store = open();
  sqlite.exec("CREATE TRIGGER reject_ack BEFORE INSERT ON posts BEGIN SELECT RAISE(ABORT, 'disk full'); END;");
  store.queue(channel, draft('same'));
  store.setOnline(true);
  await tick();
  expect(store.pendingCount()).toBe(1);
  expect(store.messages(channel, 1)[0].delivery).toBe('uncertain');
  sqlite.exec('DROP TRIGGER reject_ack');
  const restarted = open();
  restarted.setOnline(true);
  restarted.merge([post('confirmed-1', { message: 'same' })]);
  await tick();
  expect(sent).toHaveLength(1);
  expect(restarted.pendingCount()).toBe(1);
  restarted.merge([post('confirmed-1', sent[0])]);
  expect(restarted.pendingCount()).toBe(0);
  expect(ids(restarted.messages(channel, 5))).toEqual(['confirmed-1']);
});

test('failure blocks only the affected conversation; retry reuses the original ID and releases successors in order', async () => {
  const first = Promise.withResolvers<Post>();
  const store = open({ async createAsync(value) {
    sent.push(value);
    if (sent.length === 1) return first.promise;
    return post(`server-${sent.length}`, value);
  } });
  store.queue(channel, draft('head'));
  store.queue(channel, draft('later'));
  store.queue(thread, draft('reply'));
  store.queue(other, draft('other'));
  store.setOnline(true);
  await tick();
  expect(sent.map(value => value.message)).toEqual(['head', 'reply', 'other']);
  first.reject(new HttpError(403, 'permission denied'));
  await tick();
  const [head, later] = store.messages(channel, 10);
  expect(head.delivery).toBe('failed');
  expect(later.delivery).toBe('queued');
  store.editPending(head.id, 'fixed');
  store.retry(head.id);
  store.retry(head.id);
  await tick();
  expect(sent.slice(3).map(value => value.message)).toEqual(['fixed', 'later']);
  expect(sent[3].pending_post_id).toBe(head.id);
  expect(store.pendingCount()).toBe(0);
});

test.each(['network lost', '503', '408'])(
  'ambiguous POST (%s) is not replayed on reconnect or restart without explicit retry', async cause => {
    const error = cause === 'network lost' ? new Error(cause) : new HttpError(Number(cause), 'unconfirmed');
    const store = open({ async createAsync(value) { sent.push(value); throw error; } });
    store.queue(channel, draft('head'));
    store.queue(channel, draft('next'));
    store.setOnline(true);
    await tick();
    store.setOnline(false);
    store.setOnline(true);
    await tick();
    const restarted = open();
    restarted.setOnline(true);
    await tick();
    const [head] = restarted.messages(channel, 5);
    expect(head.delivery).toBe('uncertain');
    expect(sent).toHaveLength(1);
    restarted.retry(head.id);
    await tick();
    expect(sent.map(value => value.message)).toEqual(['head', 'head', 'next']);
    expect(sent[1]).toEqual(sent[0]);
  });

test('restart during POST fences old callbacks, recovers uncertainty and lets cancellation unblock the queue', async () => {
  const request = Promise.withResolvers<Post>();
  let changes = 0;
  const store = open({ createAsync: value => { sent.push(value); return request.promise; } }, () => { changes++; });
  store.queue(channel, draft('in flight'));
  store.queue(channel, draft('next'));
  store.setOnline(true);
  await tick();
  expect(store.messages(channel, 2)[0].delivery).toBe('sending');
  const restarted = open();
  const before = changes;
  restarted.setOnline(true);
  request.resolve(post('late', sent[0]));
  await tick();
  expect(changes).toBe(before);
  expect(sent).toHaveLength(1);
  expect(restarted.post('late')).toBeUndefined();
  const [head] = restarted.messages(channel, 2);
  expect(head.delivery).toBe('uncertain');
  restarted.cancel(head.id);
  await tick();
  expect(sent.map(value => value.message)).toEqual(['in flight', 'next']);
});

test('restart during upload resumes at the first missing file; late progress and completion cannot cross sessions', async () => {
  const upload = Promise.withResolvers<string>();
  let report: (ratio: number) => void = () => {};
  const store = open({ async uploadAsync(_channel, value, progress) {
    uploaded.push(value.name);
    if (value.name === 'first') return 'file-first';
    report = progress;
    progress(0.5);
    return upload.promise;
  } });
  store.queue(channel, draft('files', file('first'), file('second')));
  store.setOnline(true);
  await tick();
  const [pending] = store.messages(channel, 1);
  expect(pending.progress).toBe(0.75);
  expect(pending.file_ids).toEqual(['file-first']);
  store.close();
  const restarted = open();
  report(1);
  upload.resolve('ignored');
  await tick();
  expect(sent).toHaveLength(0);
  expect(restarted.messages(channel, 1)[0].delivery).toBe('queued');
  restarted.setOnline(true);
  await tick();
  expect(uploaded).toEqual(['first', 'second', 'second']);
  expect(sent[0].pending_post_id).toBe(pending.id);
  expect(sent[0].file_ids).toEqual(['file-first', 'file-second']);
});

test('upload errors are retryable; disconnect after upload commits IDs but waits to create', async () => {
  const upload = Promise.withResolvers<string>();
  const store = open({ async uploadAsync(_channel, value) {
    uploaded.push(value.name);
    if (uploaded.length === 1) throw new Error('network');
    return upload.promise;
  } });
  store.queue(channel, draft('attached', file('x')));
  store.setOnline(true);
  await tick();
  const [head] = store.messages(channel, 1);
  expect(head.delivery).toBe('failed');
  store.retry(head.id);
  await tick();
  store.setOnline(false);
  upload.resolve('f');
  await tick();
  expect(sent).toHaveLength(0);
  expect(store.messages(channel, 1)[0].delivery).toBe('queued');
  store.setOnline(true);
  await tick();
  expect(uploaded).toHaveLength(2);
  expect(sent[0].file_ids).toEqual(['f']);
});

test('revocation purges cached history and fences in-flight uploads, late pages and retries including after restart', async () => {
  const upload = Promise.withResolvers<string>();
  const store = open({ uploadAsync: () => upload.promise });
  store.merge([post('secret', { is_pinned: true }), post('kept', { channel_id: 'other' })]);
  store.queue(channel, draft('private', file('a')));
  store.queue(channel, draft('more'));
  store.setOnline(true);
  await tick();
  store.restrictTo(['other']);
  upload.resolve('f');
  await tick();
  expect(store.search('secret')).toEqual([]);
  expect(store.pins('town')).toEqual([]);
  expect(store.post('kept')).toBeDefined();
  const restarted = open();
  restarted.merge([post('secret')]);
  expect(restarted.post('secret')).toBeUndefined();
  const [head, next] = restarted.messages(channel, 5);
  expect(head.delivery).toBe('failed');
  expect(next.delivery).toBe('failed');
  restarted.setOnline(true);
  restarted.retry(head.id);
  expect(() => restarted.queue(channel, draft('not allowed'))).toThrow();
  await tick();
  expect(sent).toHaveLength(0);
  expect(uploaded).toHaveLength(0);
  expect(restarted.pendingCount()).toBe(2);
  restarted.restrictTo(['town', 'other']);
  restarted.retry(head.id);
  await tick();
  expect(sent.map(value => value.message)).toEqual(['private']);
  restarted.cancel(next.id);
  expect(restarted.pendingCount()).toBe(0);
});

test('partial HTTP success keeps only missing uploads across restart; retry creates a new file-only post', async () => {
  const store = open({ async createAsync(value) {
    sent.push(value);
    return post('original', {
      root_id: value.root_id, message: value.message, file_ids: ['file-d', 'unrelated'],
      metadata: { files: [{ id: 'file-b', name: 'b', mime_type: 'text/plain', size: 1 }] },
    });
  } });
  store.queue(thread, draft('send once', file('a'), file('b'), file('c'), file('d')));
  store.setOnline(true);
  await tick();
  expect(store.post('original')?.message).toBe('send once');
  expect(store.pendingCount()).toBe(1);
  expect(() => store.editPending(sent[0].pending_post_id, 'stale edit')).toThrow();

  const reopened = open({ async uploadAsync(_channel, upload) {
    uploaded.push(upload.name);
    return `new-${upload.name}`;
  } });
  reopened.setOnline(true);
  await tick();
  expect(sent).toHaveLength(1);
  const recovery = reopened.messages(thread, 10).find(row => row.delivery)!;
  expect(recovery).toMatchObject({ delivery: 'failed', message: '', uploads: [file('a'), file('c')], file_ids: [] });
  expect(recovery.error).toMatch(/attach|file/i);
  expect(recovery.progress).toBeUndefined();
  expect(recovery.id).not.toBe(sent[0].pending_post_id);
  reopened.retry(recovery.id);
  await tick();
  expect(uploaded).toEqual(['a', 'b', 'c', 'd', 'a', 'c']);
  expect(sent[1]).toEqual({ channel_id: 'town', root_id: 'root', message: '', pending_post_id: recovery.id,
    file_ids: ['new-a', 'new-c'] });
  expect(reopened.pendingCount()).toBe(0);
});

test('a socket acknowledgement without files survives duplicate events and late HTTP success without blind resend', async () => {
  const request = Promise.withResolvers<Post>();
  const store = open({ createAsync(value) { sent.push(value); return request.promise; } });
  store.queue(channel, draft('text saved', file('missing')));
  store.setOnline(true);
  await tick();
  const echo = post('canonical', { message: 'text saved', pending_post_id: sent[0].pending_post_id });
  store.merge([echo, echo]);
  const recovery = store.messages(channel, 10).find(row => row.delivery)!;
  expect(recovery).toMatchObject({ delivery: 'failed', message: '', uploads: [file('missing')], file_ids: [] });
  request.resolve(post('canonical', sent[0]));
  await tick();
  store.merge([echo]);
  store.setOnline(false);
  store.setOnline(true);
  await tick();
  expect(sent).toHaveLength(1);
  expect(store.messages(channel, 10).filter(row => row.delivery)).toEqual([recovery]);
  store.cancel(recovery.id);
  expect(store.pendingCount()).toBe(0);
});

test('metadata-only attachment confirmation and text-only confirmation leave no recovery rows', async () => {
  const store = open({ async createAsync(value) {
    sent.push(value);
    return post(`server-${sent.length}`, {
      message: value.message,
      metadata: value.file_ids.length ? { files: [{ id: value.file_ids[0], name: 'ok', mime_type: 'text/plain', size: 1 }] } : undefined,
    });
  } });
  store.queue(channel, draft('', file('ok')));
  store.queue(channel, draft('no files'));
  store.setOnline(true);
  await tick();
  expect(sent).toHaveLength(2);
  expect(store.pendingCount()).toBe(0);
});
