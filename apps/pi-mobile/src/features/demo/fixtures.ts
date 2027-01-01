import type { Channel, Post, Team, User } from '../../model';

export const demoUser: User = { id: 'demo-user', username: 'demo', nickname: 'Demo User' };
export const demoTeam: Team = { id: 'demo-team', name: 'field-notes', display_name: 'Field Notes' };

export const demoUsers: User[] = [
  demoUser,
  { id: 'demo-product', username: 'product', nickname: 'Product' },
  { id: 'demo-mobile', username: 'mobile', nickname: 'Mobile Engineering' },
  { id: 'demo-qa', username: 'qa', nickname: 'Quality Assurance' },
];

export function demoDirectChannel(userId: string): Channel {
  const name = [demoUser.id, userId].sort().join('__');
  return { id: `dm-${name}`, team_id: '', name, display_name: '', type: 'D', last_post_at: 0 };
}

const general = 'demo-general';
const release = 'demo-release';
const design = 'demo-design';
const history = 'demo-qa-history';
const qaDirect = demoDirectChannel('demo-qa');

const teamChannels: Omit<Channel, 'team_id' | 'last_post_at'>[] = [
  { id: general, name: 'general', display_name: 'General', type: 'O', header: 'Workspace announcements and quick questions.' },
  { id: release, name: 'release', display_name: 'Release', type: 'O', header: 'Release candidates and the mobile smoke test.' },
  { id: design, name: 'design', display_name: 'Design', type: 'P', header: 'Review small changes before they go into a build.' },
  { id: history, name: 'qa-history', display_name: 'QA History', type: 'O', header: 'An archive of smoke checks, with enough history to try loading older messages.' },
];
const demoChannels: Channel[] = [
  ...teamChannels.map(channel => ({ ...channel, team_id: demoTeam.id, last_post_at: 0 })),
  qaDirect,
];

const firstPostAt = Date.UTC(2026, 4, 18, 9);
const mainPostAt = Date.UTC(2026, 4, 20, 9);
const minute = 60_000;
const checkCases = [
  'reopening a conversation starts at the latest message',
  'a draft stays with its conversation after switching channels',
  'a long code block scrolls without moving the message list sideways',
  'a reply opens with the right root message',
  'a saved reply opens at the right place in its thread',
  'marking a channel unread places the divider above the selected message',
  'pinned messages open at the right place in a channel',
  'a muted channel remains in the directory',
  'a direct message is still listed after a relaunch',
];

const releaseChecklist = `### Mobile smoke test

- [x] Open the workspace offline.
- [ ] Send a reply, then reopen the thread.
- [ ] Switch to dark mode and check a code block.

| Area | What to check |
| --- | --- |
| Messages | Drafts and edited text |
| Navigation | Saved replies and unread markers |

> Record the exact steps if a check fails. A screenshot alone rarely tells us where to start.`;

const testFixture = `The offline smoke test uses this fixture. The long diagnostic line is intentional; check that it can be read without changing the width of the timeline.

\`\`\`ts
import { expect, test } from 'bun:test';

const records = [
  { id: 'general', lastSeen: 7, latest: 9 },
  { id: 'release', lastSeen: 12, latest: 12 },
  { id: 'qa-history', lastSeen: 3, latest: 54 },
];

function unreadCount(record: (typeof records)[number]) {
  return Math.max(0, record.latest - record.lastSeen);
}

function unreadSummary(items: typeof records) {
  return items
    .map(record => ({ id: record.id, unread: unreadCount(record) }))
    .filter(record => record.unread > 0);
}

test('reports unread counts without changing the original order', () => {
  expect(unreadSummary(records)).toEqual([
    { id: 'general', unread: 2 },
    { id: 'qa-history', unread: 51 },
  ]);
});

test('stale sync data cannot produce a negative unread count', () => {
  const record = { id: 'release', lastSeen: 13, latest: 12 };
  expect(unreadCount(record)).toBe(0);
});

test('diagnostics preserve the full workspace path', () => {
  const path = 'fixtures/mobile/offline/conversations/history/restore-scroll-position-after-reopening-the-app/expected-snapshot.json';
  expect(path.endsWith('/expected-snapshot.json')).toBe(true);
});
\`\`\``;

export function createDemoSeed() {
  const posts: Post[] = [];
  function post(id: string, channelId: string, userId: string, message: string, options: Partial<Post> = {}) {
    const createAt = mainPostAt + posts.length * minute;
    const created = { id, channel_id: channelId, user_id: userId, root_id: '', message, create_at: createAt, update_at: createAt, ...options };
    posts.push(created);
    return created.create_at;
  }

  const platforms = ['Compact Android', 'Large Android', 'Tablet', 'Dark theme', 'Large text', 'After relaunch'];
  for (const platform of platforms) {
    for (const check of checkCases) {
      const number = posts.length + 1;
      const createAt = firstPostAt + number * 27 * minute;
      post(`demo-check-${number}`, history, 'demo-qa', `**${platform} · Check ${number}**\n\nVerified that ${check}.`, {
        create_at: createAt, update_at: createAt,
      });
    }
  }

  const generalReadAt = post('demo-welcome', general, 'demo-product', '**Welcome to Field Notes.** This sample workspace is entirely on your device. Try sending a message, saving a post, or opening the smoke-test thread in #release.', { is_pinned: true });
  post('demo-design-empty', design, 'demo-product', 'For an empty conversation, use **No messages yet**. Keep the composer visible so the next step is obvious.');
  const releaseReadAt = post('demo-release-checklist', release, 'demo-mobile', releaseChecklist, { is_pinned: true, reply_count: 2 });
  const threadReadAt = post('demo-release-reply', release, 'demo-user', 'I’ll check the draft and thread flows together.', { root_id: 'demo-release-checklist' });
  post('demo-qa-direct', qaDirect.id, 'demo-qa', 'I’ve put the test fixture in #release. Feel free to use this conversation to try a draft or send a short message.');
  post('demo-release-fixture', release, 'demo-qa', testFixture);
  const designReadAt = post('demo-design-reply', design, 'demo-user', 'That should also work for a new direct message.');
  post('demo-release-mention', release, 'demo-qa', '@demo The first smoke check passed. Could you verify that this reply opens from Saved?', {
    root_id: 'demo-release-checklist',
  });
  const clock = post('demo-general-mention', general, 'demo-product', '@demo The release checklist is ready. If you only have time for one check, try leaving a draft and reopening the conversation.', {
    metadata: { reactions: [{ post_id: 'demo-general-mention', user_id: 'demo-mobile', emoji_name: '+1' }] },
  });

  return {
    channels: demoChannels,
    posts,
    clock,
    sequence: 0,
    favorites: [release],
    saved: ['demo-release-checklist', 'demo-release-mention'],
    muted: [history],
    channelReadAt: {
      [general]: generalReadAt,
      [release]: releaseReadAt,
      [design]: designReadAt,
      [history]: firstPostAt + checkCases.length * platforms.length * 27 * minute,
    } as Record<string, number>,
    threadReadAt: { 'demo-release-checklist': threadReadAt } as Partial<Record<string, number>>,
  };
}
