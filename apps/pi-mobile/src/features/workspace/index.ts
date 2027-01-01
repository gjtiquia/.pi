import { conversationKey, type Account, type Post, type Reaction, type Target, type Thread, type User } from '../../model';
import type { LocalStore } from '../../persistence';
import type { Connection, Directory, SocketUpdate, Transport } from '../../transport';
import type { Workspace } from '../../ui';
import { directPartner, roomList } from './rooms';

const emptyDirectory: Directory = { teams: [], channels: [], members: [], favorites: [], saved: [] };
type Options = {
  account: Account;
  api: Transport;
  store: LocalStore;
  changed: () => void;
  notice: (text: string) => void;
};
type Controls = Omit<Workspace, 'account' | 'accounts' | 'selectAccount' | 'colors' | 'prefs' | 'revision' | 'keepAsync' | 'downloadAsync'>;

// One owner per signed-in account. A socket provides live updates, not a guarantee of complete history.
export function createWorkspace({ account, api, store, changed, notice }: Options) {
  let directory = store.read('directory', emptyDirectory);
  let teamId = store.read('team', directory.teams[0]?.id ?? '');
  let users = store.read<Record<string, User>>('users', { [account.user.id]: account.user });
  let rooms = roomList(directory, users, account.user.id);
  let followed = cachedThreads();
  let caughtUp: string | undefined;
  let saved = new Set(directory.saved);
  let lastSync = store.read<number | undefined>('lastSync', undefined);
  let problem: string | undefined;
  let status: Connection = 'connecting';
  let closed = false;
  let epoch = 0;
  let unsubscribe: (() => void) | undefined;
  let repair: ReturnType<typeof setTimeout> | undefined;
  let pendingRefresh: Promise<void> | undefined;
  let focused: Target | undefined;
  const loadingUsers = new Set<string>();
  const active = (generation: number) => !closed && epoch === generation;

  function cachedThreads() {
    return store.read<(Omit<Thread, 'post'> & { postId: string })[]>(`followed:${teamId}`, []);
  }

  function start() {
    if (closed || unsubscribe) return;
    epoch++;
    pendingRefresh = undefined;
    store.setOnline(false);
    unsubscribe = api.subscribe(next => {
      if (closed) return;
      status = next;
      if (next === 'online') requestRefresh();
      else {
        epoch++;
        caughtUp = undefined;
        pendingRefresh = undefined;
        store.setOnline(false);
      }
      changed();
    }, receive);
  }

  function pause() {
    unsubscribe?.();
    unsubscribe = undefined;
    epoch++;
    caughtUp = undefined;
    clearTimeout(repair);
    repair = undefined;
    pendingRefresh = undefined;
    store.setOnline(false);
    if (status !== 'expired') status = 'offline';
    changed();
  }

  function close() {
    if (closed) return;
    closed = true;
    pause();
    api.close();
    store.close();
  }

  function receive(event: SocketUpdate) {
    if (closed) return;
    if (event.type === 'reaction') {
      applyReaction(event.reaction, event.removed);
      return;
    }
    if (event.type === 'post') {
      const post = event.post;
      merge([post]);
      // A streaming edit changes the stored body, not channel membership or unread counters.
      if (post.edit_at && !post.delete_at) return;
      if (post.root_id) {
        const root = store.post(post.root_id);
        if (root && !post.edit_at && !post.delete_at) {
          const count = Math.max(root.reply_count ?? 0, 1);
          store.merge([{ ...root, reply_count: count }]);
        }
      }
    }
    // Throttle instead of postponing forever while a bot is editing the same post.
    if (!repair) repair = setTimeout(() => {
      repair = undefined;
      if (status === 'online') requestRefresh(false);
    }, 1800);
  }

  function applyReaction(reaction: Reaction, removed: boolean) {
    if (closed) return;
    const post = store.post(reaction.post_id);
    if (!post) return;
    const reactions = (post.metadata?.reactions ?? []).filter(item =>
      item.user_id !== reaction.user_id || item.emoji_name !== reaction.emoji_name);
    if (!removed) reactions.push(reaction);
    store.merge([{ ...post, metadata: { ...post.metadata, reactions } }]);
  }

  function remember(rows: User[]) {
    if (closed || !rows.length) return;
    // Do not persist private profile fields returned by /users/ids or /users/search.
    users = { ...users };
    for (const { id, username, first_name, last_name, nickname } of rows) {
      users[id] = { id, username, first_name, last_name, nickname };
    }
    store.put('users', users);
    rooms = roomList(directory, users, account.user.id);
    changed();
  }

  function lookup(ids: string[]) {
    const missing = [...new Set(ids)].filter(id => id && !users[id] && !loadingUsers.has(id));
    if (!missing.length) return;
    for (const id of missing) loadingUsers.add(id);
    void api.usersAsync(missing).then(remember).catch(() => {
      // Keep messages available with a generic author until the next sync.
    }).finally(() => { for (const id of missing) loadingUsers.delete(id); });
  }

  function merge(posts: Post[]) {
    if (closed || !posts.length) return;
    store.merge(posts);
    lookup(posts.map(post => post.user_id));
  }

  async function syncConversationAsync(target: Target, generation = epoch) {
    const { channelId, rootId } = target;
    if (rootId) {
      const reconcileReplies = store.beginThreadSync(channelId, rootId);
      const posts = await api.threadAsync(rootId);
      if (!active(generation)) return;
      reconcileReplies(posts);
      lookup(posts.map(post => post.user_id));
      return;
    }
    const key = `checkpoint:${channelId}`;
    const since = store.read(key, 0);
    const latest = await api.postsAsync(channelId);
    if (!active(generation)) return;
    store.mergeChannelPage(channelId, latest);
    lookup(latest.map(post => post.user_id));
    // The latest page populates the initial view; a separate since request also finds older edits.
    if (since) {
      const changes = await api.postsAsync(channelId, { since: since - 1 });
      if (!active(generation)) return;
      merge(changes);
    }
    const next = latest.reduce((timestamp, post) => Math.max(timestamp, post.update_at), since);
    if (next) store.put(key, Math.max(next, store.read(key, 0)));
  }

  function loadConversation(target: Target) {
    if (status !== 'online' || !rooms.some(room => room.id === target.channelId)) return;
    const generation = epoch;
    void syncConversationAsync(target, generation).then(() => {
      if (!active(generation) || target !== focused) return;
      caughtUp = conversationKey(target);
      changed();
    }).catch(() => {
      if (active(generation) && target === focused) notice('Could not update the conversation. Showing local history.');
    });
  }

  function setDirectory(next: Directory) {
    directory = next;
    rooms = roomList(directory, users, account.user.id);
    saved = new Set(directory.saved);
    store.put('directory', next);
    store.restrictTo(rooms.map(room => room.id));
    if (!directory.teams.some(team => team.id === teamId)) teamId = directory.teams[0]?.id ?? '';
    followed = cachedThreads();
    changed();
  }

  async function loadThreadsAsync(id: string, generation: number) {
    if (!id) return;
    const rows = await api.threadsAsync(id);
    if (!active(generation) || id !== teamId) return;
    const channels = new Set(rooms.map(room => room.id));
    const available = rows.filter(row => channels.has(row.post.channel_id) && !row.post.delete_at);
    merge(available.map(row => ({ ...row.post, reply_count: row.reply_count })));
    followed = available.map(({ post, last_reply_at, reply_count, unread_replies, unread_mentions }) =>
      ({ postId: post.id, last_reply_at, reply_count, unread_replies, unread_mentions }));
    store.put(`followed:${id}`, followed);
    changed();
  }

  async function refreshDirectoryAsync(full: boolean, generation: number) {
    const next = await api.directoryAsync();
    if (!active(generation)) return;
    setDirectory(next);
    lastSync = Date.now();
    store.put('lastSync', lastSync);
    problem = undefined;
    if (status === 'online') store.setOnline(true);
    lookup(rooms.filter(room => room.type === 'D').map(room => directPartner(room.name, account.user.id)));
    if (full && focused) loadConversation(focused);
    void loadThreadsAsync(teamId, generation).catch(() => {
      if (active(generation)) { problem = 'Could not update followed threads.'; changed(); }
    });
    if (full && next.saved.length) {
      void api.savedAsync().then(posts => { if (active(generation)) merge(posts); }).catch(() => {
        if (active(generation)) { problem = 'Some saved messages may be missing.'; changed(); }
      });
    }
    changed();
  }

  function refreshAsync(full = true) {
    if (pendingRefresh) return pendingRefresh;
    const generation = epoch;
    pendingRefresh = refreshDirectoryAsync(full, generation).catch(error => {
      if (active(generation)) {
        problem = 'Sync failed. Your downloaded messages are still here.';
        changed();
        if (status === 'online' && !repair) repair = setTimeout(() => {
          repair = undefined;
          requestRefresh();
        }, 12000);
      }
      throw error;
    }).finally(() => { if (active(generation)) pendingRefresh = undefined; });
    return pendingRefresh;
  }

  function requestRefresh(full = true) {
    void refreshAsync(full).catch(() => { /* refreshAsync reports the failure in connection status. */ });
  }

  function mutate(operation: Promise<void>, failure: string) {
    void operation.then(() => { if (!closed) requestRefresh(false); })
      .catch(() => { if (!closed) notice(failure); });
  }

  function snapshot(): Controls {
    const visible = rooms.filter(room => !room.team_id || room.team_id === teamId);
    const visibleIds = new Set(visible.map(room => room.id));
    const roots = store.posts(followed.map(row => row.postId));
    const rootsById = new Map(roots.map(post => [post.id, post]));
    const threads = followed.flatMap(({ postId, ...details }) => {
      const post = rootsById.get(postId);
      return post && visibleIds.has(post.channel_id) ? [{ ...details, post }] : [];
    });
    const team = directory.teams.find(item => item.id === teamId);
    return {
      teams: directory.teams, team, rooms: visible, users, threads, saved, lastSync, problem, caughtUp,
      status: account.demo ? 'demo' : status,
      selectTeam(id) {
        if (!directory.teams.some(item => item.id === id)) return;
        teamId = id;
        store.put('team', id);
        followed = cachedThreads();
        changed();
        requestRefresh();
      },
      refreshAsync: () => refreshAsync(),
      toggleFavorite: id => mutate(api.preferenceAsync('favorite_channel', id, !directory.favorites.includes(id)), 'Could not change favorite.'),
      setChannelPush: (id, level) => mutate(api.setChannelPushAsync(id, level), 'Could not change notification settings.'),
      toggleMute: id => mutate(api.muteAsync(id, !rooms.find(room => room.id === id)?.muted), 'Could not change notification settings.'),
      markUnread: post => mutate(api.unreadAsync(post.id, post.root_id, teamId), 'Could not mark unread.'),
      async markReadAsync(target, latestId) {
        const { channelId, rootId } = target;
        if (closed || status !== 'online' || focused !== target || caughtUp !== conversationKey(target)) return false;
        const last = store.post(latestId);
        if (!last || last.channel_id !== channelId || (last.root_id || undefined) !== rootId) return false;
        const generation = epoch;
        try {
          await api.readAsync(channelId, rootId, teamId, last.create_at);
        } catch {
          if (active(generation)) notice('Could not update read status.');
          return false;
        }
        if (!active(generation)) return false;
        requestRefresh(false);
        return true;
      },
      search: query => store.search(query).filter(post => visibleIds.has(post.channel_id)),
      async searchServerAsync(query) {
        const results = await api.searchAsync(query, teamId);
        if (!closed) lookup(results.map(post => post.user_id));
        return results.filter(post => visibleIds.has(post.channel_id));
      },
      savedPosts: () => store.posts([...saved]).filter(post => visibleIds.has(post.channel_id)),
      async pinsAsync(channelId) {
        if (status !== 'online') return store.pins(channelId);
        const posts = await api.pinsAsync(channelId);
        merge(posts);
        return posts;
      },
      async openDirectAsync(userId) {
        const channel = await api.directAsync(userId);
        if (!closed && !rooms.some(room => room.id === channel.id)) {
          setDirectory({ ...directory, channels: [...directory.channels, channel] });
        }
        return channel.id;
      },
      async findUsersAsync(query) {
        const rows = await api.findUsersAsync(query, teamId);
        remember(rows);
        return rows;
      },
      messages: store.messages,
      watch(target) {
        focused = target;
        caughtUp = undefined;
        loadConversation(target);
        return () => {
          if (focused === target) {
            focused = undefined;
            caughtUp = undefined;
          }
        };
      },
      async olderAsync(target, before) {
        const posts = await api.postsAsync(target.channelId, { before });
        if (closed) return false;
        store.mergeChannelPage(target.channelId, posts, before);
        lookup(posts.map(post => post.user_id));
        return posts.some(post => post.id !== before && !post.root_id && !post.delete_at);
      },
      getDraft: target => store.read(`draft:${conversationKey(target)}`, { text: '', uploads: [] }),
      setDraft: (target, draft) => store.put(`draft:${conversationKey(target)}`, draft),
      send: store.queue,
      retry: store.retry,
      cancel: store.cancel,
      async editAsync(message, text) {
        if (message.delivery) store.editPending(message.id, text);
        else merge([await api.editAsync(message.id, text)]);
      },
      async deleteAsync(message) {
        await api.deleteAsync(message.id);
        merge([{ ...message, delete_at: Date.now() }]);
      },
      async reactAsync(post, emoji) {
        const remove = !!post.metadata?.reactions?.some(item => item.emoji_name === emoji && item.user_id === account.user.id);
        await api.reactAsync(post.id, emoji, remove);
        applyReaction({ user_id: account.user.id, emoji_name: emoji, post_id: post.id }, remove);
      },
      async toggleSaveAsync(post) {
        const value = !saved.has(post.id);
        await api.preferenceAsync('flagged_post', post.id, value);
        if (closed) return;
        const ids = new Set(saved);
        if (value) ids.add(post.id);
        else ids.delete(post.id);
        setDirectory({ ...directory, saved: [...ids] });
      },
      async togglePinAsync(post) {
        await api.pinAsync(post.id, !post.is_pinned);
        if (!closed) merge([{ ...store.post(post.id) ?? post, is_pinned: !post.is_pinned }]);
      },
      permalink: post => `${account.url}/${team?.name ?? '_redirect'}/pl/${post.id}`,
      async resolvePermalinkAsync(url) {
        // Never pass a URL from message text to the authenticated transport.
        if (!url.startsWith(account.url + '/')) return;
        const match = /^\/([\w-]+)\/pl\/([\w-]+)\/?(?:[?#].*)?$/.exec(url.slice(account.url.length));
        if (!match || (match[1] !== team?.name && match[1] !== '_redirect')) return;
        const post = store.post(match[2]) ?? await api.postAsync(match[2]);
        if (closed || post.delete_at || !visibleIds.has(post.channel_id)) return;
        return { channelId: post.channel_id, rootId: post.root_id || post.id, focusId: post.id };
      },
    };
  }

  // No UI subscription while asleep. Only a confirmed native socket for this account can wake delivery.
  async function backgroundConnectionAsync(connected: boolean) {
    if (closed || unsubscribe) return;
    const generation = ++epoch;
    store.setOnline(false);
    if (!connected || !store.pendingCount()) return;
    const next = await api.directoryAsync();
    if (!active(generation) || unsubscribe) return;
    setDirectory(next);
    store.setOnline(true);
  }

  return {
    start, pause, close, snapshot, backgroundConnectionAsync,
    expired: () => status === 'expired',
    muted: () => rooms.filter(room => room.muted || room.push === 'none').map(room => room.id),
  };
}
