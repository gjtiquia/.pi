import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { conversationKey, type Message, type Post } from '../../model';
import { useWorkspace, type Screen } from '../../ui';
import { MessageActions, PinnedPosts } from './actions';
import { AttachmentViewer, type Attachment } from './attachments';
import { Composer, type ComposerHandle } from './composer';
import { IconButton, type IconName } from './controls';
import type { MessageEvents } from './message';
import { Timeline, type TimelineHandle } from './timeline';

export function ConversationScreen(props: Screen<'Conversation'>) {
  const { account } = useWorkspace();
  return <Conversation key={`${account.id}:${conversationKey(props.route.params)}`} {...props} />;
}

function Conversation({ navigation, route }: Screen<'Conversation'>) {
  const workspace = useWorkspace();
  const { colors, status, rooms } = workspace;
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const { channelId, rootId, focusId } = route.params;
  const target = useMemo(() => ({ channelId, rootId, focusId }), [channelId, rootId, focusId]);
  const room = rooms.find(room => room.id === channelId);
  const title = room?.title || room?.display_name || 'Channel';
  const composer = useRef<ComposerHandle>(null);
  const timeline = useRef<TimelineHandle>(null);
  const [pins, setPins] = useState(false);
  const [action, setAction] = useState<{ message: Message; anchorY: number }>();
  const actionPost = action?.message;
  const [attachment, setAttachment] = useState<Attachment>();
  const [notice, setNotice] = useState('');

  useFocusEffect(useCallback(() => workspaceRef.current.watch(target), [target]));

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const openThread = useCallback((message: Message) => {
    Keyboard.dismiss();
    navigation.push('Conversation', { channelId, rootId: message.root_id || message.id, focusId: message.root_id ? message.id : undefined });
  }, [channelId, navigation]);

  const react = useCallback((message: Message, name: string) => {
    const active = workspaceRef.current;
    if (active.status !== 'online' && active.status !== 'demo') {
      setNotice('Reconnect to change reactions.');
      return;
    }
    void (async () => {
      try { await active.reactAsync(message, name); } catch { setNotice('Could not change the reaction. Try again.'); }
    })();
  }, []);

  const events = useMemo<MessageEvents>(() => ({
    actions(message, anchorY) { Keyboard.dismiss(); setAction({ message, anchorY }); },
    thread: openThread,
    reaction: react,
    attachment(file) { Keyboard.dismiss(); setAttachment(file); },
  }), [openThread, react]);

  function openPinned(post: Post) {
    const pinnedRoot = post.root_id || undefined;
    if (pinnedRoot === rootId && post.channel_id === channelId) {
      timeline.current?.focusPost(post.id);
      return;
    }
    navigation.push('Conversation', { channelId: post.channel_id, rootId: pinnedRoot, focusId: post.id });
  }

  const direct = room?.type === 'D' || room?.type === 'G';
  const icon: IconName = rootId ? 'chatbubbles-outline' : direct ? 'people-outline' : room?.type === 'P' ? 'lock-closed-outline' : 'pricetag-outline';
  const connectionNote = status === 'offline' ? 'Offline · messages will queue'
    : status === 'connecting' ? 'Connecting · showing cached messages'
    : status === 'expired' ? 'Session expired · sign in to send' : undefined;

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.bg }]}>
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        <View style={[styles.header, { borderBottomColor: colors.line }]}>
          <IconButton icon="arrow-back" label="Go back" onPress={() => {
            if (navigation.canGoBack()) navigation.goBack();
            else navigation.navigate('Home');
          }} />
          <View style={[styles.headerIcon, { backgroundColor: colors.tint }]}>
            <Ionicons name={icon} size={18} color={colors.accent} />
          </View>
          <View style={styles.heading}>
            <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: colors.text }]}>{rootId ? 'Thread' : title}</Text>
            <Text numberOfLines={1} style={[styles.subtitle, { color: colors.muted }]}>
              {rootId ? `${direct ? '' : '# '}${title}` : direct ? 'Direct messages' : room?.type === 'P' ? 'Private channel' : 'Channel'}
            </Text>
          </View>
          {!!rootId && <IconButton icon="open-outline" label="Open channel" onPress={() => {
            Keyboard.dismiss();
            navigation.push('Conversation', { channelId, focusId: rootId });
          }} />}
          <IconButton icon="pin-outline" label="Pinned messages" onPress={() => { Keyboard.dismiss(); setPins(true); }} />
        </View>
        {connectionNote && <View style={[styles.connection, { borderBottomColor: colors.line, backgroundColor: colors.surface }]}>
          <Ionicons name={status === 'connecting' ? 'sync-outline' : 'cloud-offline-outline'} size={15} color={colors.muted} />
          <Text accessibilityLiveRegion="polite" style={[styles.connectionLabel, { color: colors.muted }]}>{connectionNote}</Text>
          {status === 'expired' && <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Login')} hitSlop={4}>
            <Text style={{ color: colors.accent, fontWeight: '700' }}>Sign in</Text>
          </Pressable>}
        </View>}
        <Timeline ref={timeline} target={target} events={events} selectedId={actionPost?.id} onNotice={setNotice} />
        {!!notice && <View style={[styles.notice, { backgroundColor: colors.surface, borderColor: colors.line }]}>
          <Text accessibilityLiveRegion="polite" style={[styles.connectionLabel, { color: colors.text }]}>{notice}</Text>
          <IconButton icon="close" label="Dismiss notice" onPress={() => setNotice('')} />
        </View>}
        <Composer ref={composer} target={target} title={direct ? title : `#${title}`} onError={setNotice} onSend={() => timeline.current?.latest()} />
      </KeyboardAvoidingView>
      {pins && <PinnedPosts channelId={channelId} onClose={() => setPins(false)} onPost={openPinned} />}
      {attachment && <AttachmentViewer file={attachment} onClose={() => setAttachment(undefined)} />}
      {actionPost && <MessageActions message={actionPost} anchorY={action.anchorY} inThread={!!rootId} onClose={() => setAction(undefined)}
        onThread={() => openThread(actionPost)} onReaction={name => react(actionPost, name)} onNotice={setNotice}
        onEdit={() => composer.current?.edit(actionPost)} onQuote={() => composer.current?.quote(actionPost)} onUnread={() => {
          timeline.current?.markUnread(actionPost);
          setNotice('Marked unread.');
        }} />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 4, paddingHorizontal: 5, gap: 4, minHeight: 54 },
  headerIcon: { height: 34, width: 34, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  heading: { flex: 1, minWidth: 0, marginLeft: 5 },
  title: { fontSize: 17, fontWeight: '800' },
  subtitle: { fontSize: 11, fontWeight: '600' },
  connection: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 7,
    gap: 7, borderBottomWidth: StyleSheet.hairlineWidth },
  connectionLabel: { flex: 1, fontSize: 12 },
  notice: { marginHorizontal: 9, marginBottom: 6, paddingLeft: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row', alignItems: 'center', gap: 5 },
});
