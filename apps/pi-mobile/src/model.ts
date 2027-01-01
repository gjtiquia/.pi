// Mattermost v4 fields kept intact so REST, socket and database rows share a representation.
export type Account = { id: string; url: string; user: User; demo?: boolean };
export type User = { id: string; username: string; nickname?: string; first_name?: string; last_name?: string };
export type Team = { id: string; name: string; display_name: string };
export type Channel = {
  id: string; team_id: string; name: string; display_name: string; type: 'O' | 'P' | 'D' | 'G';
  last_post_at: number; total_msg_count?: number; total_msg_count_root?: number; delete_at?: number; header?: string;
};
export type Membership = {
  channel_id: string; last_viewed_at: number; msg_count: number; mention_count: number; msg_count_root?: number; mention_count_root?: number;
  notify_props?: Record<string, string>;
};
export type PushLevel = 'default' | 'all' | 'mention' | 'none';
export type Room = Channel & {
  push?: PushLevel; title: string; unread: number; mentions: number; favorite: boolean; muted: boolean; lastRead: number;
};
export type Reaction = { user_id: string; post_id: string; emoji_name: string };
export type FileInfo = { id: string; name: string; mime_type: string; size: number };
export type Upload = { uri: string; name: string; mime: string; size?: number };
export type Post = {
  id: string; channel_id: string; user_id: string; root_id: string; message: string;
  create_at: number; update_at: number; edit_at?: number; delete_at?: number; type?: string;
  is_pinned?: boolean; reply_count?: number; pending_post_id?: string; file_ids?: string[];
  metadata?: { reactions?: Reaction[]; files?: FileInfo[] };
  props?: Record<string, unknown>;
};
export type Delivery = 'queued' | 'sending' | 'failed' | 'uncertain';
export type Message = Post & { delivery?: Delivery; error?: string; uploads?: Upload[]; progress?: number };
export type Thread = { post: Post; reply_count: number; unread_replies: number; last_reply_at: number; unread_mentions?: number };
export type Target = { channelId: string; rootId?: string; focusId?: string };
export type Draft = { text: string; uploads: Upload[] };
export type Preferences = {
  theme: 'system' | 'light' | 'dark'; compact: boolean; fontSize: number; background: boolean; previews: boolean;
};
export function displayName(user?: User) {
  return user?.nickname || [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.username || 'Member';
}
export function conversationKey(target: Target) {
  return `${target.channelId}:${target.rootId ?? ''}`;
}
