import { expect, spyOn, test } from 'bun:test';
import type { Directory, Transport, SocketUpdate } from '../../transport';
import { parseMessage } from '../markdown/parse';
import { createDemoSeed } from './fixtures';
import { createDemoTransport, demoAccount } from './index';

function room(directory: Directory, name: string) {
  const channel = directory.channels.find(item => item.name === name);
  if (!channel) throw new Error(`Missing demo room: ${name}`);
  return channel;
}

function send(transport: Transport, channelId: string, message: string, pendingId: string, rootId = '') {
  return transport.createAsync({ channel_id: channelId, root_id: rootId, message, pending_post_id: pendingId, file_ids: [] });
}

function createPersistence() {
  const values = new Map<string, string>();
  return {
    read<T>(key: string, fallback: T): T { return values.has(key) ? JSON.parse(values.get(key)!) : fallback; },
    put<T>(key: string, value: T) { values.set(key, JSON.stringify(value)); },
  };
}

test('independent workspaces start with deterministic rooms, mentions, pins, and followed threads', async () => {
  const transport = createDemoTransport();
  const directory = await transport.directoryAsync();
  const release = room(directory, 'release');
  const general = room(directory, 'general');
  const threads = await transport.threadsAsync(directory.teams[0].id);
  const [followed] = threads;

  expect(demoAccount).toMatchObject({ id: 'demo', url: 'https://demo.invalid', demo: true });
  expect(directory.favorites).toContain(release.id);
  expect(directory.channels.some(channel => channel.type === 'D')).toBe(true);
  expect(directory.members.find(member => member.channel_id === general.id)?.mention_count).toBe(1);
  expect(followed).toMatchObject({ post: { channel_id: release.id, reply_count: 2 }, unread_replies: 1, unread_mentions: 1 });
  expect((await transport.pinsAsync(release.id)).map(post => post.id)).toContain(followed.post.id);
  expect((await transport.savedAsync()).some(post => post.root_id === followed.post.id)).toBe(true);

  directory.favorites.length = 0;
  followed.post.message = 'Local caller changed its copy';
  const other = createDemoTransport();
  expect(await other.directoryAsync()).toEqual(await transport.directoryAsync());
  expect(await other.threadsAsync(directory.teams[0].id)).toEqual(await transport.threadsAsync(directory.teams[0].id));
  await send(transport, release.id, 'Only in this instance', 'isolated');
  expect(await other.searchAsync('Only in this instance', directory.teams[0].id)).toEqual([]);
});

test('channel pages exclude replies and can page both ways through older QA checks', async () => {
  const transport = createDemoTransport();
  const directory = await transport.directoryAsync();
  const archive = room(directory, 'qa-history');
  const latest = await transport.postsAsync(archive.id);
  const older = await transport.postsAsync(archive.id, { before: latest.at(-1)!.id });
  expect(older.length).toBeGreaterThan(0);
  expect(older[0].create_at).toBeLessThan(latest.at(-1)!.create_at);
  expect(await transport.postsAsync(archive.id, { after: older[0].id })).toEqual(latest);
  expect(await transport.postsAsync(archive.id, { before: older.at(-1)!.id })).toEqual([]);

  const release = room(directory, 'release');
  const posts = await transport.postsAsync(release.id);
  expect(posts.every(post => !post.root_id)).toBe(true);
  expect(posts.some(post => post.message.includes('```ts') && post.message.includes('bun:test'))).toBe(true);
  const matches = await transport.searchAsync('"smoke check" verify', directory.teams[0].id);
  expect(matches.some(post => !!post.root_id && post.channel_id === release.id)).toBe(true);
  expect(matches.every(post => /smoke check/i.test(post.message) && /verify/i.test(post.message))).toBe(true);
});

test('a new direct conversation, messages, preferences, and read markers survive relaunch', async () => {
  const persist = createPersistence();
  const transport = createDemoTransport(persist);
  const directory = await transport.directoryAsync();
  const team = directory.teams[0];
  const general = room(directory, 'general');
  const [mobile] = await transport.findUsersAsync('@mobile', team.id);
  expect(await transport.usersAsync([mobile.id, mobile.id, 'missing'])).toEqual([mobile]);
  const dm = await transport.directAsync(mobile.id);
  expect(dm.team_id).toBe('');
  expect(dm.name.split('__')).toContain(mobile.id);
  expect(await transport.postsAsync(dm.id)).toEqual([]);

  const message = await send(transport, dm.id, 'The test notes are ready.', 'queued-dm');
  const reply = await send(transport, dm.id, 'I added the results to this thread.', 'queued-reply', message.id);
  await transport.editAsync(message.id, 'The updated test notes are ready.');
  await transport.preferenceAsync('favorite_channel', dm.id, true);
  await transport.preferenceAsync('flagged_post', reply.id, true);
  await transport.pinAsync(reply.id, true);
  await transport.reactAsync(reply.id, 'eyes', false);
  await transport.muteAsync(dm.id, true);
  await transport.setChannelPushAsync(dm.id, 'all');
  await transport.readAsync(general.id);
  await transport.unreadAsync(reply.id);
  transport.close();

  const reopened = createDemoTransport(persist);
  const reopenedDirectory = await reopened.directoryAsync();
  expect(reopenedDirectory.favorites).toContain(dm.id);
  expect(reopenedDirectory.members.find(member => member.channel_id === dm.id)?.notify_props).toEqual({ mark_unread: 'mention', push: 'all' });
  expect(reopenedDirectory.members.find(member => member.channel_id === general.id)?.mention_count).toBe(0);
  expect((await reopened.directAsync(mobile.id)).id).toBe(dm.id);
  expect(await reopened.postsAsync(dm.id)).toMatchObject([{ id: message.id, message: 'The updated test notes are ready.', reply_count: 1 }]);
  expect(await reopened.threadAsync(message.id)).toMatchObject([{ id: message.id }, { id: reply.id }]);
  expect(await reopened.pinsAsync(dm.id)).toMatchObject([{
    id: reply.id, metadata: { reactions: [{ emoji_name: 'eyes', user_id: demoAccount.user.id }] },
  }]);
  expect((await reopened.savedAsync()).map(post => post.id)).toContain(reply.id);
  expect((await reopened.threadsAsync(team.id)).find(thread => thread.post.id === message.id)?.unread_replies).toBe(1);
  expect(await send(reopened, dm.id, 'I added the results to this thread.', 'queued-reply', message.id)).toMatchObject({ id: reply.id });
  expect(await reopened.threadAsync(message.id)).toHaveLength(2);

  await reopened.readAsync(dm.id, message.id, team.id);
  await reopened.preferenceAsync('flagged_post', reply.id, false);
  await reopened.pinAsync(reply.id, false);
  await reopened.reactAsync(reply.id, 'eyes', true);
  expect((await reopened.threadsAsync(team.id)).find(thread => thread.post.id === message.id)?.unread_replies).toBe(0);
  expect((await reopened.savedAsync()).map(post => post.id)).not.toContain(reply.id);
  expect(await reopened.pinsAsync(dm.id)).toEqual([]);
  expect((await reopened.threadAsync(message.id))[1].metadata?.reactions).toEqual([]);
});

test('mark unread restores a mention and deletion sends tombstones and removes saved content', async () => {
  const transport = createDemoTransport();
  const directory = await transport.directoryAsync();
  const general = room(directory, 'general');
  const release = room(directory, 'release');
  const team = directory.teams[0];
  const mention = (await transport.postsAsync(general.id)).find(post => post.message.includes('@demo'))!;
  await transport.readAsync(general.id);
  await transport.unreadAsync(mention.id);
  expect((await transport.directoryAsync()).members.find(member => member.channel_id === general.id)).toMatchObject({
    last_viewed_at: mention.create_at - 1, mention_count: 1,
  });
  await expect(transport.deleteAsync(mention.id)).rejects.toMatchObject({ status: 403 });
  await expect(send(transport, release.id, 'Wrong thread', 'bad-root', mention.id)).rejects.toMatchObject({ status: 400 });
  const root = await send(transport, general.id, 'Temporary test note', 'temporary');
  const reply = await send(transport, general.id, 'Temporary reply', 'temporary-reply', root.id);
  await transport.preferenceAsync('flagged_post', reply.id, true);
  await transport.deleteAsync(root.id);
  expect((await transport.postsAsync(general.id)).map(post => post.id)).not.toContain(root.id);
  expect(await transport.postsAsync(general.id, { since: root.create_at })).toMatchObject([{ id: root.id, delete_at: expect.any(Number) }]);
  expect(await transport.threadAsync(root.id)).toMatchObject([
    { id: root.id, delete_at: expect.any(Number) }, { id: reply.id, delete_at: expect.any(Number) },
  ]);
  expect(await transport.searchAsync('Temporary', team.id)).toEqual([]);
  expect((await transport.savedAsync()).map(post => post.id)).not.toContain(reply.id);
});

test('local subscriptions deliver post updates and stop on unsubscribe or logout', async () => {
  const transport = createDemoTransport();
  const channel = room(await transport.directoryAsync(), 'general');
  const statuses: string[] = [];
  const updates: SocketUpdate[] = [];
  const subscribe = () => transport.subscribe(status => statuses.push(status), event => updates.push(event));
  subscribe()();
  await Promise.resolve();
  expect(statuses).toEqual([]);

  const unsubscribe = subscribe();
  await Promise.resolve();
  const post = await send(transport, channel.id, 'Local update', 'local-update');
  expect(statuses).toEqual(['online']);
  expect(updates).toContainEqual({ type: 'post', post });
  await transport.reactAsync(post.id, 'eyes', false);
  expect(updates).toContainEqual({ type: 'reaction', reaction: { post_id: post.id, user_id: demoAccount.user.id, emoji_name: 'eyes' }, removed: false });
  unsubscribe();

  const received = updates.length;
  await transport.editAsync(post.id, 'Update after unsubscribe');
  expect(updates).toHaveLength(received);
  subscribe();
  await transport.logoutAsync();
  await transport.pinAsync(post.id, true);
  expect(updates).toHaveLength(received);
});

test('Scroll Lab pages 150 short roots below a tall report and provides a long thread near the end', async () => {
  const transport = createDemoTransport();
  const directory = await transport.directoryAsync();
  const lab = room(directory, 'scroll-lab');
  expect(lab).toMatchObject({ id: 'demo-scroll-lab', display_name: 'Scroll Lab', type: 'O', total_msg_count: 151 });
  expect(directory.favorites).not.toContain(lab.id);

  const roots = await transport.postsAsync(lab.id);
  const firstPageSize = roots.length;
  while (roots.length < lab.total_msg_count!) {
    const page = await transport.postsAsync(lab.id, { before: roots.at(-1)!.id });
    if (!page.length) break;
    roots.push(...page);
  }
  expect(firstPageSize).toBeLessThan(roots.length);
  expect(await transport.postsAsync(lab.id, { before: roots.at(-1)!.id })).toEqual([]);
  const [report, ...entries] = roots;
  expect(entries.reverse().map(post => post.message)).toEqual(Array.from({ length: 150 }, (_, index) =>
    `Entry ${String(index + 1).padStart(3, '0')}`));
  for (const post of roots) {
    expect(post.root_id).toBe('');
    expect(post.metadata?.reactions?.map(reaction => reaction.emoji_name)).toEqual(['eyes', 'rocket']);
    expect(post.metadata?.reactions?.every(reaction => reaction.post_id === post.id && reaction.user_id !== demoAccount.user.id)).toBe(true);
  }
  const paragraphs = parseMessage(report.message);
  expect(paragraphs!.length).toBeGreaterThan(30);
  expect(paragraphs?.at(-1)?.children[0].children[0].token.content).toBe('End of report');

  const threaded = entries.find(post => post.message === 'Entry 148')!;
  expect(threaded.reply_count).toBe(64);
  const [root, ...replies] = await transport.threadAsync(threaded.id);
  expect(root).toEqual(threaded);
  expect(replies).toHaveLength(root.reply_count!);
  expect(replies.at(-1)?.message).toBe('Thread latest');
});

test('Scroll Lab migrates an existing demo workspace without replacing its data or reseeding on reopen', async () => {
  const persist = createPersistence();
  const legacy = createDemoSeed();
  legacy.favorites.push('demo-general');
  legacy.sequence = 31;
  persist.put('demo-workspace-v1', legacy);

  const migrated = createDemoTransport(persist);
  const directory = await migrated.directoryAsync();
  const lab = room(directory, 'scroll-lab');
  expect(directory.favorites).toEqual(legacy.favorites);
  expect(room(directory, 'general').total_msg_count).toBe(2);
  const [report] = await migrated.postsAsync(lab.id);
  const local = await send(migrated, lab.id, 'My scroll note', 'scroll-lab-local');
  expect(local).toMatchObject({ id: 'demo-post-32' });
  expect(local.create_at).toBeGreaterThan(report.create_at);
  await migrated.unreadAsync(local.id);

  const reopened = createDemoTransport(persist);
  const reopenedDirectory = await reopened.directoryAsync();
  expect(room(reopenedDirectory, 'scroll-lab').total_msg_count).toBe(152);
  expect(reopenedDirectory.members.find(member => member.channel_id === lab.id)?.last_viewed_at).toBe(local.create_at - 1);
  expect((await reopened.postsAsync(lab.id))[0]).toEqual(local);
});

test('adding and removing eyes delivers sequential incoming posts through the socket and history', async () => {
  const persist = createPersistence();
  const transport = createDemoTransport(persist);
  const lab = room(await transport.directoryAsync(), 'scroll-lab');
  const [, target] = await transport.postsAsync(lab.id);
  const updates: SocketUpdate[] = [];
  transport.subscribe(() => {}, update => updates.push(update));
  await Promise.resolve();

  await transport.reactAsync(target.id, 'eyes', false);
  await transport.reactAsync(target.id, 'eyes', false); // An idempotent retry is not a tap.
  await transport.reactAsync(target.id, 'eyes', true);
  const incoming = updates.flatMap(update => update.type === 'post' ? [update.post] : []);
  expect(incoming.map(post => post.message)).toEqual(['Incoming 1', 'Incoming 2']);
  expect(incoming.every(post => post.channel_id === lab.id && post.root_id === '' && post.user_id !== demoAccount.user.id)).toBe(true);
  expect(updates.filter(update => update.type === 'reaction').map(update => update.removed)).toEqual([false, true]);
  expect((await transport.threadAsync(target.id))[0].metadata).toEqual(target.metadata);

  const reopened = createDemoTransport(persist);
  expect((await reopened.postsAsync(lab.id)).slice(0, 2)).toEqual([incoming[1], incoming[0]]);
  await reopened.reactAsync(incoming[1].id, 'eyes', false);
  expect((await reopened.postsAsync(lab.id))[0].message).toBe('Incoming 3');
});

test('rocket edits only the latest root in place and toggling it off restores the shorter body', async () => {
  const persist = createPersistence();
  const transport = createDemoTransport(persist);
  const lab = room(await transport.directoryAsync(), 'scroll-lab');
  const [report, target] = await transport.postsAsync(lab.id);
  const updates: SocketUpdate[] = [];
  transport.subscribe(() => {}, update => updates.push(update));
  await Promise.resolve();

  await transport.reactAsync(target.id, 'rocket', false);
  const [grown, tapped] = await transport.postsAsync(lab.id);
  expect(grown).toMatchObject({ id: report.id, create_at: report.create_at, edit_at: expect.any(Number) });
  expect(grown.message.length).toBeGreaterThan(report.message.length);
  expect(parseMessage(grown.message)?.at(-1)?.children[0].children[0].token.content).toBe('End of report');
  expect(updates.filter(update => update.type === 'post')).toEqual([{ type: 'post', post: grown }]);
  expect(tapped.message).toBe(target.message);
  expect(tapped.edit_at).toBeUndefined();
  expect(tapped.metadata?.reactions).toContainEqual({ post_id: tapped.id, emoji_name: 'rocket', user_id: demoAccount.user.id });

  const reopened = createDemoTransport(persist);
  expect((await reopened.postsAsync(lab.id))[0]).toEqual(grown);
  await reopened.reactAsync(target.id, 'rocket', true);
  expect((await reopened.postsAsync(lab.id))[0]).toMatchObject({ id: report.id, message: report.message });

  await reopened.reactAsync(target.id, 'eyes', false);
  const [incoming] = await reopened.postsAsync(lab.id);
  await reopened.reactAsync(incoming.id, 'rocket', false);
  const [expandedIncoming, unchangedReport] = await reopened.postsAsync(lab.id);
  expect(expandedIncoming.id).toBe(incoming.id);
  expect(expandedIncoming.message.split('\n\n').at(-1)).toBe('End of report');
  expect(expandedIncoming.metadata?.reactions).toContainEqual({ post_id: incoming.id, emoji_name: 'rocket', user_id: demoAccount.user.id });
  expect(unchangedReport.message).toBe(report.message);
  await reopened.reactAsync(incoming.id, 'rocket', true);
  const [restoredIncoming] = await reopened.postsAsync(lab.id);
  expect(restoredIncoming.message).toBe('Incoming 1');
  expect(restoredIncoming.metadata).toEqual(incoming.metadata);
});

test('attachment entry points reject without reading files or connecting to a server', async () => {
  const fetch = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Demo reached the network'));
  try {
    const transport = createDemoTransport();
    const channel = room(await transport.directoryAsync(), 'general');
    let progress = false;
    await expect(transport.uploadAsync(channel.id, { uri: 'file:///does-not-exist', name: 'fixture.txt', mime: 'text/plain' }, () => { progress = true; }))
      .rejects.toThrow('Attachments are not available');
    expect(() => transport.download('fixture')).toThrow('Attachments are not available');
    await expect(transport.createAsync({ channel_id: channel.id, root_id: '', message: 'With an attachment', pending_post_id: 'file', file_ids: ['fixture'] }))
      .rejects.toThrow('Attachments are not available');
    expect(progress).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});
