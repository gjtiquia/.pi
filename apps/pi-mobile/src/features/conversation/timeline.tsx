import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import {
  ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, Text, View,
  type ListRenderItemInfo, type NativeScrollEvent, type NativeSyntheticEvent, type ViewToken,
} from 'react-native';
import { conversationKey, type Message, type Post, type Target } from '../../model';
import { useWorkspace } from '../../ui';
import { MessageRow, type MessageEvents } from './message';
import type { ToggleMessage } from '../markdown';
import { historyWindow, newMessages, readingOffset, type Reading } from './position';
import { useMessageJump } from './use-message-jump';
import { useReadingRows } from './use-reading-rows';

const PAGE = 100;
const MAX_LOOKUP_PAGES = 8;
const BOTTOM_SLOP = 2;
// Inverted row 0 can grow on every Pi tool update. Anchor to the next row's
// moving origin in the native layout pass, not row 0's fixed origin at zero.
const preserveReader = { minIndexForVisible: 1 };
// An edge sliver of a streaming post is not a reading target. Even native
// compensation can jitter by a pixel when Markdown heights round differently.
// Short posts also count as visible as soon as the whole row is on screen.
const readingVisibility = { viewAreaCoveragePercentThreshold: 10 };
// Retain a native anchor even in a conversation with only one oversized post.
const historyEnd = <View collapsable={false} />;

export type TimelineHandle = { latest(): void; focusPost(id: string): void; markUnread(post: Post): void };
type UnreadBoundary = { after: number } | { from: string } | { replies: number };
type Lookup = { id?: string; pages: number };
type Resize = { id: string; height: number; offset: number; anchor: 'start' | 'end' };

export function Timeline({ ref, target, events, selectedId, onNotice }: {
  ref: Ref<TimelineHandle>; target: Target; events: MessageEvents; selectedId?: string; onNotice: (note: string) => void;
}) {
  const workspace = useWorkspace();
  const { account, colors, status, prefs, rooms, threads } = workspace;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const { channelId, rootId, focusId } = target;
  const storeTarget = useMemo(() => ({ channelId, rootId }), [channelId, rootId]);
  const screenFocused = useIsFocused();
  const caughtUp = workspace.caughtUp === conversationKey(target);
  const list = useRef<FlatList<Message>>(null);
  const [limit, setLimit] = useState(PAGE);
  const [older, setOlder] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const loading = useRef(false);
  const [lookup, setLookup] = useState<Lookup>();
  const [holdRead, setHoldRead] = useState(!!focusId);
  const lastRead = useRef<string | undefined>(undefined);
  const [away, setAway] = useState<string>();
  const [laidOut, setLaidOut] = useState(false);
  const geometry = useRef<Reading>({ offset: 0, viewport: 0 });
  const dragging = useRef(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const heights = useRef(new Map<string, number>());
  const resize = useRef<Resize | undefined>(undefined);
  const room = rooms.find(room => room.id === channelId);
  const threadUnread = rootId ? threads.find(thread => thread.post.id === rootId)?.unread_replies ?? 0 : 0;
  const [unread, setUnread] = useState<UnreadBoundary | undefined>(() => rootId
    ? threadUnread > 0 ? { replies: threadUnread } : undefined
    : room?.unread ? { after: room.lastRead } : undefined);

  // Keep a reader's oldest rows in the window while new messages are being inserted below.
  const { data, hasOlder } = useMemo(() => historyWindow(
    workspaceRef.current.messages(storeTarget, limit + 1, away), limit, rootId, away,
  ), [storeTarget, limit, rootId, away, workspace.revision]);
  const latest = data[0];
  const first = data.findLast(row => !row.delivery && row.id !== rootId);

  const { highlight, jump, onScrollToIndexFailed, onViewableItemsChanged } = useMessageJump(list, data, onNotice);
  const { rows, observe } = useReadingRows(data, !!away);
  const viewChanged = useCallback((event: { viewableItems: ViewToken<Message>[] }) => {
    observe(event.viewableItems);
    onViewableItemsChanged(event);
  }, [observe, onViewableItemsChanged]);
  const newCount = newMessages(data, away, account.user.id);
  const unreadId = useMemo(() => {
    if (!unread) return undefined;
    if ('from' in unread) return unread.from;
    if ('after' in unread) return data.findLast(row => !row.delivery && row.user_id !== account.user.id && row.create_at > unread.after)?.id;
    return data.filter(row => !row.delivery && row.root_id === rootId)[unread.replies - 1]?.id;
  }, [unread, data, rootId, account.user.id]);
  useEffect(() => {
    if (caughtUp && unread && 'replies' in unread && unreadId) setUnread({ from: unreadId });
  }, [caughtUp, unread, unreadId]);

  const canLoadOlder = hasOlder || (!rootId && !!first && older !== 'done');
  const cannotFetch = !hasOlder && status !== 'online' && status !== 'demo';
  const loadOlderAsync = useCallback(async () => {
    if (loading.current || !canLoadOlder || cannotFetch) return;
    if (hasOlder) {
      setLimit(count => count + PAGE);
      return;
    }
    if (!first) return;
    loading.current = true;
    setOlder('loading');
    try {
      const hasMore = await workspaceRef.current.olderAsync(storeTarget, first.id);
      setLimit(count => count + PAGE);
      setOlder(hasMore ? 'idle' : 'done');
    } catch {
      setOlder('error');
    } finally {
      loading.current = false;
    }
  }, [canLoadOlder, cannotFetch, hasOlder, first, storeTarget]);

  // Only explicit links, Unread and pins may change the initial position. Back keeps this
  // mounted list in place, while a new screen from Home always starts at native offset zero.
  useEffect(() => {
    if (!focusId) return;
    setHoldRead(true);
    setLookup({ id: focusId, pages: 0 });
  }, [focusId]);

  useEffect(() => {
    if (!lookup || !laidOut || !screenFocused || older === 'loading') return;
    if (!lookup.id && unread && 'replies' in unread && !caughtUp && !cannotFetch) return;
    const id = lookup.id ?? unreadId;
    const beforeCache = !lookup.id && unread && 'after' in unread && first && first.create_at > unread.after;
    const found = id && data.some(row => row.id === id);
    if (found && (!beforeCache || !canLoadOlder || cannotFetch || lookup.pages >= MAX_LOOKUP_PAGES)) {
      setLookup(undefined);
      setAway(latest?.id);
      jump(id);
      return;
    }
    // During a cold notification launch the directory can arrive well after the screen mounts.
    if (!hasOlder && !caughtUp && older !== 'error' && status !== 'expired') {
      if (status === 'offline') onNotice('Waiting for a connection to find this message.');
      return;
    }
    if (canLoadOlder && !cannotFetch && older !== 'error' && lookup.pages < MAX_LOOKUP_PAGES) {
      setLookup({ ...lookup, pages: lookup.pages + 1 });
      void loadOlderAsync();
      return;
    }
    onNotice('Message not found in loaded history. Load older messages or reconnect.');
    setLookup(undefined);
  }, [lookup, laidOut, screenFocused, older, unreadId, unread, first, data, latest?.id, canLoadOlder, cannotFetch,
    hasOlder, caughtUp, status, jump, loadOlderAsync, onNotice]);

  useEffect(() => {
    if (!screenFocused || !laidOut || !caughtUp || away || holdRead || !latest || latest.delivery || latest.id === lastRead.current) return;
    let current = true;
    const timer = setTimeout(() => {
      if (dragging.current || geometry.current.offset > BOTTOM_SLOP) return;
      void workspaceRef.current.markReadAsync(target, latest.id).then(confirmed => {
        if (current && confirmed) lastRead.current = latest.id;
      });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [holdRead, latest?.id, latest?.delivery, laidOut, screenFocused, away, target, caughtUp]);

  const jumpToLatest = useCallback(() => {
    setLookup(undefined);
    jump(undefined);
    setUnread(undefined);
    setHoldRead(false);
    setAway(undefined);
    geometry.current.offset = 0;
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [jump]);

  useImperativeHandle(ref, () => ({
    latest: jumpToLatest,
    focusPost(id) {
      setHoldRead(true);
      setLookup({ id, pages: 0 });
    },
    markUnread(post) {
      setHoldRead(true);
      lastRead.current = undefined;
      setUnread({ from: post.id });
      workspaceRef.current.markUnread(post);
    },
  }), [jumpToLatest]);

  const recordScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const distance = event.nativeEvent.contentOffset.y;
    geometry.current.offset = distance;
    if (distance > BOTTOM_SLOP) {
      if (!away) setAway(latest?.id);
    } else if (!dragging.current && !holdRead) {
      setAway(undefined);
    }
  };

  function finishDrag(event: NativeSyntheticEvent<NativeScrollEvent>) {
    dragging.current = false;
    // The last throttled onScroll can precede the actual resting position by a few pixels.
    const distance = event.nativeEvent.contentOffset.y;
    geometry.current.offset = distance <= BOTTOM_SLOP ? 0 : distance;
    if (distance <= BOTTOM_SLOP) {
      setAway(undefined);
      setHoldRead(false);
    }
  }

  const resizeViewport = useCallback((viewport: number) => {
    const previous = geometry.current;
    const next = { ...previous, viewport };
    if (previous.offset > BOTTOM_SLOP && !dragging.current) {
      next.offset = readingOffset(previous, next.viewport);
      if (Math.abs(next.offset - previous.offset) > 0.5) list.current?.scrollToOffset({ offset: next.offset, animated: false });
    }
    geometry.current = next;
  }, []);
  const toggle = useCallback<ToggleMessage>((id, anchor) => {
    const height = heights.current.get(id);
    const offset = geometry.current.offset <= BOTTOM_SLOP ? 0 : geometry.current.offset;
    resize.current = height ? { id, height, offset, anchor } : undefined;
    setExpanded(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const measureRow = useCallback((id: string, height: number) => {
    heights.current.set(id, height);
    const pending = resize.current;
    if (pending?.id === id) {
      resize.current = undefined;
      // Native offset zero is the bottom. Start from the pre-tap offset, not a value
      // that may already include Android's automatic visible-content correction.
      const offset = Math.max(0, pending.offset + (pending.anchor === 'start' ? height - pending.height : 0));
      geometry.current.offset = offset;
      list.current?.scrollToOffset({ offset, animated: false });
    }
  }, []);

  const rowEvents = useMemo<MessageEvents>(() => ({
    ...events,
    actions(message, pageY) {
      // Dismissing the keyboard grows the inverted viewport. History absorbs that growth
      // until offset zero, after which the pressed row moves down with the composer.
      const growth = Keyboard.metrics()?.height ?? 0;
      events.actions(message, pageY + Math.max(0, growth - geometry.current.offset));
    },
  }), [events]);

  const renderItem = useCallback(({ item, index }: ListRenderItemInfo<Message>) => {
    const previous = data[index + 1];
    const newDay = !previous || new Date(previous.create_at).toDateString() !== new Date(item.create_at).toDateString();
    const isUnread = item.id === unreadId;
    const grouped = previous && !newDay && !isUnread && previous.user_id === item.user_id && !previous.delivery
      && !item.delivery && previous.id !== rootId && item.create_at - previous.create_at < 5 * 60 * 1000;
    return <View onLayout={event => measureRow(item.id, event.nativeEvent.layout.height)}>
      <MessageRow message={item} author={workspace.users[item.user_id]} ownId={account.user.id}
        selected={item.id === selectedId} expanded={expanded.has(item.id)} toggle={toggle}
        grouped={!!grouped} day={newDay} unread={isUnread} colors={colors} compact={prefs.compact}
        focused={item.id === highlight} saved={workspace.saved.has(item.id)} inThread={!!rootId} events={rowEvents} />
    </View>;
  }, [account.user.id, colors, rowEvents, highlight, prefs.compact, rootId, unreadId, data, measureRow, workspace.saved, workspace.users,
    expanded, toggle, selectedId]);

  return (
    <View style={{ flex: 1 }}>
      {/* Keep index 1 mounted as an anchor even inside a tall newest post. FlatList still virtualizes the window. */}
      <FlatList ref={list} inverted data={rows} keyExtractor={item => item.id} renderItem={renderItem}
        removeClippedSubviews={false}
        maintainVisibleContentPosition={away ? preserveReader : undefined}
        onLayout={event => {
          const viewport = event.nativeEvent.layout.height;
          // A detached navigation screen may report a zero-height layout. Preserve its last real frame.
          if (!viewport) return;
          resizeViewport(viewport);
          setLaidOut(true);
        }}
        onScroll={recordScroll} scrollEventThrottle={32}
        onScrollBeginDrag={() => {
          dragging.current = true;
          resize.current = undefined;
          setLookup(undefined);
          jump(undefined);
          setAway(current => current ?? latest?.id);
        }}
        onScrollEndDrag={finishDrag}
        onMomentumScrollBegin={() => { dragging.current = true; }}
        onMomentumScrollEnd={finishDrag}
        onEndReached={() => {
          if (away && screenFocused && !lookup && older === 'idle') void loadOlderAsync();
        }}
        onEndReachedThreshold={0.65}
        onScrollToIndexFailed={onScrollToIndexFailed}
        viewabilityConfig={readingVisibility}
        onViewableItemsChanged={viewChanged}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="none"
        contentContainerStyle={styles.list}
        ListFooterComponent={canLoadOlder ? <View style={styles.history}>
          {older === 'loading' ? <ActivityIndicator color={colors.accent} accessibilityLabel="Loading older messages" /> :
            <Pressable accessibilityRole="button" disabled={cannotFetch} accessibilityState={{ disabled: cannotFetch }}
              onPress={() => void loadOlderAsync()} style={[styles.historyButton, { backgroundColor: colors.surface }]}>
              <Text style={{ color: cannotFetch ? colors.muted : colors.accent, fontSize: 13, fontWeight: '600' }}>
                {cannotFetch ? 'Reconnect for older messages' : older === 'error' ? 'Retry loading history' : 'Load older messages'}
              </Text>
            </Pressable>}
        </View> : historyEnd}
        ListEmptyComponent={<View style={styles.empty}>
          {status === 'connecting' ? <ActivityIndicator color={colors.accent} accessibilityLabel="Syncing conversation" /> :
            <>
              <Ionicons name={rootId ? 'chatbubble-outline' : 'chatbubbles-outline'} size={30} color={colors.accent} />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>{rootId ? 'Thread' : 'Conversation'}</Text>
              <Text style={{ color: colors.muted, textAlign: 'center' }}>{status === 'offline' || status === 'expired'
                ? 'No messages are cached on this device.' : 'No messages loaded yet.'}</Text>
            </>}
        </View>}
      />
      {(unread || away || holdRead) && <View pointerEvents="box-none" style={styles.jumps}>
        {unread && !lookup && <Jump label="Unread" icon="mail-unread-outline" onPress={() => {
          setHoldRead(true);
          setLookup({ pages: 0 });
        }} />}
        {(away || holdRead) && <Jump label={newCount ? `Latest · ${newCount} new` : 'Latest'} icon="arrow-down" onPress={jumpToLatest} />}
      </View>}
    </View>
  );
}

function Jump({ label, icon, onPress }: { label: string; icon: 'mail-unread-outline' | 'arrow-down'; onPress: () => void }) {
  const { colors } = useWorkspace();
  return <Pressable accessibilityRole="button" accessibilityLabel={`Jump to ${label.toLowerCase()}`} onPress={onPress}
    style={({ pressed }) => [styles.jump, { borderColor: colors.line, backgroundColor: pressed ? colors.tint : colors.raised }]}>
    <Ionicons name={icon} size={15} color={colors.accent} />
    <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '700' }}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  list: { paddingVertical: 6 },
  history: { alignItems: 'center', paddingVertical: 5, minHeight: 41, justifyContent: 'center' },
  historyButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 15 },
  empty: { padding: 24, alignItems: 'center', gap: 8 },
  emptyTitle: { fontSize: 17, fontWeight: '700' },
  jumps: { position: 'absolute', bottom: 9, right: 9, flexDirection: 'row', gap: 6 },
  jump: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, elevation: 2, paddingHorizontal: 10,
    minHeight: 38, alignItems: 'center', flexDirection: 'row', gap: 5 },
});
