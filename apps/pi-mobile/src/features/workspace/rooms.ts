import { displayName, type Room, type User } from '../../model';
import type { Directory } from '../../transport';

export function directPartner(name: string, ownId: string) {
  return name.split('__').find(id => id !== ownId) ?? ownId;
}

export function roomList(directory: Directory, users: Record<string, User>, ownId: string): Room[] {
  const members = new Map(directory.members.map(member => [member.channel_id, member]));
  const favorites = new Set(directory.favorites);
  return directory.channels.map(channel => {
    const member = members.get(channel.id);
    const push = member?.notify_props?.push;
    const direct = channel.type === 'D';
    const partner = direct ? users[directPartner(channel.name, ownId)] : undefined;
    const title = direct ? (partner ? displayName(partner) : 'Direct message') : channel.display_name || channel.name;
    const lastRead = member?.last_viewed_at ?? 0;
    // Collapsed threads have their own counters. Do not count thread replies as unread channel posts.
    const count = channel.total_msg_count_root ?? channel.total_msg_count;
    const read = channel.total_msg_count_root != null ? member?.msg_count_root : member?.msg_count;
    const unread = count != null && read != null ? Math.max(0, count - read) : Number(channel.last_post_at > lastRead);
    return {
      ...channel, title, unread, lastRead,
      push: push === 'all' || push === 'mention' || push === 'none' ? push : 'default',
      favorite: favorites.has(channel.id), muted: member?.notify_props?.mark_unread === 'mention',
      mentions: member?.mention_count_root ?? member?.mention_count ?? 0,
    };
  });
}
