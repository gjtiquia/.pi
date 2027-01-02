import Ionicons from '@expo/vector-icons/Ionicons';
import { AndroidHaptics, performAndroidHapticsAsync } from 'expo-haptics';
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { displayName, type Delivery, type Message, type User } from '../../model';
import type { Workspace } from '../../ui';
import { MarkdownBody, type ToggleMessage } from '../markdown';
import { AttachmentTile, messageAttachments, type Attachment } from './attachments';
import { dayLabel, emojiLabel, timeLabel } from './text';

const deliveryLabel: Record<Delivery, string> = {
  queued: 'Queued', sending: 'Sending', failed: 'Not sent', uncertain: 'Delivery not confirmed',
};

export type MessageEvents = {
  actions(message: Message, anchorY: number): void;
  thread(message: Message): void;
  reaction(message: Message, name: string): void;
  attachment(attachment: Attachment): void;
};

export const MessageRow = memo(function MessageRow({ message, author, ownId, colors, grouped, day, unread,
  compact, focused, selected, saved, inThread, events, expanded, toggle }: {
  message: Message; author?: User; ownId: string; colors: Workspace['colors']; grouped: boolean;
  day: boolean; unread: boolean; compact: boolean; focused: boolean; selected: boolean; saved: boolean; inThread: boolean;
  events: MessageEvents; expanded: boolean; toggle: ToggleMessage;
}) {
  const [pressed, setPressed] = useState(false);
  const padding = grouped ? (compact ? 4 : 7) : (compact ? 6 : 10);
  const name = displayName(author);
  const time = timeLabel(message.create_at);
  const files = messageAttachments(message);
  const reactions = new Map<string, { count: number; selected: boolean }>();
  for (const reaction of message.metadata?.reactions ?? []) {
    const entry = reactions.get(reaction.emoji_name) ?? { count: 0, selected: false };
    entry.count++;
    entry.selected ||= reaction.user_id === ownId;
    reactions.set(reaction.emoji_name, entry);
  }
  const delivery = message.delivery;
  const sendFailed = delivery === 'failed' || delivery === 'uncertain';
  const progress = delivery === 'sending' && message.progress != null
    ? ` · ${Math.round(Math.max(0, Math.min(message.progress, 1)) * 100)}%` : '';
  const replyCount = message.reply_count ?? 0;
  const replyLabel = replyCount === 1 ? '1 reply' : `${replyCount} replies`;
  const initials = name.split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();

  return (
    <View>
      {day && <View style={styles.divider}>
        <View style={[styles.rule, { backgroundColor: colors.line }]} />
        <Text accessibilityRole="header" style={[styles.date, { color: colors.muted }]}>{dayLabel(message.create_at)}</Text>
        <View style={[styles.rule, { backgroundColor: colors.line }]} />
      </View>}
      {unread && <View style={styles.divider}>
        <View style={[styles.unreadRule, { backgroundColor: colors.accent }]} />
        <Text accessibilityRole="header" style={[styles.unreadLabel, { backgroundColor: colors.accent, color: colors.onAccent }]}>New messages</Text>
        <View style={[styles.unreadRule, { backgroundColor: colors.accent }]} />
      </View>}
      <Pressable accessible={false} focusable={false} importantForAccessibility="no" android_disableSound delayLongPress={350}
        onPressIn={() => setPressed(true)} onPressOut={() => setPressed(false)}
        onLongPress={event => {
          void performAndroidHapticsAsync(AndroidHaptics.Long_Press).catch(() => { /* Haptics are optional. */ });
          events.actions(message, event.nativeEvent.pageY);
        }}
        style={[styles.row, { paddingVertical: padding }, focused && { backgroundColor: colors.tint }]}>
        <View style={styles.gutter}>
          {!grouped && <View importantForAccessibility="no" style={[styles.avatar, { backgroundColor: colors.tint }]}>
            <Text accessible={false} allowFontScaling={false} style={{ color: colors.accent, fontSize: 11, fontWeight: '800' }}>{initials}</Text>
          </View>}
        </View>
        <View style={styles.content}>
          {!grouped && <View style={styles.byline}>
            <Text style={[styles.author, { color: colors.text }]} numberOfLines={1}>{name}</Text>
            <Text style={[styles.detail, { color: colors.muted }]}>{time}</Text>
          </View>}
          {(message.is_pinned || saved) && <View style={styles.byline}>
            {message.is_pinned && <Text style={[styles.detail, { color: colors.accent }]}><Ionicons name="pin" size={11} /> Pinned</Text>}
            {saved && <Text style={[styles.detail, { color: colors.accent }]}><Ionicons name="bookmark" size={11} /> Saved</Text>}
          </View>}
          {!!message.message && <MarkdownBody id={message.id} text={message.message} expanded={expanded} toggle={toggle} />}
          {!!message.edit_at && <Text style={[styles.detail, { color: colors.muted }]}>Edited</Text>}
          {files.map(file => <AttachmentTile key={file.fileId ?? file.uri ?? file.name}
            attachment={file} onOpen={() => events.attachment(file)} />)}
          {delivery && <View>
            <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: sendFailed ? colors.danger : colors.muted }]}>
              {deliveryLabel[delivery]}{progress}
            </Text>
            {sendFailed && !!message.error && <Text numberOfLines={2} style={[styles.detail, { color: colors.muted }]}>{message.error}</Text>}
          </View>}
          {!!reactions.size && <View style={styles.reactions}>
            {[...reactions].map(([emoji, { count, selected }]) => <Pressable
              key={emoji} accessibilityRole="button" accessibilityState={{ selected }}
              accessibilityLabel={`${emoji}, ${count} ${count === 1 ? 'reaction' : 'reactions'}`}
              onPress={() => events.reaction(message, emoji)} style={({ pressed }) => [styles.pill, {
                borderColor: selected ? colors.accent : colors.line, backgroundColor: selected || pressed ? colors.tint : colors.surface,
              }]}>
              <Text style={{ color: colors.text, fontSize: 13 }}>{emojiLabel(emoji)}</Text>
              <Text style={{ color: selected ? colors.accent : colors.muted, fontSize: 12 }}>{count}</Text>
            </Pressable>)}
          </View>}
          {!inThread && !delivery && replyCount > 0 && <Pressable
            accessibilityRole="button" accessibilityLabel={`Open thread, ${replyLabel}`} onPress={() => events.thread(message)}
            style={({ pressed }) => [styles.thread, { backgroundColor: pressed ? colors.tint : colors.surface }]}>
            <Ionicons name="chatbubbles-outline" size={15} color={colors.accent} />
            <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>{replyLabel}</Text>
            <Ionicons name="chevron-forward" size={13} color={colors.accent} />
          </Pressable>}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${name}'s message at ${time}`}
          onPress={event => events.actions(message, event.nativeEvent.pageY)} hitSlop={{ top: 6, bottom: 7, left: 4, right: 4 }}
          style={({ pressed }) => [styles.more, pressed && { backgroundColor: colors.surface }]}>
          <Ionicons name="ellipsis-horizontal" size={17} color={colors.muted} />
        </Pressable>
        {(pressed || selected) && <View pointerEvents="none" style={[StyleSheet.absoluteFill,
          { backgroundColor: colors.text + (selected ? '28' : '1A') }]} />}
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  divider: { flexDirection: 'row', alignItems: 'center', gap: 9, marginHorizontal: 12, marginVertical: 8 },
  date: { fontSize: 11, fontWeight: '700' },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  unreadRule: { flex: 1, height: 1.5 },
  unreadLabel: { fontSize: 12, fontWeight: '700', paddingVertical: 3, paddingHorizontal: 10, borderRadius: 12 },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: 12, paddingRight: 6, gap: 8 },
  gutter: { width: 30, paddingTop: 2 },
  avatar: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  content: { flex: 1, minWidth: 0, gap: 3 },
  byline: { minHeight: 18, flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 6 },
  author: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  detail: { fontSize: 11 },
  more: { minHeight: 30, width: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  pill: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingHorizontal: 8, minHeight: 30,
    flexDirection: 'row', alignItems: 'center', gap: 5 },
  thread: { flexDirection: 'row', gap: 6, alignItems: 'center', alignSelf: 'flex-start', minHeight: 34,
    paddingHorizontal: 8, borderRadius: 8, marginTop: 2 },
});
