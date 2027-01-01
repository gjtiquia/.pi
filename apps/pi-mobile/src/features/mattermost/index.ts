import type { Channel, FileInfo, Membership, Post, Team, Thread, User } from '../../model';
import { HttpError, type Login, type Session, type Transport } from '../../transport';
import { assertOpen, createApi, native, pathSegment, requireToken, serverUrl, whileOpenAsync, withQuery } from './http';
import { createSocket } from './socket';

const PAGE_SIZE = 50;
const UPLOAD_TIMEOUT_MS = 120_000;
const ME = '/users/me';
const PREFERENCES = `${ME}/preferences`;

type Preference = { user_id: string; category: string; name: string; value: string };
type PostList = { order?: string[]; posts?: Record<string, Post>; has_next?: boolean; first_inaccessible_post_time?: number };
type ThreadRow = Omit<Thread, 'post'> & { id?: string; post: Post | null };

export async function loginAsync(input: Login): Promise<Session> {
  const url = serverUrl(input.url);
  if ('token' in input) {
    const token = requireToken(input.token);
    const user = await createApi(url, token).jsonAsync<User>(ME);
    return { url, token, user: requireUser(user) };
  }

  const { data, headers } = await createApi(url).responseAsync<User>('/users/login', {
    method: 'POST', json: { login_id: input.login, password: input.password, token: input.mfa || undefined },
  });
  const token = headers.get('Token');
  if (!token) throw new Error('Mattermost login did not return a session token.');
  return { url, token: requireToken(token), user: requireUser(data) };
}

export function createTransport(session: Session): Transport {
  const url = serverUrl(session.url);
  const token = requireToken(session.token);
  const userId = session.user.id;
  const controller = new AbortController();
  const { signal } = controller;
  const socket = createSocket(url, token, () => api.jsonAsync<User>(ME));
  const api = createApi(url, token, { signal, onUnauthorized: socket.expire });
  const channelRoute = (id: string) => `/channels/${pathSegment(id)}`;
  const postRoute = (id: string) => `/posts/${pathSegment(id)}`;
  const threadsRoute = (teamId: string) => `${ME}/teams/${pathSegment(teamId)}/threads`;

  function close() {
    socket.close();
    controller.abort();
  }

  async function directoryAsync() {
    const [teams, preferences] = await Promise.all([
      api.jsonAsync<Team[] | null>(`${ME}/teams`).then(items => items ?? []),
      api.jsonAsync<Preference[] | null>(PREFERENCES).then(items => items ?? []),
    ]);
    const [channels, members] = await Promise.all([
      allChannelsAsync(teams),
      allMembersAsync(teams),
    ]);

    return {
      teams,
      channels: distinctBy(channels.filter(channel => !channel.delete_at), channel => channel.id),
      members: distinctBy(members, member => member.channel_id)
        .map(member => ({ ...member, last_viewed_at: member.last_viewed_at ?? 0 })),
      favorites: preferenceIds(preferences, 'favorite_channel'),
      saved: preferenceIds(preferences, 'flagged_post'),
    };
  }

  async function allChannelsAsync(teams: Team[]) {
    try {
      // The server streams the complete JSON array; this includes teamless DMs and GMs.
      return (await api.jsonAsync<Channel[] | null>(`${ME}/channels`)) ?? [];
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 404)) throw error;
      return (await Promise.all(teams.map(team => api.jsonAsync<Channel[] | null>(
        `${ME}/teams/${pathSegment(team.id)}/channels`,
      )))).flatMap(channels => channels ?? []);
    }
  }

  async function allMembersAsync(teams: Team[]) {
    try {
      return await collectPagesAsync(page => api.jsonAsync<Membership[] | null>(withQuery(`${ME}/channel_members`, {
        page, per_page: PAGE_SIZE,
      })), member => member.channel_id);
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 404)) throw error;
      return (await Promise.all(teams.map(team => api.jsonAsync<Membership[] | null>(
        `${ME}/teams/${pathSegment(team.id)}/channels/members`,
      )))).flatMap(members => members ?? []);
    }
  }

  return {
    close,
    subscribe: socket.subscribe,
    directoryAsync,
    async usersAsync(ids) {
      const distinctIds = [...new Set(ids)];
      const requests = [];
      for (let first = 0; first < distinctIds.length; first += PAGE_SIZE) {
        requests.push(api.jsonAsync<User[]>('/users/ids', { method: 'POST', json: distinctIds.slice(first, first + PAGE_SIZE) }));
      }
      return (await Promise.all(requests)).flat();
    },
    findUsersAsync(query, teamId) {
      if (!query.trim()) return Promise.resolve([]);
      return api.jsonAsync<User[]>('/users/search', { method: 'POST', json: { term: query.trim(), team_id: teamId } });
    },
    directAsync(userIdToMessage) {
      return api.jsonAsync<Channel>('/channels/direct', { method: 'POST', json: [userId, userIdToMessage] });
    },
    postAsync(postId) {
      return api.jsonAsync<Post>(postRoute(postId));
    },
    async postsAsync(channelId, options = {}) {
      // The caller owns timeline/history pagination via the before or after anchor.
      const cursor = options.since !== undefined ? { since: options.since } : {
        before: options.before, after: options.before ? undefined : options.after, page: 0, per_page: PAGE_SIZE,
      };
      const list = await api.jsonAsync<PostList>(withQuery(`${channelRoute(channelId)}/posts`, {
        ...cursor, collapsedThreads: true, collapsedThreadsExtended: true,
      }));
      return orderedPosts(list);
    },
    async threadAsync(rootId) {
      const path = `${postRoute(rootId)}/thread`;
      const posts = new Map<string, Post>();
      let cursor: Post | undefined;
      for (;;) {
        const list = await api.jsonAsync<PostList>(withQuery(path, {
          perPage: PAGE_SIZE, direction: 'down', collapsedThreads: true, collapsedThreadsExtended: true,
          fromPost: cursor?.id, fromCreateAt: cursor?.create_at,
        }));
        const root = list.posts?.[rootId];
        if (list.first_inaccessible_post_time) throw new Error('Mattermost thread history is not accessible.');
        if (root?.id !== rootId || !Array.isArray(list.order) || typeof list.has_next !== 'boolean') {
          throw new Error('Mattermost did not return a complete thread page.');
        }
        posts.set(rootId, root);

        // The collapsed-thread store returns the root again plus up to perPage replies,
        // ordered by (create_at, id). has_next is computed before any server filtering.
        let next: Post | undefined;
        for (const id of list.order) {
          if (id === rootId) continue;
          const reply = list.posts?.[id];
          const previous = next ?? cursor;
          if (reply?.id !== id || reply.root_id !== rootId || !Number.isSafeInteger(reply.create_at) || reply.create_at <= 0 ||
              (previous && reply.create_at < previous.create_at) || posts.has(id)) {
            throw new Error('Mattermost returned an invalid thread page.');
          }
          posts.set(id, reply);
          next = reply;
        }
        if (list.has_next === false) return [...posts.values()];
        if (!next) throw new Error('Mattermost thread pagination did not advance.');
        cursor = next;
      }
    },
    async threadsAsync(teamId) {
      const threads: Thread[] = [];
      const seen = new Set<string>();
      let before: string | undefined;
      for (;;) {
        const result = await api.jsonAsync<{ threads: ThreadRow[] | null }>(withQuery(threadsRoute(teamId), {
          before, per_page: PAGE_SIZE, extended: true, threadsOnly: true,
        }));
        const rows = result.threads ?? [];
        let next: string | undefined;
        for (const row of rows) {
          const id = row.id ?? row.post?.id;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          next = id;
          if (row.post) threads.push({ ...row, post: row.post });
        }
        if (rows.length < PAGE_SIZE || !next) return threads;
        before = next;
      }
    },
    async readAsync(channelId, rootId, teamId, lastSeenAt) {
      if (rootId) {
        if (!teamId || lastSeenAt === undefined || !Number.isSafeInteger(lastSeenAt) || lastSeenAt <= 0) {
          throw new Error('A team and the last seen post timestamp are required to mark a thread read.');
        }
        return api.emptyAsync(`${threadsRoute(teamId)}/${pathSegment(rootId)}/read/${lastSeenAt}`, { method: 'PUT' });
      }
      return api.emptyAsync('/channels/members/me/view', {
        method: 'POST', json: { channel_id: channelId, collapsed_threads_supported: true },
      });
    },
    async unreadAsync(postId, rootId, teamId) {
      if (rootId && rootId !== postId) {
        if (!teamId) throw new Error('A team is required to mark a thread reply unread.');
        return api.emptyAsync(`${threadsRoute(teamId)}/${pathSegment(rootId)}/set_unread/${pathSegment(postId)}`, { method: 'POST' });
      }
      return api.emptyAsync(`${ME}${postRoute(postId)}/set_unread`, {
        method: 'POST', json: { collapsed_threads_supported: true },
      });
    },
    async searchAsync(query, teamId) {
      const terms = query.trim();
      if (!terms) return [];
      const path = teamId ? `/teams/${pathSegment(teamId)}/posts/search` : '/posts/search';
      return collectPagesAsync(async page => orderedPosts(await api.jsonAsync<PostList>(path, {
        method: 'POST', json: { terms, is_or_search: false, page, per_page: PAGE_SIZE },
      })), post => post.id);
    },
    async pinsAsync(channelId) {
      return orderedPosts(await api.jsonAsync<PostList>(`${channelRoute(channelId)}/pinned`));
    },
    savedAsync() {
      return collectPagesAsync(async page => orderedPosts(await api.jsonAsync<PostList>(withQuery(`${ME}/posts/flagged`, {
        page, per_page: PAGE_SIZE,
      }))), post => post.id);
    },
    preferenceAsync(category, name, value) {
      const json: Preference[] = [{ user_id: userId, category, name, value: 'true' }];
      return value ? api.emptyAsync(PREFERENCES, { method: 'PUT', json })
        : api.emptyAsync(`${PREFERENCES}/delete`, { method: 'POST', json });
    },
    setChannelPushAsync(channelId, push) {
      return api.emptyAsync(`${channelRoute(channelId)}/members/${pathSegment(userId)}/notify_props`, {
        method: 'PUT', json: { push },
      });
    },
    muteAsync(channelId, muted) {
      return api.emptyAsync(`${channelRoute(channelId)}/members/${pathSegment(userId)}/notify_props`, {
        method: 'PUT', json: { mark_unread: muted ? 'mention' : 'all' },
      });
    },
    editAsync(postId, message) {
      return api.jsonAsync<Post>(`${postRoute(postId)}/patch`, { method: 'PUT', json: { message } });
    },
    deleteAsync(postId) {
      return api.emptyAsync(postRoute(postId), { method: 'DELETE' });
    },
    pinAsync(postId, pinned) {
      return api.emptyAsync(`${postRoute(postId)}/${pinned ? 'pin' : 'unpin'}`, { method: 'POST' });
    },
    reactAsync(postId, emoji, remove) {
      if (remove) return api.emptyAsync(`${ME}${postRoute(postId)}/reactions/${pathSegment(emoji)}`, { method: 'DELETE' });
      return api.emptyAsync('/reactions', { method: 'POST', json: { user_id: userId, post_id: postId, emoji_name: emoji } });
    },
    async createAsync(post) {
      // A timeout or broken response doesn't tell us whether Mattermost committed the post.
      const result = await api.jsonAsync<Post>('/posts', { method: 'POST', json: post });
      if (!result?.id) throw new Error('Mattermost did not confirm the post.');
      return result;
    },
    async uploadAsync(channelId, file, progress) {
      assertOpen(signal);
      progress(0);
      const bytes = await whileOpenAsync(signal, () => localFileBytesAsync(file.uri, signal));
      const path = withQuery('/files', { channel_id: channelId, filename: file.name });
      const result = await api.jsonAsync<{ file_infos: FileInfo[] }>(path, {
        method: 'POST', bytes, timeoutMs: UPLOAD_TIMEOUT_MS,
      });
      assertOpen(signal);
      const id = result.file_infos?.[0]?.id;
      if (!id) throw new Error('Mattermost did not return an uploaded file ID.');
      progress(1);
      return id;
    },
    download: api.download,
    logoutAsync() {
      close();
      return createApi(url, token).emptyAsync('/users/logout', { method: 'POST' });
    },
  };
}

function requireUser(user: User) {
  if (!user?.id || typeof user.username !== 'string') throw new Error('Mattermost did not return a user profile.');
  return user;
}

function preferenceIds(preferences: Preference[], category: string) {
  return [...new Set(preferences.filter(p => p.category === category && p.value === 'true').map(p => p.name))];
}

function distinctBy<T>(items: T[], key: (item: T) => string) {
  return [...new Map(items.map(item => [key(item), item])).values()];
}

function orderedPosts(list: PostList): Post[] {
  const posts = list.posts ?? {};
  return list.order?.flatMap(id => posts[id] ? [posts[id]] : []) ?? Object.values(posts);
}

async function collectPagesAsync<T>(loadAsync: (page: number) => Promise<T[] | null>, key: (item: T) => string) {
  const all = new Map<string, T>();
  for (let page = 0; ; page++) {
    const items = (await loadAsync(page)) ?? [];
    const previousSize = all.size;
    for (const item of items) all.set(key(item), item);
    // Older servers may ignore some pagination parameters and return the same page again.
    if (items.length < PAGE_SIZE || all.size === previousSize) return [...all.values()];
  }
}

async function localFileBytesAsync(uri: string, signal: AbortSignal) {
  if (native && /^(file|content):\/\//.test(uri)) {
    const { File } = await import('expo-file-system');
    assertOpen(signal);
    return new File(uri).arrayBuffer();
  }
  if (!native && uri.startsWith('blob:')) {
    const response = await fetch(uri, { signal, credentials: 'omit', redirect: 'error' });
    assertOpen(signal);
    if (response.ok) return response.arrayBuffer();
  }
  throw new Error('Upload requires a local file.');
}
