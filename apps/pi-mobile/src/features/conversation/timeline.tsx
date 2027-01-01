import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { FlashList, type FlashListRef, type ListRenderItemInfo } from '@shopify/flash-list';
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { conversationKey, type Message, type Post, type Target } from '../../model';
import { useWorkspace } from '../../ui';
import { MessageRow, type MessageEvents } from './message';

const PAGE = 100;
const FOCUS_HISTORY_PAGES = 5;
const UNREAD_HISTORY_PAGES = 8;
const LATEST_DISTANCE = 72;
const listPosition = { startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.08, animateAutoScrollToBottom: false };
// Retain expanded history for returning visits without storing message data outside the workspace.
const recentLimits = new Map<string, number>();

export type TimelineHandle = { latest(): void; focusPost(id: string): boolean; markUnread(post: Post): void };

type UnreadBoundary = { after: number } | { from: string } | { replies: number };

export function Timeline({ ref, target, events, onNotice }: {
  ref: Ref<TimelineHandle>; target: Target; events: MessageEvents; onNotice: (note: string) => void;
}) {
  const workspace = useWorkspace();
  const { account, colors, status, prefs, rooms, threads } = workspace;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const { channelId, rootId, focusId } = target;
  const key = `${account.id}:${conversationKey(target)}`;
  const storeTarget = useMemo(() => ({ channelId, rootId }), [channelId, rootId]);
  const list = useRef<FlashListRef<Message>>(null);
  const [limit, setLimit] = useState(() => recentLimits.get(key) ?? PAGE);
  const [ready, setReady] = useState(false);
  const [older, setOlder] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const loading = useRef(false);
  const mounted = useRef(true);
  const [focusHandled, setFocusHandled] = useState<string>();
  const focusAttempts = useRef({ id: focusId, pages: 0 });
  const [highlight, setHighlight] = useState<string>();
  const [restored, setRestored] = useState(false);
  const initialScroll = useRef(workspace.getScroll(storeTarget));
  const scroll = useRef(initialScroll.current);
  const atLatest = useRef(!initialScroll.current && !focusId);
  const [showLatest, setShowLatest] = useState(!atLatest.current);
  const [holdUnread, setHoldUnread] = useState(!!focusId);
  const lastRead = useRef<string | undefined>(undefined);
  const [screenFocused, setScreenFocused] = useState(false);
  const [listingUnread, setListingUnread] = useState(false);
  const unreadPages = useRef(0);
  const room = rooms.find(room => room.id === channelId);
  const threadUnread = rootId ? threads.find(thread => thread.post.id === rootId)?.unread_replies ?? 0 : 0;
  const [unread, setUnread] = useState<UnreadBoundary | undefined>(() => rootId
    ? threadUnread > 0 ? { replies: threadUnread } : undefined
    : room?.unread ? { after: room.lastRead } : undefined);

  // Some workspace providers recreate method identities on every revision.
  const rows = useMemo(() => workspaceRef.current.messages(storeTarget, limit + 1),
    [storeTarget, limit, workspace.revision]);
  const root = rootId ? rows.find(row => row.id === rootId) : undefined;
  const canWiden = rows.length > limit;
  const visibleRows = useMemo(() => {
    if (!canWiden) return rows;
    const slice = rows.slice(-limit);
    return root && slice[0]?.id !== root.id ? [root, ...slice] : slice;
  }, [canWiden, rows, root, limit]);
  const latest = visibleRows.at(-1);
  const first = visibleRows.find(row => !row.delivery && row.id !== rootId);
  const unreadId = useMemo(() => {
    if (!unread) return undefined;
    if ('from' in unread) return unread.from;
    if ('after' in unread) return visibleRows.find(row => !row.delivery && row.create_at > unread.after)?.id;
    const replies = visibleRows.filter(row => !row.delivery && row.root_id === rootId);
    return replies[Math.max(0, replies.length - unread.replies)]?.id;
  }, [unread, visibleRows, rootId]);

  useEffect(() => {
    // Keep the divider on the same reply even after later replies arrive.
    if (unread && 'replies' in unread && unreadId && visibleRows.length > unread.replies) {
      setUnread({ from: unreadId });
    }
  }, [unread, unreadId, visibleRows.length]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useFocusEffect(useCallback(() => {
    setScreenFocused(true);
    return () => {
      setScreenFocused(false);
      workspaceRef.current.setScroll(storeTarget, scroll.current);
    };
  }, [storeTarget]));

  useEffect(() => {
    recentLimits.delete(key);
    recentLimits.set(key, limit);
    if (recentLimits.size > 40) {
      const oldest = recentLimits.keys().next().value;
      if (oldest !== undefined) recentLimits.delete(oldest);
    }
  }, [key, limit]);

  const loadOlder = useCallback(async () => {
    if (loading.current) return;
    if (canWiden) {
      setLimit(count => count + PAGE);
      return;
    }
    if (rootId || !first || older === 'done') return;
    loading.current = true;
    setOlder('loading');
    try {
      const hasMore = await workspaceRef.current.olderAsync(storeTarget, first.id);
      if (mounted.current) {
        setLimit(count => count + PAGE);
        setOlder(hasMore ? 'idle' : 'done');
      }
    } catch {
      if (mounted.current) setOlder('error');
    } finally {
      loading.current = false;
    }
  }, [canWiden, first, older, rootId, storeTarget]);

  useEffect(() => {
    if (!ready || restored || focusId || !visibleRows.length) return;
    const saved = initialScroll.current;
    if (saved) list.current?.scrollToOffset({ offset: Math.max(0, saved - 1), animated: false });
    setRestored(true);
  }, [ready, restored, focusId, visibleRows.length]);

  const scrollTo = useCallback((id: string, position: number) => {
    const index = visibleRows.findIndex(row => row.id === id);
    if (!list.current || index < 0) return false;
    void list.current.scrollToIndex({ index, viewPosition: position, animated: false }).catch(() => {
      if (mounted.current) onNotice('Could not jump to that message. Try again.');
    });
    return true;
  }, [onNotice, visibleRows]);

  useEffect(() => {
    if (focusAttempts.current.id !== focusId) focusAttempts.current = { id: focusId, pages: 0 };
    if (!screenFocused || !focusId || focusHandled === focusId || !ready) return;
    if (scrollTo(focusId, 0.25)) {
      setHighlight(focusId);
      setFocusHandled(focusId);
      setHoldUnread(true);
      setRestored(true);
      return;
    }
    if (loading.current || older === 'error') return;
    if ((older === 'done' || focusAttempts.current.pages >= FOCUS_HISTORY_PAGES) && !canWiden) {
      onNotice('Message not found in recent history. Load older messages to keep looking.');
      setFocusHandled(focusId);
      setRestored(true);
      return;
    }
    if (canWiden || (!rootId && first && (status === 'online' || status === 'demo'))) {
      // Allow the focus-aware watch to populate linked posts before paging backwards.
      const timer = setTimeout(() => {
        focusAttempts.current.pages++;
        void loadOlder();
      }, canWiden ? 0 : 500);
      return () => clearTimeout(timer);
    }
  }, [canWiden, first, focusHandled, focusId, loadOlder, older, onNotice, ready, rootId, screenFocused, scrollTo, status]);

  useEffect(() => {
    if (!screenFocused || !focusId || focusHandled === focusId) return;
    const timer = setTimeout(() => onNotice('Linked message is not loaded yet. It may be unavailable.'), 7000);
    return () => clearTimeout(timer);
  }, [focusHandled, focusId, onNotice, screenFocused]);

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(undefined), 4000);
    return () => clearTimeout(timer);
  }, [highlight]);

  useEffect(() => {
    if (!listingUnread) return;
    if (loading.current) return;
    const canPage = canWiden || (!rootId && first && older === 'idle' && (status === 'online' || status === 'demo'));
    const beforeCache = unread && 'after' in unread && first && first.create_at > unread.after;
    const beforeThreadWindow = unread && 'replies' in unread && canWiden && unread.replies >= visibleRows.length - 1;
    if (unreadPages.current < UNREAD_HISTORY_PAGES && canPage && (beforeCache || beforeThreadWindow || !unreadId)) {
      unreadPages.current++;
      void loadOlder();
      return;
    }
    if (!unreadId || !scrollTo(unreadId, 0.15)) onNotice('The unread message is not in loaded history.');
    setListingUnread(false);
  }, [canWiden, first, listingUnread, loadOlder, older, onNotice, rootId, scrollTo, status, unread, unreadId, visibleRows.length]);

  useEffect(() => {
    if (!screenFocused || !restored || showLatest || holdUnread || !latest || latest.id === lastRead.current) return;
    if (status !== 'online' && status !== 'demo') return;
    if (latest.delivery || workspace.caughtUp !== conversationKey(target)) return;
    const timer = setTimeout(() => {
      if (!atLatest.current) return;
      workspaceRef.current.markRead(target, latest.id);
      lastRead.current = latest.id;
    }, 300);
    return () => clearTimeout(timer);
  }, [holdUnread, latest, restored, screenFocused, showLatest, status, target, workspace.caughtUp]);

  const jumpToLatest = useCallback(() => {
    setListingUnread(false);
    setUnread(undefined);
    if (focusId) setFocusHandled(focusId);
    setRestored(true);
    setHoldUnread(false);
    atLatest.current = true;
    scroll.current = 0;
    setShowLatest(false);
    list.current?.scrollToEnd({ animated: true });
  }, [focusId]);

  useImperativeHandle(ref, () => ({
    latest: jumpToLatest,
    focusPost(id) {
      if (!scrollTo(id, 0.25)) return false;
      setHighlight(id);
      setHoldUnread(true);
      return true;
    },
    markUnread(post) {
      setHoldUnread(true);
      lastRead.current = undefined;
      setUnread({ from: post.id });
      workspaceRef.current.markUnread(post);
    },
  }), [jumpToLatest, scrollTo]);

  const recordScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const centered = contentSize.height - layoutMeasurement.height - contentOffset.y <= LATEST_DISTANCE;
    atLatest.current = centered;
    scroll.current = centered ? 0 : Math.max(1, contentOffset.y + 1);
    setShowLatest(!centered);
  }, []);

  const renderItem = useCallback(({ item, index }: ListRenderItemInfo<Message>) => {
    const previous = visibleRows[index - 1];
    const newDay = !previous || new Date(previous.create_at).toDateString() !== new Date(item.create_at).toDateString();
    const isUnread = item.id === unreadId;
    const grouped = previous && !newDay && !isUnread && previous.user_id === item.user_id && !previous.delivery
      && !item.delivery && previous.id !== rootId && item.create_at - previous.create_at < 5 * 60 * 1000;
    return <MessageRow message={item} author={workspace.users[item.user_id]} ownId={account.user.id}
      grouped={!!grouped} day={newDay} unread={isUnread} colors={colors} compact={prefs.compact}
      focused={item.id === highlight} saved={workspace.saved.has(item.id)} inThread={!!rootId} events={events} />;
  }, [account.user.id, colors, events, highlight, prefs.compact, rootId, unreadId, visibleRows, workspace.saved, workspace.users]);

  const canLoadOlder = canWiden || (!rootId && !!first && older !== 'done');
  const cannotFetch = !canWiden && status !== 'online' && status !== 'demo';

  return (
    <View style={{ flex: 1 }}>
      <FlashList ref={list} data={visibleRows} keyExtractor={item => item.id} renderItem={renderItem}
        extraData={workspace.saved} maintainVisibleContentPosition={listPosition}
        onLoad={() => setReady(true)} onScroll={recordScroll} scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        ListHeaderComponent={canLoadOlder ? <View style={styles.history}>
          {older === 'loading' ? <ActivityIndicator color={colors.accent} accessibilityLabel="Loading older messages" /> :
            <Pressable accessibilityRole="button" disabled={cannotFetch} accessibilityState={{ disabled: cannotFetch }}
              onPress={() => void loadOlder()} style={[styles.historyButton, { backgroundColor: colors.surface }]}>
              <Text style={{ color: cannotFetch ? colors.muted : colors.accent, fontSize: 13, fontWeight: '600' }}>
                {cannotFetch ? 'Reconnect for older messages' : older === 'error' ? 'Retry loading history' : 'Load older messages'}
              </Text>
            </Pressable>}
        </View> : null}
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
      {(unread && !listingUnread || showLatest || holdUnread) && <View pointerEvents="box-none" style={styles.jumps}>
        {unread && !listingUnread && <Jump label="Unread" icon="mail-unread-outline" onPress={() => {
          if (focusId) setFocusHandled(focusId);
          setRestored(true);
          setHoldUnread(true);
          unreadPages.current = 0;
          setListingUnread(true);
        }} />}
        {(showLatest || holdUnread) && <Jump label="Latest" icon="arrow-down" onPress={jumpToLatest} />}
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
