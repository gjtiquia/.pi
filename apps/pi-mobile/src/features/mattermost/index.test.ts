import { afterEach, beforeEach, expect, test, vi } from 'bun:test';
import type { Channel, Post } from '../../model';
import { HttpError, type Connection, type SocketUpdate } from '../../transport';
import { createTransport, loginAsync } from './index';

const host = 'https://chat.example.invalid';
const session = { url: `${host}/work`, token: 'test-token', user: { id: 'me1', username: 'demo' } };
const api = `${session.url}/api/v4`;
const realFetch = fetch;
const realSocket = WebSocket;
let calls: { url: string; init?: RequestInit }[];

function mockFetch(respond: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, init });
    return respond(url, init);
  }) as typeof fetch;
}

function post(id: string, root_id = '', create_at = 123): Post {
  return { id, root_id, channel_id: 'town', user_id: 'me1', message: id, create_at, update_at: create_at };
}

function postList(posts: Post[], extra: Record<string, unknown> = {}) {
  return Response.json({ order: posts.map(p => p.id), posts: Object.fromEntries(posts.map(p => [p.id, p])), ...extra });
}

class MockSocket {
  static instances: MockSocket[] = [];
  onopen?: (() => void) | null;
  onmessage?: ((e: { data: string }) => void) | null;
  onclose?: (() => void) | null;
  sent: unknown[] = [];
  closed = false;
  constructor(readonly url: string) { MockSocket.instances.push(this); }
  open() { this.onopen?.(); }
  message(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  send(message: string) { this.sent.push(JSON.parse(message)); }
  close() { this.closed = true; }
}

beforeEach(() => {
  calls = [];
  MockSocket.instances = [];
  globalThis.WebSocket = MockSocket as unknown as typeof WebSocket;
  mockFetch(url => { throw new Error(`Unexpected mock request: ${url}`); });
});
afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = realFetch;
  globalThis.WebSocket = realSocket;
});

test('password and MFA login use the HTTPS subpath and only the returned Token header', async () => {
  mockFetch(() => Response.json(session.user, { headers: { Token: session.token } }));
  const result = await loginAsync({ url: '  HTTPS://chat.example.invalid/work/// ', login: 'demo', password: 'test-pass', mfa: '123456' });
  expect(result).toEqual(session);
  expect(calls[0]?.url).toBe(`${api}/users/login`);
  expect(calls[0]?.init).toMatchObject({ method: 'POST', redirect: 'manual', credentials: 'omit' });
  expect(new Headers(calls[0]?.init?.headers).has('Authorization')).toBe(false);
  expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ login_id: 'demo', password: 'test-pass', token: '123456' });
});

test('token login verifies /users/me and refuses an HTTP redirect', async () => {
  mockFetch(() => Response.redirect('https://other.example.invalid/api/v4/users/me', 307));
  await expect(loginAsync({ url: 'chat.example.invalid', token: ' test-token ' })).rejects.toMatchObject({ status: 307 });
  expect(calls.map(call => call.url)).toEqual([`${host}/api/v4/users/me`]);
  expect(new Headers(calls[0]?.init?.headers).get('Authorization')).toBe('Bearer test-token');
});

test('rejects credential-bearing, ambiguous and insecure addresses before network I/O', async () => {
  for (const url of ['http://chat.example.invalid', 'https://user:secret@chat.example.invalid', 'https:///chat.example.invalid',
    '//chat.example.invalid', 'https://chat.example.invalid?token=test', 'https://chat.example.invalid/#a', 'chat.example.invalid\\a',
    'https://chat.example.invalid:99999', 'https://%65xample.invalid']) {
    await expect(loginAsync({ url, token: 'test-token' })).rejects.toThrow('HTTPS');
  }
  expect(calls).toEqual([]);
});

test('directory keeps all teams, deduplicates teamless DMs and follows member pages', async () => {
  const teams = [{ id: 'red', name: 'red', display_name: 'Red' }, { id: 'blue', name: 'blue', display_name: 'Blue' }];
  const dm: Channel = { id: 'dm', name: 'me1__user', team_id: '', display_name: '', type: 'D', last_post_at: 123 };
  const member = { channel_id: 'dm', msg_count: 9, mention_count: 2, notify_props: { mark_unread: 'mention' } };
  mockFetch(raw => {
    const url = new URL(raw);
    switch (url.pathname) {
      case '/work/api/v4/users/me/teams': return Response.json(teams);
      case '/work/api/v4/users/me/channels': return Response.json([dm, dm, { ...dm, id: 'town', type: 'O', team_id: 'red' },
        { ...dm, id: 'water', type: 'P', team_id: 'blue' }, { ...dm, id: 'archived', delete_at: 123 }]);
      case '/work/api/v4/users/me/channel_members': {
        if (url.searchParams.get('page') === '0') {
          return Response.json(Array.from({ length: Number(url.searchParams.get('per_page')) }, (_, n) => ({ ...member, channel_id: `room${n}` })));
        }
        return Response.json([member]);
      }
      case '/work/api/v4/users/me/preferences': return Response.json([
        { category: 'favorite_channel', name: 'dm', value: 'true' },
        { category: 'favorite_channel', name: 'not-favorite', value: 'false' },
        { category: 'flagged_post', name: 'post1', value: 'true' },
      ]);
      default: throw new Error(`Unexpected path: ${url.pathname}`);
    }
  });

  const directory = await createTransport(session).directoryAsync();
  expect(directory.teams).toEqual(teams);
  expect(directory.channels.map(channel => channel.id)).toEqual(['dm', 'town', 'water']);
  expect(directory.members.find(item => item.channel_id === 'dm')).toEqual({ ...member, last_viewed_at: 0 });
  expect(directory.members.some(item => item.channel_id === 'room0')).toBe(true);
  expect(directory.favorites).toEqual(['dm']);
  expect(directory.saved).toEqual(['post1']);
});

test('thread pagination uses reply time and ID, preserving root and wire order without duplicates', async () => {
  const p1 = post('first', 'root', 42);
  const p2 = post('next', 'root', 42);
  const root = post('root');
  mockFetch(raw => {
    const url = new URL(raw);
    expect(url.pathname).toBe('/work/api/v4/posts/root/thread');
    expect(url.searchParams.get('direction')).toBe('down');
    if (!url.searchParams.has('fromPost')) return postList([root, p1], { has_next: true });
    expect(url.searchParams.get('fromPost')).toBe('first');
    expect(url.searchParams.get('fromCreateAt')).toBe('42');
    return postList([root, p2], { has_next: false });
  });
  expect(await createTransport(session).threadAsync('root')).toEqual([root, p1, p2]);
});

test('rejects a thread snapshot when the server advertises another page but repeats the cursor', async () => {
  const reply = post('reply', 'root');
  mockFetch(() => postList([post('root'), reply], { has_next: true }));
  await expect(createTransport(session).threadAsync('root')).rejects.toThrow('invalid thread page');
  expect(calls).toHaveLength(2);
});

test('rejects a filtered or ambiguous thread page instead of returning a partial snapshot', async () => {
  const root = post('root');
  const reply = post('reply', 'root');
  mockFetch(raw => new URL(raw).searchParams.has('fromPost') ? postList([root], { has_next: true })
    : postList([root, reply], { has_next: true }));
  await expect(createTransport(session).threadAsync('root')).rejects.toThrow('pagination did not advance');

  mockFetch(() => postList([root, reply]));
  await expect(createTransport(session).threadAsync('root')).rejects.toThrow('complete thread page');

  mockFetch(() => postList([], { first_inaccessible_post_time: 123 }));
  await expect(createTransport(session).threadAsync('root')).rejects.toThrow('not accessible');
});

test('mutation routes distinguish channel/thread read and unread, preferences, notification props and reactions', async () => {
  mockFetch(() => new Response(null, { status: 204 }));
  const transport = createTransport(session);
  await transport.readAsync('town');
  await transport.readAsync('town', 'root', 'team', 1700000000123);
  await transport.unreadAsync('p');
  await transport.unreadAsync('reply', 'root', 'team');
  await expect(transport.readAsync('town', 'root', 'team')).rejects.toThrow('timestamp');
  await expect(transport.unreadAsync('reply', 'root')).rejects.toThrow('team');
  await transport.preferenceAsync('favorite_channel', 'town', true);
  await transport.preferenceAsync('flagged_post', 'p', false);
  await transport.muteAsync('town', true);
  await transport.setChannelPushAsync('town', 'all');
  await transport.reactAsync('p', 'wave', false);
  await transport.reactAsync('p', 'wave', true);
  await transport.pinAsync('p', false);
  await transport.deleteAsync('p');
  await transport.logoutAsync();
  expect(calls.map(({ url, init }) => [init?.method, url.slice(api.length),
    init?.body ? JSON.parse(String(init.body)) : null])).toEqual([
    ['POST', '/channels/members/me/view', { channel_id: 'town', collapsed_threads_supported: true }],
    ['PUT', '/users/me/teams/team/threads/root/read/1700000000123', null],
    ['POST', '/users/me/posts/p/set_unread', { collapsed_threads_supported: true }],
    ['POST', '/users/me/teams/team/threads/root/set_unread/reply', null],
    ['PUT', '/users/me/preferences', [{ user_id: 'me1', category: 'favorite_channel', name: 'town', value: 'true' }]],
    ['POST', '/users/me/preferences/delete', [{ user_id: 'me1', category: 'flagged_post', name: 'p', value: 'true' }]],
    ['PUT', '/channels/town/members/me1/notify_props', { mark_unread: 'mention' }],
    ['PUT', '/channels/town/members/me1/notify_props', { push: 'all' }],
    ['POST', '/reactions', { user_id: 'me1', post_id: 'p', emoji_name: 'wave' }],
    ['DELETE', '/users/me/posts/p/reactions/wave', null],
    ['POST', '/posts/p/unpin', null],
    ['DELETE', '/posts/p', null],
    ['POST', '/users/logout', null],
  ]);
});

test('create preserves pending_post_id, reports definite HTTP errors, and never retries a timeout', async () => {
  vi.useFakeTimers();
  const value = { channel_id: 'town', root_id: '', message: 'hello', pending_post_id: 'local1', file_ids: [] };
  const transport = createTransport(session);
  mockFetch(() => Response.json({ message: 'rejected' }, { status: 403 }));
  await expect(transport.createAsync(value)).rejects.toBeInstanceOf(HttpError);

  mockFetch(() => new Promise(() => {}));
  const timedOut = transport.createAsync(value).catch(error => error);
  vi.advanceTimersByTime(60_000);
  const error = await timedOut;
  expect(error).not.toBeInstanceOf(HttpError);
  expect(error.message).toContain('timed out');
  expect(calls).toHaveLength(2);
  expect(calls[1]?.init?.signal?.aborted).toBe(true);
  expect(calls.map(({ url, init }) => [url, init?.method, JSON.parse(String(init?.body))])).toEqual([
    [`${api}/posts`, 'POST', value], [`${api}/posts`, 'POST', value],
  ]);
});

test('upload reads local bytes without authorization and authenticates only the official file request', async () => {
  mockFetch((raw, init) => {
    if (raw === 'blob:mock-file') {
      expect(new Headers(init?.headers).has('Authorization')).toBe(false);
      return new Response('hello');
    }
    expect(raw).toBe(`${api}/files?channel_id=town&filename=hello%20world.txt`);
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe('hello');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-token');
    return Response.json({ file_infos: [{ id: 'file1' }] }, { status: 201 });
  });
  const progress: number[] = [];
  const transport = createTransport(session);
  expect(await transport.uploadAsync('town', { uri: 'blob:mock-file', mime: 'text/plain', name: 'hello world.txt' }, ratio => progress.push(ratio))).toBe('file1');
  expect(progress).toEqual([0, 1]);
  expect(transport.download('file1')).toEqual({ url: `${api}/files/file1`, headers: { Authorization: 'Bearer test-token' } });
  expect(() => transport.download('https://other.example.invalid/file')).toThrow('path segment');
  expect(() => transport.download('..')).toThrow('path segment');
});

test('close aborts active REST and upload requests, blocks new I/O, and leaves authenticated logout available', async () => {
  const uploadStarted = Promise.withResolvers<void>();
  mockFetch(url => {
    if (url === `${api}/users/logout`) return new Response(null, { status: 204 });
    if (url === 'blob:mock-file') return new Response('hello');
    if (url.startsWith(`${api}/files?`)) uploadStarted.resolve();
    // Deliberately ignore abort so this exercises the transport's rejection fence.
    return new Promise(() => {});
  });
  const transport = createTransport(session);
  const read = transport.postsAsync('town').catch(error => error);
  const progress: number[] = [];
  const file = { uri: 'blob:mock-file', mime: 'text/plain', name: 'hello.txt' };
  const upload = transport.uploadAsync('town', file, ratio => progress.push(ratio)).catch(error => error);
  await uploadStarted.promise;
  transport.close();

  expect(await read).toEqual(new Error('Mattermost transport is closed.'));
  expect(await upload).toEqual(new Error('Mattermost transport is closed.'));
  expect(calls.map(call => call.init?.signal?.aborted)).toEqual([true, true, true]);
  await expect(transport.postsAsync('town')).rejects.toThrow('closed');
  await expect(transport.uploadAsync('town', file, ratio => progress.push(ratio))).rejects.toThrow('closed');
  expect(() => transport.download('file1')).toThrow('closed');
  expect(progress).toEqual([0]);
  expect(calls).toHaveLength(3);

  await transport.logoutAsync();
  expect(calls[3]).toMatchObject({ url: `${api}/users/logout`, init: { method: 'POST' } });
  expect(new Headers(calls[3]?.init?.headers).get('Authorization')).toBe('Bearer test-token');
  expect(calls[3]?.init?.signal?.aborted).toBe(false);
});

test('close rejects an upload still reading local bytes and never sends the resulting bytes', async () => {
  const reading = Promise.withResolvers<void>();
  const bytes = Promise.withResolvers<ArrayBuffer>();
  mockFetch(url => {
    if (url !== 'blob:mock-file') throw new Error('No HTTP upload should start.');
    const response = new Response();
    response.arrayBuffer = () => {
      reading.resolve();
      return bytes.promise;
    };
    return response;
  });
  const transport = createTransport(session);
  const progress: number[] = [];
  const upload = transport.uploadAsync('town', { uri: 'blob:mock-file', mime: 'text/plain', name: 'hello.txt' },
    ratio => progress.push(ratio)).catch(error => error);
  await reading.promise;
  transport.close();

  expect(await upload).toEqual(new Error('Mattermost transport is closed.'));
  expect(calls[0]?.init?.signal?.aborted).toBe(true);
  bytes.resolve(new ArrayBuffer(10));
  await Bun.sleep(0);
  expect(calls.map(call => call.url)).toEqual(['blob:mock-file']);
  expect(progress).toEqual([0]);
});

test('socket waits for authentication, dispatches events, refreshes after a gap and stops reconnecting on unsubscribe', async () => {
  vi.useFakeTimers();
  mockFetch(() => Response.json(session.user));
  const statuses: Connection[] = [];
  const updates: SocketUpdate[] = [];
  const stop = createTransport(session).subscribe(status => statuses.push(status), event => updates.push(event));
  const first = MockSocket.instances[0]!;
  expect(first.url).toBe('wss://chat.example.invalid/work/api/v4/websocket');
  first.open();
  expect(statuses).toEqual(['connecting']);
  expect(first.sent).toEqual([{ seq: 1, action: 'authentication_challenge', data: { token: 'test-token' } }]);
  first.message({ event: 'hello', seq: 0 });
  first.message({ event: 'posted', seq: 1, data: { post: JSON.stringify(post('p')) } });
  const reaction = { user_id: 'me1', post_id: 'p', emoji_name: 'wave' };
  first.message({ event: 'reaction_removed', seq: 2, data: { reaction: JSON.stringify(reaction) } });
  first.message({ event: 'post_edited', seq: 4, data: { post: JSON.stringify(post('missed')) } });
  expect(first.closed).toBe(true);
  expect(statuses).toEqual(['connecting', 'online', 'offline']);

  vi.advanceTimersByTime(500);
  const second = MockSocket.instances[1]!;
  second.open();
  second.message({ event: 'hello', seq: 0 });
  expect(statuses).toEqual(['connecting', 'online', 'offline', 'connecting', 'online']);
  expect(updates).toEqual([{ type: 'post', post: post('p') }, { type: 'reaction', reaction, removed: true }, { type: 'refresh' }]);
  second.onclose?.();
  stop();
  vi.advanceTimersByTime(60_000);
  expect(MockSocket.instances).toHaveLength(2);
});

test('quiet sockets probe with ping and a definite session 401 stops retry', async () => {
  vi.useFakeTimers();
  mockFetch(() => Response.json({}, { status: 401 }));
  const statuses: Connection[] = [];
  const transport = createTransport(session);
  const expired = Promise.withResolvers<void>();
  transport.subscribe(status => {
    statuses.push(status);
    if (status === 'expired') expired.resolve();
  }, () => {});
  const socket = MockSocket.instances[0]!;
  socket.open();
  socket.message({ seq_reply: 1, status: 'OK' });
  vi.advanceTimersByTime(25_000);
  expect(socket.sent[1]).toMatchObject({ action: 'ping', seq: 2 });
  vi.advanceTimersByTime(10_000);
  await expired.promise;
  vi.advanceTimersByTime(50_000);
  expect(statuses).toEqual(['connecting', 'online', 'offline', 'expired']);
  expect(MockSocket.instances).toHaveLength(1);
  expect(calls.map(call => call.url)).toEqual([`${api}/users/me`]);
});
