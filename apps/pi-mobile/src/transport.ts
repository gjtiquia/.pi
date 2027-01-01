import type { Channel, Membership, Post, PushLevel, Reaction, Team, Thread, Upload, User } from './model';

export type Login = { url: string; login: string; password: string; mfa?: string } | { url: string; token: string };
export type Session = { url: string; user: User; token: string };
export type Directory = { teams: Team[]; channels: Channel[]; members: Membership[]; favorites: string[]; saved: string[] };
export type SocketUpdate =
  | { type: 'post'; post: Post }
  | { type: 'reaction'; reaction: Reaction; removed: boolean }
  | { type: 'refresh' };
export type Connection = 'connecting' | 'online' | 'offline' | 'expired';
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export type CreatePost = { channel_id: string; root_id: string; message: string; pending_post_id: string; file_ids: string[] };
export interface Transport {
  close(): void;
  // Socket status 'online' after auth, including each reconnect. No reconnect after unsubscribe.
  subscribe(status: (next: Connection) => void, update: (event: SocketUpdate) => void): () => void;
  directoryAsync(): Promise<Directory>;
  usersAsync(ids: string[]): Promise<User[]>;
  findUsersAsync(query: string, teamId?: string): Promise<User[]>;
  directAsync(userId: string): Promise<Channel>;
  postAsync(postId: string): Promise<Post>;
  postsAsync(channelId: string, options?: { before?: string; after?: string; since?: number }): Promise<Post[]>;
  threadAsync(rootId: string): Promise<Post[]>;
  threadsAsync(teamId: string): Promise<Thread[]>;
  readAsync(channelId: string, rootId?: string, teamId?: string, lastSeenAt?: number): Promise<void>;
  unreadAsync(postId: string, rootId?: string, teamId?: string): Promise<void>;
  searchAsync(query: string, teamId: string): Promise<Post[]>;
  pinsAsync(channelId: string): Promise<Post[]>;
  savedAsync(): Promise<Post[]>;
  preferenceAsync(kind: 'favorite_channel' | 'flagged_post', id: string, value: boolean): Promise<void>;
  setChannelPushAsync(channelId: string, level: PushLevel): Promise<void>;
  muteAsync(channelId: string, muted: boolean): Promise<void>;
  editAsync(postId: string, message: string): Promise<Post>;
  deleteAsync(postId: string): Promise<void>;
  pinAsync(postId: string, pinned: boolean): Promise<void>;
  reactAsync(postId: string, emoji: string, remove: boolean): Promise<void>;
  createAsync(post: CreatePost): Promise<Post>;
  uploadAsync(channelId: string, file: Upload, progress: (ratio: number) => void): Promise<string>;
  // Authorization headers for the official server file endpoint only
  download(fileId: string): { url: string; headers: Record<string, string> };
  logoutAsync(): Promise<void>;
}
