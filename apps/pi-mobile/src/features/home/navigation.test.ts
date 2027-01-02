import { describe, expect, test } from 'bun:test';
import type { Post, Room } from '../../model';
import { existingDirectRoom, hasUnread, matchingRooms, matchingUsers, postPreview, postTarget, roomSections } from './navigation';

function room(title: string, type: Room['type'], extra: Partial<Room> = {}): Room {
  return { id: title, team_id: 'team', title, name: title.toLowerCase(), display_name: title, type,
    last_post_at: 0, unread: 0, mentions: 0, favorite: false, muted: false, lastRead: 0, ...extra };
}

const post: Post = {
  id: 'message', channel_id: 'channel', user_id: 'user', root_id: '', message: 'Hello\n world', create_at: 1, update_at: 1,
};

describe('workspace navigation', () => {
  test('favorites appear once and the remaining conversations are grouped by type', () => {
    const rooms = [room('Public', 'O'), room('Private', 'P'), room('Mark', 'D'),
      room('Design', 'G', { last_post_at: 1 }), room('Ada', 'D', { favorite: true })];

    expect(roomSections(rooms).map(section => [section.title, section.data.map(item => item.title)])).toEqual([
      ['Favorites', ['Ada']], ['Channels', ['Public']], ['Private channels', ['Private']], ['Direct messages', ['Design', 'Mark']],
    ]);
  });

  test('read and muted conversations stay quiet unless there is a mention', () => {
    expect(hasUnread(room('General', 'O'))).toBe(false);
    expect(hasUnread(room('Releases', 'P', { unread: 3 }))).toBe(true);
    expect(hasUnread(room('Direct', 'D', { unread: 1 }))).toBe(true);
    expect(hasUnread(room('Muted', 'O', { unread: 3, muted: true }))).toBe(false);
    expect(hasUnread(room('Mention', 'O', { mentions: 1, muted: true }))).toBe(true);
  });

  test('quick switch matches channel handles and prioritizes mentions over muted unread activity', () => {
    const rooms = [room('Mobile Support', 'O', { name: 'mobile-support', muted: true, unread: 7, last_post_at: 100 }),
      room('Mobile Team', 'P', { mentions: 1 }), room('Support', 'O')];

    expect(matchingRooms(rooms, '#mobile').map(item => item.title)).toEqual(['Mobile Team', 'Mobile Support']);
    expect(matchingRooms(rooms, 'mobile-support').map(item => item.title)).toEqual(['Mobile Support']);
  });

  test('known members are available by name or handle but exclude the current account', () => {
    const users = {
      self: { id: 'self', username: 'adac' },
      peer: { id: 'peer', username: 'adal', first_name: 'Ada', last_name: 'Lovelace' },
    };
    expect(matchingUsers(users, 'self', '@ada').map(user => user.id)).toEqual(['peer']);
    expect(matchingUsers(users, 'self', 'ada lovelace').map(user => user.id)).toEqual(['peer']);
    expect(matchingUsers(users, 'self', '')).toEqual([]);
  });

  test('offline DM reuses the existing one-to-one channel, not a group with the same name', () => {
    const group = room('Group', 'G', { name: 'self__peer' });
    const direct = room('Ada', 'D', { name: 'peer__self' });
    expect(existingDirectRoom([group, direct], 'self', 'peer')).toBe(direct);
    expect(existingDirectRoom([group], 'self', 'peer')).toBeUndefined();
  });
});

describe('message destinations', () => {
  test('channel messages focus in channel, replies focus in thread, and followed roots open as threads', () => {
    expect(postTarget(post)).toEqual({ channelId: 'channel', focusId: 'message', rootId: undefined });
    expect(postTarget({ ...post, root_id: 'parent' })).toEqual({ channelId: 'channel', focusId: 'message', rootId: 'parent' });
    expect(postTarget(post, true)).toEqual({ channelId: 'channel', rootId: 'message' });
  });

  test('compact message rows show headings, link text and table values without Markdown delimiters', () => {
    const message = '## [Build](https://example.com)\n\n| App | Status |\n|---|---|\n| Pi | **Passed** |';
    expect(postPreview({ ...post, message })).toBe('Build App · Status Pi · Passed');
  });

  test('attachment-only posts have a meaningful preview', () => {
    expect(postPreview(post)).toBe('Hello world');
    expect(postPreview({ ...post, message: '', file_ids: ['file'] })).toBe('Attachment');
  });
});
