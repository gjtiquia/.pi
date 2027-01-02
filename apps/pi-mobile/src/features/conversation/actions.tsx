import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { displayName, type Message, type Post } from '../../model';
import { useWorkspace } from '../../ui';
import { messageSummary } from '../markdown/parse';
import { Action, Sheet } from './controls';
import { emoji, emojiLabel, quickReactions } from './text';

export function MessageActions({ message, anchorY, inThread, onClose, onThread, onEdit, onQuote, onUnread, onReaction, onNotice }: {
  message: Message; anchorY: number; inThread: boolean; onClose: () => void; onThread: () => void; onEdit: () => void;
  onQuote: () => void; onUnread: () => void; onReaction: (name: string) => void; onNotice: (note: string) => void;
}) {
  const workspace = useWorkspace();
  const { account, colors, status } = workspace;
  const [moreReactions, setMoreReactions] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const canChange = status === 'online' || status === 'demo';
  const delivery = message.delivery;

  function mutate(label: string, operation: () => Promise<void>) {
    onClose();
    if (!canChange) {
      onNotice(`Reconnect to ${label}.`);
      return;
    }
    void (async () => {
      try { await operation(); } catch { onNotice(`Could not ${label}. Try again.`); }
    })();
  }

  // The row owns the hold gesture. Use one native selectable text view here so selection
  // can span Markdown blocks and include the hidden part of a collapsed message.
  if (selecting) {
    return <Sheet title="Select text" onClose={onClose}>
      <Text style={[styles.feedback, { color: colors.muted }]}>Touch and hold a word, then drag the handles.</Text>
      <Text selectable style={[styles.source, { color: colors.text, fontSize: workspace.prefs.fontSize }]}>{message.message}</Text>
    </Sheet>;
  }
  const textActions = !!message.message && <>
    <Action icon="copy-outline" label="Copy message text" onPress={() => {
      onClose();
      void copyAsync(message.message, 'Text copied.', onNotice);
    }} />
    <Action icon="text-outline" label="Select text" onPress={() => setSelecting(true)} />
  </>;

  if (delivery) {
    function retry() {
      onClose();
      if (status === 'expired') {
        onNotice('Sign in again to retry delivery.');
        return;
      }
      if (delivery === 'uncertain') {
        Alert.alert('Retry this message?', 'It may already have reached the server. Retrying might send a duplicate.', [
          { text: 'Keep as is', style: 'cancel' }, { text: 'Retry anyway', onPress: () => workspace.retry(message.id) },
        ]);
      } else {
        workspace.retry(message.id);
      }
    }

    return <Sheet title="Message delivery" anchorY={anchorY} onClose={onClose}>
      {!!message.message && (delivery === 'failed' || delivery === 'queued') && <Action icon="create-outline" label="Edit pending message"
        onPress={() => { onClose(); onEdit(); }} />}
      {(delivery === 'failed' || delivery === 'uncertain') && <Action icon="refresh" label="Retry sending" onPress={retry} />}
      {delivery === 'sending' ?
        <Text style={[styles.feedback, { color: colors.muted }]}>This message is being sent.</Text> :
        <Action icon="trash-outline" label="Remove from outbox" danger onPress={() => {
          onClose();
          Alert.alert('Remove from outbox?', 'This removes the local copy, not any message already sent to the server.', [
            { text: 'Keep', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => workspace.cancel(message.id) },
          ]);
        }} />}
      {textActions}
    </Sheet>;
  }

  const isSaved = workspace.saved.has(message.id);
  return (
    <Sheet title="Message actions" anchorY={anchorY} onClose={onClose}>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.emojiTray}>
        {(moreReactions ? [...new Set([...quickReactions, ...Object.keys(emoji)])] : quickReactions).map(name => (
          <Pressable key={name} accessibilityRole="button" accessibilityLabel={`Toggle ${name} reaction`}
            accessibilityState={{ selected: message.metadata?.reactions?.some(reaction =>
              reaction.emoji_name === name && reaction.user_id === account.user.id) ?? false }}
            style={({ pressed }) => [styles.emojiButton, { backgroundColor: pressed ? colors.tint : colors.surface }]}
            onPress={() => { onClose(); onReaction(name); }}>
            <Text style={{ fontSize: 20 }}>{emojiLabel(name)}</Text>
          </Pressable>
        ))}
        {!moreReactions && <Pressable accessibilityRole="button" accessibilityLabel="More reactions" onPress={() => setMoreReactions(true)}
          style={[styles.emojiButton, { backgroundColor: colors.surface }]}><Text style={{ color: colors.accent, fontSize: 21 }}>+</Text></Pressable>}
      </ScrollView>
      {!inThread && <Action icon="chatbubble-ellipses-outline" label="Reply in thread" onPress={() => { onClose(); onThread(); }} />}
      {textActions}
      <Action icon="arrow-undo-outline" label="Quote in composer" onPress={() => { onClose(); onQuote(); }} />
      <Action icon={isSaved ? 'bookmark' : 'bookmark-outline'} label={isSaved ? 'Remove from saved' : 'Save message'}
        onPress={() => mutate(isSaved ? 'remove the saved message' : 'save the message', () => workspace.toggleSaveAsync(message))} />
      <Action icon={message.is_pinned ? 'pin' : 'pin-outline'} label={message.is_pinned ? 'Unpin message' : 'Pin to channel'}
        onPress={() => mutate(message.is_pinned ? 'unpin the message' : 'pin the message', () => workspace.togglePinAsync(message))} />
      <Action icon="mail-unread-outline" label="Mark unread" onPress={() => { onClose(); onUnread(); }} />
      <Action icon="link-outline" label="Copy message link" onPress={() => {
        onClose();
        void copyAsync(workspace.permalink(message), 'Link copied.', onNotice);
      }} />
      {message.user_id === account.user.id && <>
        {!!message.message && <Action icon="create-outline" label="Edit message" onPress={() => {
          onClose();
          if (canChange) onEdit();
          else onNotice('Reconnect to edit this message.');
        }} />}
        <Action icon="trash-outline" label="Delete message" danger onPress={() => {
          onClose();
          if (!canChange) { onNotice('Reconnect to delete this message.'); return; }
          Alert.alert('Delete this message?', 'This removes the message for everyone.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => mutate('delete the message', () => workspace.deleteAsync(message)) },
          ]);
        }} />
      </>}
    </Sheet>
  );
}

export function PinnedPosts({ channelId, onClose, onPost }: { channelId: string; onClose: () => void; onPost: (post: Post) => void }) {
  const workspace = useWorkspace();
  const { colors, users, status } = workspace;
  const current = useRef(workspace);
  current.current = workspace;
  const [posts, setPosts] = useState<Post[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const result = await current.current.pinsAsync(channelId);
        if (active) setPosts(result);
      } catch {
        if (active) setFailed(true);
      }
    })();
    return () => { active = false; };
  }, [channelId, attempt]);

  const available = failed ? workspace.messages({ channelId }, 200).filter(post => post.is_pinned).reverse() : posts;
  return <Sheet title="Pinned messages" onClose={onClose}>
    {failed && <>
      <Text style={[styles.feedback, { color: colors.muted }]}>{available?.length
        ? 'Showing recent pins cached on this device.'
        : status === 'offline' ? 'No recent pins cached on this device.' : 'Could not load pinned messages.'}</Text>
      <Action icon="refresh" label="Try again" onPress={() => { setFailed(false); setAttempt(n => n + 1); }} />
    </>}
    {!available ? <ActivityIndicator style={styles.feedback} color={colors.accent} accessibilityLabel="Loading pinned messages" />
      : available.map(post => <Pressable accessibilityRole="button" key={post.id} onPress={() => { onClose(); onPost(post); }}
        style={({ pressed }) => [styles.pin, { borderBottomColor: colors.line, backgroundColor: pressed ? colors.surface : colors.raised }]}>
        <Text style={{ color: colors.text, fontWeight: '700' }}>{displayName(users[post.user_id])}</Text>
        <Text style={{ color: colors.muted }} numberOfLines={3}>{messageSummary(post.message) || 'Attachment'}</Text>
      </Pressable>)}
    {!failed && available?.length === 0 && <Text style={[styles.feedback, { color: colors.muted }]}>No pinned messages yet.</Text>}
  </Sheet>;
}

async function copyAsync(text: string, success: string, onNotice: (note: string) => void) {
  try {
    await Clipboard.setStringAsync(text);
    onNotice(success);
  } catch {
    onNotice('Could not copy to the clipboard.');
  }
}

const styles = StyleSheet.create({
  emojiTray: { gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  emojiButton: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 14 },
  source: { paddingHorizontal: 17, paddingBottom: 20 },
  feedback: { paddingHorizontal: 17, paddingVertical: 14 },
  pin: { borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 17, paddingVertical: 12, gap: 4 },
});
