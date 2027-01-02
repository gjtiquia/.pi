import { Ionicons } from '@expo/vector-icons';
import { useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Post, Target } from '../../model';
import { useWorkspace } from '../../ui';
import type { Screen, Workspace } from '../../ui';
import { DirectMessagePanel, MessageSearchPanel, PostRow, QuickSwitchPanel, RoomRow } from './discovery';
import { CountBadge, IconButton, Note, textSize } from './home-ui';
import type { IconName } from './home-ui';
import { hasUnread, postTarget, roomSections } from './navigation';
import { ConnectionNotice, RoomOptions, WorkspaceHeader, WorkspacePanel } from './workspace';

type Tab = 'Home' | 'Threads' | 'Saved';
type Panel = { type: 'workspaces' | 'quick' | 'search' | 'direct' } | { type: 'room'; id: string };

export function HomeScreen({ navigation }: Screen<'Home'>) {
  const workspace = useWorkspace();
  return <WorkspaceHome key={`${workspace.account.id}:${workspace.team?.id ?? ''}`} navigation={navigation} workspace={workspace} />;
}

function WorkspaceHome({ navigation, workspace }: { navigation: Screen<'Home'>['navigation']; workspace: Workspace }) {
  const [tab, setTab] = useState<Tab>('Home');
  const [panel, setPanel] = useState<Panel>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshProblem, setRefreshProblem] = useState('');
  const refreshInProgress = useRef(false);
  const { colors, rooms, threads, saved, revision, prefs, savedPosts } = workspace;
  const sections = useMemo(() => roomSections(rooms), [rooms]);
  const roomTitles = useMemo(() => new Map(rooms.map(room => [room.id, room.title])), [rooms]);
  const followed = useMemo(() => [...threads].sort((a, b) =>
    (b.last_reply_at || b.post.create_at) - (a.last_reply_at || a.post.create_at)), [threads]);
  const savedResults = useMemo(() => {
    if (tab !== 'Saved') return { data: [] };
    try {
      return { data: [...savedPosts()].sort((a, b) => b.create_at - a.create_at) };
    } catch {
      return { data: [], failed: true };
    }
  }, [tab, saved, revision, savedPosts]);

  const threadMentions = threads.reduce((count, item) => count + (item.unread_mentions ?? 0), 0);
  const unreadThreads = threads.filter(item => item.unread_replies > 0).length;
  const unreadRooms = rooms.filter(hasUnread).length;
  const selectedRoom = panel?.type === 'room' ? rooms.find(room => room.id === panel.id) : undefined;

  async function refreshAsync() {
    if (refreshInProgress.current) return;
    refreshInProgress.current = true;
    setRefreshing(true);
    setRefreshProblem('');
    try {
      await workspace.refreshAsync();
    } catch {
      setRefreshProblem('Refresh failed. Your downloaded data is still available.');
    } finally {
      refreshInProgress.current = false;
      setRefreshing(false);
    }
  }

  function closePanel() {
    Keyboard.dismiss();
    setPanel(undefined);
  }

  function openTarget(target: Target) {
    closePanel();
    navigation.navigate('Conversation', target);
  }

  function signIn() {
    closePanel();
    navigation.navigate('Login');
  }

  function openRoom(channelId: string) { openTarget({ channelId }); }
  function openPost(post: Post) { openTarget(postTarget(post)); }

  const notice = <ConnectionNotice workspace={workspace} problem={refreshProblem || workspace.problem} refresh={refreshAsync} signIn={signIn} />;
  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={refreshAsync} tintColor={colors.accent}
    colors={[colors.accent]} progressBackgroundColor={colors.raised} />;

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.bg }]}>
      <WorkspaceHeader workspace={workspace} switchWorkspace={() => setPanel({ type: 'workspaces' })}
        openSettings={() => navigation.navigate('Settings')} />
      {tab === 'Home' && <SectionList sections={sections} keyExtractor={room => room.id}
        refreshControl={refreshControl} stickySectionHeadersEnabled={false} contentContainerStyle={styles.listContent}
        ListHeaderComponent={<>
          {notice}
          <View style={[styles.commandCard, { borderColor: colors.line, backgroundColor: colors.surface }] }>
            <Pressable accessibilityRole="button" accessibilityLabel="Search messages" onPress={() => setPanel({ type: 'search' })}
              style={[styles.searchButton, { backgroundColor: colors.tint }]} android_ripple={{ foreground: true, color: colors.accent + '25' }}>
              <Ionicons name="search-outline" size={23} color={colors.accent} accessible={false} />
              <View style={styles.searchText}>
                <Text style={{ color: colors.text, fontSize: textSize(workspace, 16), fontWeight: '800' }}>Search messages</Text>
                <Text style={{ color: colors.muted, fontSize: textSize(workspace, 12) }}>Find a message on this device or server</Text>
              </View>
            </Pressable>
            <View style={styles.shortcuts}>
              <Shortcut workspace={workspace} icon="flash-outline" title="Quick switch" press={() => setPanel({ type: 'quick' })} />
              <Shortcut workspace={workspace} icon="create-outline" title="New DM" press={() => setPanel({ type: 'direct' })} />
            </View>
          </View>
          <View style={styles.listHeading}>
            <Text accessibilityRole="header" style={{ flex: 1, color: colors.text, fontSize: textSize(workspace, 22), fontWeight: '800' }}>Conversations</Text>
            {unreadRooms > 0 && <Text style={{ color: colors.accent, fontSize: textSize(workspace, 12), fontWeight: '700' }}>{unreadRooms} unread</Text>}
          </View>
        </>}
        ListEmptyComponent={<Note appearance={workspace}>{workspace.status === 'connecting' ? 'Loading conversations…' :
          'No conversations to show. Switch teams, start a direct message, or pull down to refresh.'}</Note>}
        renderSectionHeader={({ section }) => <View style={[styles.roomSection, { paddingTop: prefs.compact ? 10 : 13 }]}>
          <Text accessibilityRole="header" style={{ color: colors.muted, fontSize: textSize(workspace, 13), fontWeight: '800' }}>{section.title}</Text>
          <View style={[styles.sectionRule, { backgroundColor: colors.line }]} />
        </View>}
        renderItem={({ item }) => <View style={styles.roomRow}>
          <View style={styles.roomMain}><RoomRow workspace={workspace} room={item} open={() => openRoom(item.id)} /></View>
          <IconButton appearance={workspace} icon="ellipsis-vertical" label={`Options for ${item.title}`}
            onPress={() => setPanel({ type: 'room', id: item.id })} />
        </View>} />}
      {tab === 'Threads' && <FlatList data={followed} keyExtractor={item => item.post.id} refreshControl={refreshControl}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={<>{notice}<ListHeading workspace={workspace} title="Followed threads" /></>}
        ListEmptyComponent={<Note appearance={workspace}>{workspace.status === 'connecting' ? 'Loading followed threads…' :
          workspace.status === 'offline' || workspace.status === 'expired' ? 'No followed threads are available offline.' :
            'No followed threads yet. Threads you follow will appear here.'}</Note>}
        renderItem={({ item }) => <PostRow workspace={workspace} post={item.post} roomTitle={roomTitles.get(item.post.channel_id)}
          thread={item} open={() => openTarget(postTarget(item.post, true))} />} />}
      {tab === 'Saved' && <FlatList data={savedResults.data} keyExtractor={item => item.id} refreshControl={refreshControl}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={<>{notice}<ListHeading workspace={workspace} title="Saved messages" /></>}
        ListEmptyComponent={<Note appearance={workspace} error={savedResults.failed}>{savedResults.failed ?
          'Could not load saved messages. Pull down to retry.' : saved.size || workspace.status === 'offline' || workspace.status === 'expired' ?
            'No downloaded saved messages are available.' : 'No saved messages yet. Save a message to come back to it later.'}</Note>}
        renderItem={({ item }) => <PostRow workspace={workspace} post={item} roomTitle={roomTitles.get(item.channel_id)} open={() => openPost(item)} />} />}
      <View accessibilityRole="tablist" style={[styles.tabBar, { backgroundColor: colors.bg, borderTopColor: colors.line }]}>
        <TabButton workspace={workspace} tab="Home" active={tab} icon="home-outline" chosenIcon="home" select={setTab} />
        <TabButton workspace={workspace} tab="Threads" active={tab} icon="chatbubbles-outline" chosenIcon="chatbubbles"
          count={threadMentions || unreadThreads} mentions={!!threadMentions} select={setTab} />
        <TabButton workspace={workspace} tab="Saved" active={tab} icon="bookmark-outline" chosenIcon="bookmark" select={setTab} />
      </View>
      {panel?.type === 'workspaces' && <WorkspacePanel workspace={workspace} close={closePanel} addServer={signIn} refresh={refreshAsync} />}
      {panel?.type === 'quick' && <QuickSwitchPanel workspace={workspace} close={closePanel} openRoom={openRoom} />}
      {panel?.type === 'search' && <MessageSearchPanel workspace={workspace} close={closePanel} openPost={openPost} />}
      {panel?.type === 'direct' && <DirectMessagePanel workspace={workspace} close={closePanel} openRoom={openRoom} />}
      {selectedRoom && <RoomOptions workspace={workspace} room={selectedRoom} close={closePanel} />}
    </SafeAreaView>
  );
}

function Shortcut({ workspace, icon, title, press }: { workspace: Workspace; icon: IconName; title: string; press: () => void }) {
  const { colors } = workspace;
  return (
    <Pressable accessibilityRole="button" onPress={press} android_ripple={{ foreground: true, color: colors.accent + '25' }}
      style={[styles.shortcut, { backgroundColor: colors.raised, borderColor: colors.line }]}>
      <Ionicons name={icon} color={colors.accent} size={18} accessible={false} />
      <Text style={{ flexShrink: 1, color: colors.text, fontSize: textSize(workspace, 13), fontWeight: '700' }}>{title}</Text>
    </Pressable>
  );
}

function ListHeading({ workspace, title }: { workspace: Workspace; title: string }) {
  return <View style={styles.listHeading}>
    <Text accessibilityRole="header" style={{ color: workspace.colors.text, fontSize: textSize(workspace, 22), fontWeight: '800' }}>{title}</Text>
  </View>;
}

function TabButton({ workspace, tab, active, icon, chosenIcon, count = 0, mentions = false, select }: {
  workspace: Workspace; tab: Tab; active: Tab; icon: IconName; chosenIcon: IconName;
  count?: number; mentions?: boolean; select: (tab: Tab) => void;
}) {
  const { colors } = workspace;
  const selected = tab === active;
  const emphasis = selected ? colors.accent : colors.muted;
  const countLabel = mentions ? `${count} ${count === 1 ? 'mention' : 'mentions'}` : `${count} unread ${count === 1 ? 'thread' : 'threads'}`;
  return (
    <Pressable accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={count ? `${tab}, ${countLabel}` : tab}
      onPress={() => select(tab)} android_ripple={{ color: colors.tint }} style={styles.tabButton}>
      <View style={[styles.tabIcon, { backgroundColor: selected ? colors.tint : undefined }]}>
        <Ionicons name={selected ? chosenIcon : icon} size={19} color={emphasis} accessible={false} />
        <CountBadge appearance={workspace} count={count} mention={mentions} />
      </View>
      <Text style={{ textAlign: 'center', color: emphasis, fontSize: textSize(workspace, 12), fontWeight: selected ? '800' : '600' }}>{tab}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  listContent: { paddingBottom: 18 },
  commandCard: { marginHorizontal: 14, marginTop: 12, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 8, gap: 7 },
  searchButton: { minHeight: 54, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 11, overflow: 'hidden' },
  searchText: { flex: 1, gap: 2 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  shortcut: { flexGrow: 1, flexBasis: 115, minHeight: 48, paddingHorizontal: 8, paddingVertical: 5, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 11, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  listHeading: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 5, flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  roomSection: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 4, gap: 9 },
  sectionRule: { flex: 1, height: StyleSheet.hairlineWidth },
  roomRow: { flexDirection: 'row', alignItems: 'center', paddingEnd: 4 },
  roomMain: { flex: 1 },
  tabBar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 4 },
  tabButton: { minHeight: 55, flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: 2, paddingBottom: 4 },
  tabIcon: { minWidth: 48, minHeight: 26, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, paddingHorizontal: 6, borderRadius: 14 },
});
