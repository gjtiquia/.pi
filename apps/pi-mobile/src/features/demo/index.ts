import type { Account, Post, Thread } from '../../model';
import { HttpError, type SocketUpdate, type Transport } from '../../transport';
import { createDemoSeed, demoDirectChannel, demoTeam, demoUser, demoUsers } from './fixtures';
import {
  activityReplyId, activityThreadId, createScrollLabPost, createScrollLabSeed, scrollLabChannelId,
  scrollLabEditedBody, scrollLabMetadata, streamActivity,
} from './scroll-lab';

export const demoAccount: Account = { id: 'demo', url: 'https://demo.invalid', user: { ...demoUser }, demo: true };

const STATE_KEY = 'demo-workspace-v1';
const PAGE_SIZE = 50;
const ATTACHMENTS_UNAVAILABLE = 'Attachments are not available in the demo workspace.';

type DemoState = ReturnType<typeof createDemoSeed> & { push?: Record<string, string>; scrollLabIncoming?: number };
type Persistence = { read<T>(key: string, fallback: T): T; put<T>(key: string, value: T): void };

export function createDemoTransport(persist?: Persistence): Transport {
  const seed = withScrollLab(createDemoSeed());
  const stored = persist?.read(STATE_KEY, seed) ?? seed;
  const migrated = withScrollLab(stored);
  if (migrated !== stored) persist?.put(STATE_KEY, snapshot(migrated));
  let state = snapshot(migrated);
  let closed = false;
  let stopActivity: (() => void) | undefined;
  let subscription: { update: (event: SocketUpdate) => void; ready: boolean } | undefined;

  function close() {
    stopActivity?.();
    closed = true;
    subscription = undefined;
  }

  function commit(next: DemoState, ...events: SocketUpdate[]) {
    persist?.put(STATE_KEY, snapshot(next));
    state = next;
    for (const event of events) {
      if (!subscription?.ready) break;
      subscription.update(snapshot(event));
    }
  }

  function requireChannel(id: string) {
    const channel = state.channels.find(item => item.id === id);
    if (!channel) throw new HttpError(404, 'Demo conversation not found.');
    return channel;
  }

  function requirePost(id: string) {
    const post = state.posts.find(item => item.id === id && !item.delete_at);
    if (!post) throw new HttpError(404, 'Demo message not found.');
    return post;
  }

  function requireRoot(id: string) {
    const post = requirePost(id);
    if (post.root_id) throw new HttpError(400, 'Select the root message of the thread.');
    return post;
  }

  function updatePost(post: Post, fields: Partial<Post>, ...events: SocketUpdate[]): Post {
    const clock = state.clock + 1;
    const updated = { ...post, ...fields, update_at: clock };
    const posts = state.posts.map(item => item.id === post.id ? updated : item);
    commit({ ...state, posts, clock }, { type: 'post', post: updated }, ...events);
    return snapshot(updated);
  }

  return {
    close,
    subscribe(status, update) {
      if (closed) {
        status('offline');
        return () => {};
      }

      const active = { update, ready: false };
      subscription = active;
      queueMicrotask(() => {
        if (subscription !== active) return;
        active.ready = true;
        status('online');
      });
      return () => { if (subscription === active) subscription = undefined; };
    },
    async directoryAsync() {
      const channels = [];
      const members = [];
      for (const channel of state.channels) {
        const posts = rootsFor(state, channel.id);
        const lastRead = state.channelReadAt[channel.id] ?? 0;
        const unread = posts.filter(post => post.create_at > lastRead);
        channels.push({ ...channel, last_post_at: posts[0]?.create_at ?? 0, total_msg_count: posts.length });
        members.push({
          channel_id: channel.id, last_viewed_at: lastRead,
          msg_count: posts.length - unread.length, mention_count: unread.filter(mentionsDemo).length,
          notify_props: { push: state.push?.[channel.id] ?? 'default', mark_unread: state.muted.includes(channel.id) ? 'mention' : 'all' },
        });
      }
      return snapshot({ teams: [demoTeam], channels, members, favorites: state.favorites, saved: state.saved });
    },
    async usersAsync(ids) {
      return snapshot(demoUsers.filter(user => ids.includes(user.id)));
    },
    async findUsersAsync(query, teamId) {
      const term = query.trim().toLowerCase().replace(/^@/, '');
      if (!term || (teamId && teamId !== demoTeam.id)) return [];
      return snapshot(demoUsers.filter(user => `${user.username} ${user.nickname}`.toLowerCase().includes(term)));
    },
    async directAsync(userId) {
      if (!demoUsers.some(user => user.id === userId)) throw new HttpError(404, 'Demo member not found.');
      const channel = demoDirectChannel(userId);
      if (!state.channels.some(item => item.id === channel.id)) {
        commit({ ...state, channels: [...state.channels, channel] }, { type: 'refresh' });
      }
      const posts = rootsFor(state, channel.id);
      return { ...channel, last_post_at: posts[0]?.create_at ?? 0, total_msg_count: posts.length };
    },
    async postAsync(postId) {
      return snapshot(requirePost(postId));
    },
    async postsAsync(channelId, options = {}) {
      requireChannel(channelId);
      if (options.since !== undefined) {
        const since = options.since;
        return snapshot(newestFirst(state.posts.filter(post => post.channel_id === channelId && !post.root_id && post.update_at > since)));
      }

      const posts = rootsFor(state, channelId);
      const anchorId = options.before || options.after;
      if (!anchorId) return snapshot(posts.slice(0, PAGE_SIZE));
      // The anchor can be a cached tombstone from before the latest sync.
      const anchor = state.posts.find(post => post.id === anchorId && post.channel_id === channelId && !post.root_id);
      if (!anchor) return [];
      return options.before
        ? snapshot(posts.filter(post => post.create_at < anchor.create_at).slice(0, PAGE_SIZE))
        : snapshot(posts.filter(post => post.create_at > anchor.create_at).slice(-PAGE_SIZE));
    },
    async threadAsync(rootId) {
      const root = state.posts.find(post => post.id === rootId && !post.root_id);
      if (!root) throw new HttpError(404, 'Demo thread not found.');
      // Include tombstones so a relaunch can reconcile previously cached replies.
      return snapshot([root, ...state.posts.filter(post => post.root_id === rootId)]);
    },
    async threadsAsync(teamId) {
      if (teamId && teamId !== demoTeam.id) return [];
      const threads: Thread[] = [];
      for (const [id, readAt] of Object.entries(state.threadReadAt)) {
        const root = state.posts.find(post => post.id === id && !post.delete_at);
        if (!root) continue;
        const replies = state.posts.filter(post => post.root_id === id && !post.delete_at);
        const unread = replies.filter(post => post.create_at > (readAt ?? 0));
        threads.push({
          post: root, reply_count: replies.length, last_reply_at: replies[replies.length - 1]?.create_at ?? root.create_at,
          unread_replies: unread.length, unread_mentions: unread.filter(mentionsDemo).length,
        });
      }
      return snapshot(threads.sort((a, b) => b.last_reply_at - a.last_reply_at));
    },
    async readAsync(channelId, rootId) {
      requireChannel(channelId);
      if (rootId) {
        const root = requireRoot(rootId);
        if (root.channel_id !== channelId) throw new HttpError(400, 'Thread is in a different demo conversation.');
        const current = state.threadReadAt[rootId];
        if (current === undefined) return; // Viewing a thread alone does not follow it.

        const latest = [...state.posts].reverse().find(post => post.root_id === rootId && !post.delete_at)?.create_at ?? root.create_at;
        if (current >= latest) return;

        commit({ ...state, threadReadAt: { ...state.threadReadAt, [rootId]: latest } }, { type: 'refresh' });
        return;
      }

      const latest = rootsFor(state, channelId)[0]?.create_at ?? 0;
      if ((state.channelReadAt[channelId] ?? 0) >= latest) return;

      commit({ ...state, channelReadAt: { ...state.channelReadAt, [channelId]: latest } }, { type: 'refresh' });
    },
    async unreadAsync(postId) {
      const post = requirePost(postId);
      const readAt = post.create_at - 1;
      if (post.root_id) {
        requireRoot(post.root_id);
        if (state.threadReadAt[post.root_id] === readAt) return;

        commit({ ...state, threadReadAt: { ...state.threadReadAt, [post.root_id]: readAt } }, { type: 'refresh' });
      } else {
        if (state.channelReadAt[post.channel_id] === readAt) return;

        commit({ ...state, channelReadAt: { ...state.channelReadAt, [post.channel_id]: readAt } }, { type: 'refresh' });
      }
    },
    async searchAsync(query, teamId) {
      if (teamId && teamId !== demoTeam.id) return [];
      const terms = [...query.toLowerCase().matchAll(/"([^"]+)"|([^\s"]+)/g)].map(match => match[1] ?? match[2]);
      if (!terms.length) return [];
      const matches = state.posts.filter(post => {
        if (post.delete_at) return false;
        const message = post.message.toLowerCase();
        return terms.every(term => message.includes(term));
      });
      return snapshot(newestFirst(matches));
    },
    async pinsAsync(channelId) {
      requireChannel(channelId);
      return snapshot(newestFirst(state.posts.filter(post => post.channel_id === channelId && post.is_pinned && !post.delete_at)));
    },
    async savedAsync() {
      return snapshot(newestFirst(state.posts.filter(post => state.saved.includes(post.id) && !post.delete_at)));
    },
    async preferenceAsync(kind, id, value) {
      const key = kind === 'favorite_channel' ? 'favorites' : 'saved';
      if (value) {
        if (kind === 'favorite_channel') requireChannel(id);
        else requirePost(id);
      }
      if (state[key].includes(id) === value) return;

      commit({ ...state, [key]: toggleId(state[key], id, value) }, { type: 'refresh' });
    },
    async setChannelPushAsync(channelId, push) {
      requireChannel(channelId);
      commit({ ...state, push: { ...state.push, [channelId]: push } }, { type: 'refresh' });
    },
    async muteAsync(channelId, muted) {
      requireChannel(channelId);
      if (state.muted.includes(channelId) === muted) return;

      commit({ ...state, muted: toggleId(state.muted, channelId, muted) }, { type: 'refresh' });
    },
    async editAsync(postId, message) {
      const post = requirePost(postId);
      requireOwnPost(post);
      requireMessage(message);
      return updatePost(post, { message, edit_at: state.clock + 1 });
    },
    async deleteAsync(postId) {
      const post = requirePost(postId);
      requireOwnPost(post);
      const clock = state.clock + 1;
      const deleted = state.posts.filter(item => !item.delete_at && (item.id === postId || item.root_id === postId));
      const deletedIds = new Set(deleted.map(item => item.id));
      const saved = state.saved.filter(id => !deletedIds.has(id));
      const changed: Post[] = deleted.map(item => ({ ...item, delete_at: clock, update_at: clock }));
      if (post.root_id) {
        const root = requireRoot(post.root_id);
        const replyCount = state.posts.filter(item => item.root_id === root.id && !item.delete_at && item.id !== postId).length;
        changed.push({ ...root, reply_count: replyCount, update_at: clock });
      }
      const changedById = new Map(changed.map(item => [item.id, item]));
      const posts = state.posts.map(item => changedById.get(item.id) ?? item);
      commit({ ...state, posts, saved, clock }, ...changed.map(item => ({ type: 'post' as const, post: item })), { type: 'refresh' });
    },
    async pinAsync(postId, isPinned) {
      const post = requirePost(postId);
      if (!!post.is_pinned !== isPinned) updatePost(post, { is_pinned: isPinned });
    },
    async reactAsync(postId, emoji, remove) {
      const post = requirePost(postId);
      const reactions = post.metadata?.reactions ?? [];
      const reaction = { user_id: demoUser.id, post_id: postId, emoji_name: emoji };
      const isMine = (item: typeof reaction) => item.user_id === reaction.user_id && item.emoji_name === emoji;
      if (reactions.some(isMine) === !remove) return;

      const nextReactions = remove ? reactions.filter(item => !isMine(item)) : [...reactions, reaction];
      const metadata = { ...post.metadata, reactions: nextReactions };
      const event: SocketUpdate = { type: 'reaction', reaction, removed: remove };
      if (post.channel_id !== scrollLabChannelId || (emoji !== 'eyes' && emoji !== 'rocket')) {
        updatePost(post, { metadata }, event);
        return;
      }

      const clock = state.clock + 1;
      const posts = state.posts.map(item => item.id === postId ? { ...post, metadata, update_at: clock } : item);
      const next = { ...state, posts, clock };
      if (emoji === 'eyes') {
        const number = (state.scrollLabIncoming ?? 0) + 1;
        const incoming = createScrollLabPost(`${scrollLabChannelId}-incoming-${number}`, `Incoming ${number}`, clock);
        posts.push(incoming);
        commit({ ...next, scrollLabIncoming: number }, event, { type: 'post', post: incoming });
        return;
      }

      if (post.root_id === activityThreadId) {
        commit(next, event);
        stopActivity?.();
        stopActivity = streamActivity(message => {
          const reply = state.posts.find(row => row.id === activityReplyId && !row.delete_at);
          if (reply) updatePost(reply, { message, edit_at: state.clock + 1 });
        }, remove);
        return;
      }

      const latest = rootsFor(next, scrollLabChannelId).at(0);
      const events: SocketUpdate[] = [event];
      if (latest) {
        const message = scrollLabEditedBody(latest, remove);
        if (message !== latest.message) {
          const edited = { ...latest, message, edit_at: clock, update_at: clock };
          next.posts = posts.map(item => item.id === edited.id ? edited : item);
          // The tapped row gets a reaction event; only the changed body gets a post event.
          events.push({ type: 'post', post: edited });
        }
      }
      commit(next, ...events);
    },
    async createAsync(input) {
      if (input.file_ids.length) throw new HttpError(400, ATTACHMENTS_UNAVAILABLE);
      requireMessage(input.message);
      requireChannel(input.channel_id);
      const root = input.root_id ? requireRoot(input.root_id) : undefined;
      if (root && root.channel_id !== input.channel_id) throw new HttpError(400, 'Thread is in a different demo conversation.');

      // An acknowledgement can be lost on relaunch; keep a pending ID tied to one post.
      const duplicate = input.pending_post_id && state.posts.find(post => post.pending_post_id === input.pending_post_id);
      if (duplicate) return snapshot(duplicate);

      const sequence = state.sequence + 1;
      const clock = state.clock + 1;
      const post: Post = { ...input, file_ids: [], id: `demo-post-${sequence}`, user_id: demoUser.id, create_at: clock, update_at: clock };
      if (post.channel_id === scrollLabChannelId) post.metadata = scrollLabMetadata(post.id);
      const next = { ...state, posts: [...state.posts, post], clock, sequence };
      const events: SocketUpdate[] = [{ type: 'post', post }];
      if (root) {
        const replyCount = next.posts.filter(item => item.root_id === root.id && !item.delete_at).length;
        const updatedRoot = { ...root, reply_count: replyCount, update_at: clock };
        next.posts = next.posts.map(item => item.id === root.id ? updatedRoot : item);
        next.threadReadAt = { ...state.threadReadAt, [root.id]: clock };
        events.push({ type: 'post', post: updatedRoot });
      } else {
        next.channelReadAt = { ...state.channelReadAt, [post.channel_id]: clock };
      }

      commit(next, ...events, { type: 'refresh' });
      return snapshot(post);
    },
    async uploadAsync() { throw new HttpError(400, ATTACHMENTS_UNAVAILABLE); },
    download() { throw new HttpError(400, ATTACHMENTS_UNAVAILABLE); },
    async logoutAsync() { close(); },
  };
}

function withScrollLab(state: DemoState): DemoState {
  if (state.channels.some(channel => channel.id === scrollLabChannelId)) return state;

  const { channel, posts, lastPostAt } = createScrollLabSeed(demoTeam.id);
  return {
    ...state,
    channels: [...state.channels, channel],
    posts: [...state.posts, ...posts],
    clock: Math.max(state.clock, lastPostAt),
    channelReadAt: { ...state.channelReadAt, [channel.id]: lastPostAt },
  };
}

function rootsFor(state: DemoState, channelId: string) {
  return newestFirst(state.posts.filter(post => post.channel_id === channelId && !post.root_id && !post.delete_at));
}

function newestFirst(posts: Post[]) {
  return posts.sort((a, b) => b.create_at - a.create_at);
}

function mentionsDemo(post: Post) {
  return post.user_id !== demoUser.id && /(?:^|[^\w@.-])@(?:demo|channel|here|all)(?![\w-]|\.[\w-])/i.test(post.message);
}

function requireOwnPost(post: Post) {
  if (post.user_id !== demoUser.id) throw new HttpError(403, 'You can only change your own demo messages.');
}

function requireMessage(message: string) {
  if (!message.trim()) throw new HttpError(400, 'Enter a message first.');
}

function toggleId(ids: string[], id: string, value: boolean) {
  return value ? [...ids, id] : ids.filter(item => item !== id);
}

// The store, transport state, and callers should never share mutable snapshots.
function snapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
