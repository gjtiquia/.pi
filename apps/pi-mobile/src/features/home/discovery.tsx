import { Ionicons } from '@expo/vector-icons';
import { useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { displayName } from '../../model';
import type { Post, Room, Thread, User } from '../../model';
import type { Workspace } from '../../ui';
import { CountBadge, ListRow, Note, Panel, SearchField, SectionTitle, textSize } from './home-ui';
import type { IconName } from './home-ui';
import { existingDirectRoom, matchingRooms, matchingUsers, postPreview } from './navigation';

type DiscoveryProps = { workspace: Workspace; close: () => void };

export function roomIcon(room: Room): IconName {
  switch (room.type) {
    case 'P': return 'lock-closed-outline';
    case 'D': return 'person-outline';
    case 'G': return 'people-outline';
    default: return 'chatbubble-outline';
  }
}

export function RoomRow({ workspace, room, open }: { workspace: Workspace; room: Room; open: () => void }) {
  const label = [
    room.title,
    room.type === 'P' ? 'private channel' : room.type === 'O' ? 'channel' : 'direct message',
    room.favorite && 'favorite',
    room.muted && 'muted',
    room.unread > 0 && `${room.unread} unread`,
    room.mentions > 0 && `${room.mentions} ${room.mentions === 1 ? 'mention' : 'mentions'}`,
  ].filter(Boolean).join(', ');

  return (
    <ListRow appearance={workspace} title={room.title} icon={roomIcon(room)} label={label} onPress={open}
      strong={room.mentions > 0 || (room.unread > 0 && !room.muted)} subdued={room.muted && room.mentions === 0}
      trailing={<View style={styles.roomIndicators}>
        {room.muted && <Ionicons name="notifications-off-outline" size={15} color={workspace.colors.muted} accessible={false} />}
        {room.mentions > 0 ? <CountBadge appearance={workspace} count={room.mentions} mention /> :
          room.unread > 0 && <View accessible={false} style={[styles.dot, { backgroundColor: room.muted ? workspace.colors.muted : workspace.colors.accent }]} />}
      </View>} />
  );
}

export function QuickSwitchPanel({ workspace, close, openRoom }: DiscoveryProps & { openRoom: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const results = useMemo(() => matchingRooms(workspace.rooms, deferredQuery), [workspace.rooms, deferredQuery]);

  return (
    <Panel appearance={workspace} title="Jump to conversation" close={close}>
      <SearchField appearance={workspace} query={query} setQuery={setQuery} placeholder="Find a channel or direct message" />
      <FlatList data={results} keyExtractor={room => room.id} keyboardShouldPersistTaps="handled"
        ListHeaderComponent={results.length > 0 ? <SectionTitle appearance={workspace}
          title={deferredQuery.trim() ? 'Matching conversations' : 'Recent and unread'} /> : null}
        ListEmptyComponent={<Note appearance={workspace}>{deferredQuery.trim() ? 'No conversations match your search.' : 'No conversations available yet.'}</Note>}
        renderItem={({ item }) => <RoomRow workspace={workspace} room={item} open={() => openRoom(item.id)} />} />
    </Panel>
  );
}

export function PostRow({ workspace, post, roomTitle, open, thread }: {
  workspace: Workspace; post: Post; roomTitle?: string; open: () => void; thread?: Thread;
}) {
  const author = displayName(workspace.users[post.user_id]);
  const time = thread?.last_reply_at || post.create_at;
  const replyDetail = thread ? `${thread.reply_count} ${thread.reply_count === 1 ? 'reply' : 'replies'}` : undefined;
  const unreadDetail = thread?.unread_replies ? `${thread.unread_replies} unread` : undefined;
  const mentionDetail = thread?.unread_mentions ? `${thread.unread_mentions} ${thread.unread_mentions === 1 ? 'mention' : 'mentions'}` : undefined;
  const preview = postPreview(post);
  const subtitle = [author, roomTitle ?? 'Conversation', time > 0 ? dateFormat.format(time) : undefined, replyDetail].filter(Boolean).join(' · ');

  return <ListRow appearance={workspace} title={preview} subtitle={subtitle} icon={thread ? 'chatbubbles-outline' : 'chatbox-outline'}
    label={[preview, subtitle, unreadDetail, mentionDetail].filter(Boolean).join(', ')}
    strong={!!(thread?.unread_replies || thread?.unread_mentions)} onPress={open}
    trailing={thread && <CountBadge appearance={workspace} count={thread.unread_mentions || thread.unread_replies} mention={!!thread.unread_mentions} />} />;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const canReachServer = (status: Workspace['status']) => status === 'online' || status === 'demo';

type ServerSearch = { query: string; status: 'loading' | 'failed' } | { query: string; status: 'ready'; posts: Post[] };

export function MessageSearchPanel({ workspace, close, openPost }: DiscoveryProps & { openPost: (post: Post) => void }) {
  const [query, setQuery] = useState('');
  const [server, setServer] = useState<ServerSearch>();
  const request = useRef(0);
  const term = query.trim();
  const deferredTerm = useDeferredValue(term);
  const { search, revision, colors } = workspace;
  const local = useMemo(() => {
    if (!deferredTerm) return { posts: [] };
    try {
      return { posts: search(deferredTerm) };
    } catch {
      return { posts: [], failed: true };
    }
  }, [deferredTerm, search, revision]);
  const serverForTerm = server?.query === term ? server : undefined;
  const serverPosts = serverForTerm?.status === 'ready' ? serverForTerm.posts : [];
  const roomTitles = useMemo(() => new Map(workspace.rooms.map(room => [room.id, room.title])), [workspace.rooms]);
  const canSearchServer = canReachServer(workspace.status) && (workspace.status === 'demo' || !!workspace.team);
  const isSearching = serverForTerm?.status === 'loading';
  const sections = [];
  if (serverForTerm?.status === 'ready') sections.push({ title: 'Server results', data: serverPosts });
  if (deferredTerm && term === deferredTerm) {
    const serverIds = new Set(serverPosts.map(post => post.id));
    const cached = local.posts.filter(post => !serverIds.has(post.id));
    if (cached.length || serverForTerm?.status !== 'ready') sections.push({ title: 'On this device', data: cached });
  }

  function updateQuery(value: string) {
    if (value.trim() !== term) {
      request.current++;
      setServer(undefined);
    }
    setQuery(value);
  }

  async function searchServerAsync() {
    if (!term || !canSearchServer || isSearching) return;
    Keyboard.dismiss();
    const id = ++request.current;
    setServer({ query: term, status: 'loading' });
    try {
      const posts = await workspace.searchServerAsync(term);
      if (request.current === id) setServer({ query: term, status: 'ready', posts });
    } catch {
      if (request.current === id) setServer({ query: term, status: 'failed' });
    }
  }

  return (
    <Panel appearance={workspace} title="Search messages" close={close}>
      <SearchField appearance={workspace} query={query} setQuery={updateQuery} placeholder="Search for words or phrases" onSubmit={searchServerAsync} />
      {!term ? <Note appearance={workspace}>Search downloaded messages as you type, or search the server for more.</Note> :
        <>
          {canSearchServer ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: isSearching, busy: isSearching }}
            onPress={searchServerAsync} disabled={isSearching} android_ripple={{ color: colors.tint }}
            style={[styles.searchServer, { borderColor: colors.line }]}>
            {isSearching ? <ActivityIndicator size="small" color={colors.accent} /> :
              <Ionicons name="cloud-outline" color={colors.accent} size={20} accessible={false} />}
            <Text style={{ flex: 1, color: colors.accent, fontSize: textSize(workspace, 15), fontWeight: '700' }}>
              {isSearching ? 'Searching server…' : serverForTerm?.status === 'failed' ? 'Retry server search' : 'Search server'}
            </Text>
          </Pressable> : <Note appearance={workspace}>{canReachServer(workspace.status) ? 'Select a team to search the server.' : 'Server search is unavailable. Downloaded messages are still searchable.'}</Note>}
          {serverForTerm?.status === 'failed' && <Note appearance={workspace} error>Server search failed. You can retry or use downloaded results.</Note>}
          <SectionList sections={sections} keyExtractor={post => post.id} keyboardShouldPersistTaps="handled"
            stickySectionHeadersEnabled={false}
            renderSectionHeader={({ section }) => <>
              <SectionTitle appearance={workspace} title={section.title} />
              {section.data.length === 0 && <Note appearance={workspace}>{section.title === 'Server results' ?
                'The server found no matches.' : local.failed ? 'Could not search downloaded messages.' : 'No downloaded messages match.'}</Note>}
            </>}
            renderItem={({ item }) => <PostRow workspace={workspace} post={item} roomTitle={roomTitles.get(item.channel_id)} open={() => openPost(item)} />} />
        </>}
    </Panel>
  );
}

export function DirectMessagePanel({ workspace, close, openRoom }: DiscoveryProps & { openRoom: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [remote, setRemote] = useState<{ term: string; users: User[]; failed?: boolean }>();
  const [directoryRetry, setDirectoryRetry] = useState(0);
  const [opening, setOpening] = useState<string>();
  const [problem, setProblem] = useState('');
  const active = useRef(true);
  const openingRef = useRef(false);
  const term = query.trim().replace(/^@/, '');
  const { account, users, rooms, status, colors } = workspace;
  const findUsersAsync = useEffectEvent((query: string) => workspace.findUsersAsync(query));
  const canFind = canReachServer(status);
  const local = useMemo(() => matchingUsers(users, account.user.id, term), [users, account.user.id, term]);
  const remoteForTerm = remote?.term === term && canFind ? remote : undefined;
  const isFinding = !!(term && canFind && !remoteForTerm);
  const localIds = new Set(local.map(user => user.id));
  const results = [...local, ...(remoteForTerm?.users ?? []).filter(user => user.id !== account.user.id && !localIds.has(user.id))];

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!canFind || !term) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const matches = await findUsersAsync(term);
        if (current) setRemote({ term, users: matches });
      } catch {
        if (current) setRemote({ term, users: [], failed: true });
      }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [term, canFind, directoryRetry]);

  async function startDirectAsync(user: User) {
    if (openingRef.current) return;
    const existing = existingDirectRoom(rooms, account.user.id, user.id);
    if (existing) {
      openRoom(existing.id);
      return;
    }
    if (!canFind) return;
    openingRef.current = true;
    setOpening(user.id);
    setProblem('');
    Keyboard.dismiss();
    try {
      const id = await workspace.openDirectAsync(user.id);
      if (active.current) openRoom(id);
    } catch {
      if (active.current) setProblem(`Could not open a conversation with ${displayName(user)}. Try again.`);
    } finally {
      openingRef.current = false;
      if (active.current) setOpening(undefined);
    }
  }

  function dismiss() {
    // The server may finish creating a DM after this panel has been dismissed.
    active.current = false;
    close();
  }

  return (
    <Panel appearance={workspace} title="New direct message" close={dismiss}>
      <SearchField appearance={workspace} query={query} setQuery={value => {
        if (term !== value.trim().replace(/^@/, '')) setRemote(undefined);
        setProblem('');
        setQuery(value);
      }} placeholder="Find a member by name or username" />
      {!canFind && <Note appearance={workspace}>You can open existing direct messages. Starting a new one needs a connection.</Note>}
      {remoteForTerm?.failed && <>
        <Note appearance={workspace} error>Could not search the server directory. Showing known members.</Note>
        <ListRow appearance={workspace} icon="refresh-outline" title="Retry directory search" onPress={() => {
          setRemote(undefined);
          setDirectoryRetry(retry => retry + 1);
        }} />
      </>}
      {!!problem && <Note appearance={workspace} error>{problem}</Note>}
      <FlatList data={results} keyExtractor={user => user.id} keyboardShouldPersistTaps="handled"
        ListHeaderComponent={results.length > 0 ? <SectionTitle appearance={workspace} title="People" /> : null}
        ListFooterComponent={isFinding ? <ActivityIndicator accessibilityLabel="Searching directory" color={colors.accent} style={styles.spinner} /> : null}
        ListEmptyComponent={!isFinding ? <Note appearance={workspace}>{term ? 'No matching members found.' : 'Enter a name or username to find someone.'}</Note> : null}
        renderItem={({ item }) => {
          const available = canFind || !!existingDirectRoom(rooms, account.user.id, item.id);
          const displayedUsername = `@${item.username}`;
          return <ListRow appearance={workspace} title={displayName(item)} icon="person-circle-outline"
            subtitle={available ? displayedUsername : `${displayedUsername} · No existing message offline`}
            disabled={!available || !!opening} onPress={() => startDirectAsync(item)}
            trailing={opening === item.id ? <ActivityIndicator accessibilityLabel="Opening conversation" color={colors.accent} /> : undefined} />;
        }} />
    </Panel>
  );
}

const styles = StyleSheet.create({
  roomIndicators: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, marginEnd: 5 },
  searchServer: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12,
    paddingVertical: 8, marginHorizontal: 14, borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  spinner: { paddingVertical: 16 },
});
