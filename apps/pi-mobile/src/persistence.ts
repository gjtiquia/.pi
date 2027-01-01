import type { Draft, Message, Post, Target } from './model';

// One physical SQLite database per account. Not shared across account switches.
export interface LocalStore {
  read<T>(key: string, fallback: T): T;
  put<T>(key: string, value: T): void;
  // Acknowledged posts only. Ignore stale edits, keep tombstones, reconcile exact pending IDs.
  merge(posts: Post[]): void;
  // Sparse hits (pins, saved posts, followed roots) never move the history paging boundary.
  mergeChannelPage(channelId: string, posts: Post[], before?: string): void;
  // Snapshot existing replies before fetching. Later arrivals are not removed by a racing response.
  beginThreadSync(channelId: string, rootId: string): (snapshot: Post[]) => void;
  post(id: string): Post | undefined;
  posts(ids: string[]): Post[];
  // Oldest first with pending rows. Root plus replies for a thread, roots only for a channel.
  // When reading away from latest, additional messages after retainFrom don't consume the limit.
  messages(target: Target, limit: number, retainFrom?: string): Message[];
  search(query: string): Post[];
  pins(channelId: string): Post[];
  // Remove cached messages in channels no longer joined on a successful directory refresh.
  restrictTo(channelIds: string[]): void;
  // Outgoing posts must survive restart. Never silently resubmit an ambiguous send.
  queue(target: Target, draft: Draft): void;
  editPending(id: string, text: string): void;
  retry(id: string): void;
  cancel(id: string): void;
  pendingCount(): number;
  // Enable only after socket auth. Disable on logout, disconnect or account switch.
  setOnline(online: boolean): void;
  close(): void;
}
