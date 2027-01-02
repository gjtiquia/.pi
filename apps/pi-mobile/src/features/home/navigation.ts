import { messageSummary } from '../markdown/parse';
import { displayName } from '../../model';
import type { Account, Post, Room, Target, User } from '../../model';

export type RoomSection = { title: string; data: Room[] };

export function roomSections(rooms: Room[]): RoomSection[] {
  const favorites: RoomSection = { title: 'Favorites', data: [] };
  const channels: RoomSection = { title: 'Channels', data: [] };
  const privateRooms: RoomSection = { title: 'Private channels', data: [] };
  const direct: RoomSection = { title: 'Direct messages', data: [] };

  for (const room of rooms) {
    if (room.favorite) favorites.data.push(room);
    else if (room.type === 'O') channels.data.push(room);
    else if (room.type === 'P') privateRooms.data.push(room);
    else direct.data.push(room);
  }

  direct.data.sort((a, b) => b.last_post_at - a.last_post_at || a.title.localeCompare(b.title));
  for (const section of [favorites, channels, privateRooms]) {
    section.data.sort((a, b) => a.title.localeCompare(b.title));
  }
  return [favorites, channels, privateRooms, direct].filter(section => section.data.length > 0);
}

export function hasUnread(room: Room) {
  return room.mentions > 0 || (room.unread > 0 && !room.muted);
}

export function matchingRooms(rooms: Room[], query: string): Room[] {
  const words = query.trim().toLowerCase().replace(/^[#@]/, '').split(/\s+/).filter(Boolean);
  return rooms.filter(room => {
    const searchable = `${room.title} ${room.type === 'O' || room.type === 'P' ? room.name : ''}`.toLowerCase();
    return words.every(word => searchable.includes(word));
  }).sort((a, b) => Number(b.mentions > 0) - Number(a.mentions > 0)
    || Number(b.unread > 0 && !b.muted) - Number(a.unread > 0 && !a.muted)
    || Number(b.favorite) - Number(a.favorite)
    || b.last_post_at - a.last_post_at || a.title.localeCompare(b.title));
}

export function matchingUsers(users: Record<string, User>, ownId: string, query: string): User[] {
  const words = query.trim().toLowerCase().replace(/^@/, '').split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  return Object.values(users).filter(user => user.id !== ownId && words.every(word =>
    `${displayName(user)} ${user.first_name ?? ''} ${user.last_name ?? ''} ${user.username}`.toLowerCase().includes(word),
  )).sort((a, b) => displayName(a).localeCompare(displayName(b)));
}

export function existingDirectRoom(rooms: Room[], ownId: string, otherId: string) {
  const names = [`${ownId}__${otherId}`, `${otherId}__${ownId}`];
  return rooms.find(room => room.type === 'D' && names.includes(room.name));
}

export function postTarget(post: Post, openAsThread = false): Target {
  if (openAsThread) return { channelId: post.channel_id, rootId: post.root_id || post.id };
  return { channelId: post.channel_id, rootId: post.root_id || undefined, focusId: post.id };
}

export function accountHost(account: Account) {
  if (account.demo) return 'Demo workspace';
  try {
    return new URL(account.url).host || 'Mattermost server';
  } catch {
    return 'Mattermost server';
  }
}

export function postPreview(post: Post) {
  return messageSummary(post.message) || (post.file_ids?.length || post.metadata?.files?.length ? 'Attachment' : 'Message');
}
