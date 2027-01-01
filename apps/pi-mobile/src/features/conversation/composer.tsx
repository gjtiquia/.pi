import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { displayName, type Draft, type Message, type Target, type Upload, type User } from '../../model';
import { useWorkspace } from '../../ui';
import { Action, IconButton, Sheet } from './controls';
import { completionAt, emoji, quoteText } from './text';

export type ComposerHandle = { quote(message: Message): void; edit(message: Message): void };
type Selection = { start: number; end: number };

export function Composer({ ref, target, title, onSend, onError }: {
  ref: Ref<ComposerHandle>; target: Target; title: string; onSend: () => void; onError: (message: string) => void;
}) {
  const workspace = useWorkspace();
  const { colors, status } = workspace;
  const input = useRef<TextInput>(null);
  const [draft, setDraft] = useState(() => workspace.getDraft(target));
  const draftRef = useRef(draft);
  const [editing, setEditing] = useState<Message>();
  const canEdit = !!editing?.delivery || status === 'online' || status === 'demo';
  const [editText, setEditText] = useState('');
  const [selection, setSelection] = useState<Selection>();
  const [focused, setFocused] = useState(false);
  const [attach, setAttach] = useState(false);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const text = editing ? editText : draft.text;
  const cursor = selection?.end ?? text.length;
  const completion = focused && (!selection || selection.start === cursor) ? completionAt(text, cursor) : undefined;
  const mentionQuery = completion?.kind === 'mention' ? completion.query : undefined;
  const remoteUsers = useRemoteMentions(mentionQuery);
  const mentions = mentionQuery == null ? [] : mentionSuggestions(workspace.users, remoteUsers, mentionQuery);
  const emojis = completion?.kind === 'emoji'
    ? Object.entries(emoji).filter(([name]) => name.startsWith(completion.query)).slice(0, 6)
    : [];

  function persist(next: Draft) {
    workspace.setDraft(target, next);
    draftRef.current = next;
    setDraft(next);
  }

  function updateText(next: string) {
    if (editing) setEditText(next);
    else persist({ ...draftRef.current, text: next });
  }

  function replace(from: number, to: number, value: string) {
    updateText(text.slice(0, from) + value + text.slice(to));
    const caret = from + value.length;
    setSelection({ start: caret, end: caret });
    requestAnimationFrame(() => input.current?.setSelection(caret, caret));
  }

  useImperativeHandle(ref, () => ({
    quote(message) {
      const current = draftRef.current;
      const prefix = current.text ? `${current.text}\n\n` : '';
      const material = message.message || message.metadata?.files?.map(file => file.name).join(', ') || 'Attachment';
      persist({ ...current, text: `${prefix}${quoteText(material)}\n\n` });
      setEditing(undefined);
      setSelection(undefined);
      requestAnimationFrame(() => input.current?.focus());
    },
    edit(message) {
      setEditing(message);
      setEditText(message.message);
      setSelection(undefined);
      requestAnimationFrame(() => input.current?.focus());
    },
  }));

  async function runAsync(label: string, operation: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      await operation();
    } catch {
      if (mounted.current) onError(label);
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function keepUploadsAsync(files: Upload[]) {
    for (const file of files) {
      const kept = await workspace.keepAsync(file);
      if (!mounted.current) return;
      const current = draftRef.current;
      persist({ ...current, uploads: [...current.uploads, kept] });
    }
  }

  async function pickAsync(kind: 'file' | 'image') {
    await runAsync('Could not attach all selected files. Try again.', async () => {
      if (kind === 'file') {
        const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
        if (!result.canceled) await keepUploadsAsync(result.assets.map(asset => ({
          uri: asset.uri, name: asset.name, mime: asset.mimeType ?? 'application/octet-stream', size: asset.size,
        })));
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true });
      if (!result.canceled) await keepUploadsAsync(result.assets.map(asset => ({
        uri: asset.uri, name: asset.fileName ?? `photo.${asset.uri.split('.').at(-1)?.match(/^\w{1,5}$/)?.[0] ?? 'jpg'}`,
        mime: asset.mimeType ?? 'image/jpeg', size: asset.fileSize,
      })));
    });
  }

  async function pasteAsync() {
    await runAsync('Could not paste from the clipboard.', async () => {
      const pasted = await Clipboard.getStringAsync();
      if (!mounted.current) return;
      if (pasted) {
        replace(selection?.start ?? text.length, selection?.end ?? text.length, pasted);
        input.current?.focus();
        return;
      }
      const image = !editing && await Clipboard.getImageAsync({ format: 'png' });
      if (!mounted.current) return;
      if (!image) {
        onError('The clipboard has no supported text or image.');
        return;
      }
      const file = new File(Paths.cache, `clipboard-${Date.now()}.png`);
      file.create();
      try {
        file.write(image.data.split(',')[1] ?? '', { encoding: 'base64' });
        await keepUploadsAsync([{ uri: file.uri, name: 'Clipboard.png', mime: 'image/png', size: file.size }]);
      } finally {
        file.delete();
      }
    });
  }

  async function submitAsync() {
    if (working.current || (status === 'expired' && !editing?.delivery)) return;
    if (editing) {
      if (!canEdit || !editText.trim() || editText === editing.message) return;
      await runAsync('Could not save the edit. Your changes are still here.', async () => {
        await workspace.editAsync(editing, editText);
        if (mounted.current) setEditing(undefined);
      });
      return;
    }
    const current = draftRef.current;
    if (!current.text.trim() && !current.uploads.length) return;
    try {
      workspace.send(target, current);
      persist({ text: '', uploads: [] });
      setSelection(undefined);
      onSend();
    } catch {
      onError('Could not queue this message. Your draft is still here.');
    }
  }

  const disabled = busy || (status === 'expired' && !editing?.delivery) || (editing
    ? !canEdit || !editText.trim() || editText === editing.message
    : !text.trim() && !draft.uploads.length);

  return (
    <View style={[styles.composer, { backgroundColor: colors.bg, borderTopColor: colors.line }]}>
      {editing && <View style={[styles.editing, { backgroundColor: colors.tint }]}>
        <Text style={{ color: colors.accent, flex: 1, fontWeight: '600' }}>{canEdit ? 'Editing message' : 'Reconnect to save your edit'}</Text>
        <IconButton icon="close" label="Cancel editing" onPress={() => { setEditing(undefined); setSelection(undefined); }} disabled={busy} />
      </View>}
      {completion && !!(mentions.length || emojis.length) && (
        <ScrollView style={{ maxHeight: 154 }} keyboardShouldPersistTaps="always" nestedScrollEnabled>
          {mentions.map(user => <Pressable accessibilityRole="button" key={user.id} style={styles.suggestion}
            onPress={() => replace(completion.start, completion.end, `@${user.username} `)}>
            <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '600' }}>{displayName(user)}</Text>
            <Text numberOfLines={1} style={{ color: colors.muted }}>@{user.username}</Text>
          </Pressable>)}
          {emojis.map(([name, glyph]) => <Pressable accessibilityRole="button" accessibilityLabel={`Insert ${name} emoji`}
            key={name} style={styles.suggestion} onPress={() => replace(completion.start, completion.end, `${glyph} `)}>
            <Text style={{ fontSize: 18 }}>{glyph}</Text>
            <Text style={{ color: colors.muted }}>:{name}:</Text>
          </Pressable>)}
        </ScrollView>
      )}
      {!editing && draft.uploads.length > 0 && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.uploads}>
          {draft.uploads.map((file, index) => (
            <View key={`${file.uri}:${index}`} style={[styles.upload, { backgroundColor: colors.surface }]}>
              <Ionicons name="attach" size={17} color={colors.accent} />
              <Text numberOfLines={1} style={{ color: colors.text, maxWidth: 145 }}>{file.name}</Text>
              <IconButton icon="close" label={`Remove ${file.name}`} disabled={busy} onPress={() => {
                const current = draftRef.current;
                persist({ ...current, uploads: current.uploads.filter((_, i) => i !== index) });
              }} />
            </View>
          ))}
        </ScrollView>
      )}
      <View style={[styles.inputRow, { backgroundColor: colors.surface, borderColor: focused ? colors.accent : colors.line }]}>
        {!editing && <IconButton icon="add-circle-outline" label="Attach files or paste" disabled={busy} onPress={() => setAttach(true)} />}
        <TextInput
          ref={input} multiline editable={!busy} value={text} onChangeText={updateText}
          accessibilityLabel={editing ? 'Edit message' : target.rootId ? 'Thread reply' : `Message ${title}`}
          placeholder={editing ? 'Update message' : target.rootId ? 'Reply in thread…' : `Message ${title}…`}
          placeholderTextColor={colors.muted} selectionColor={colors.accent} submitBehavior="newline"
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onSelectionChange={event => setSelection(event.nativeEvent.selection)}
          style={[styles.input, { color: colors.text, fontSize: workspace.prefs.fontSize }]}
        />
        {busy ? <ActivityIndicator style={{ width: 44, height: 44 }} color={colors.accent} accessibilityLabel="Working on message" /> :
          <IconButton icon={editing ? 'checkmark' : 'send'} label={editing ? 'Save edit' : 'Send message'} filled
            disabled={disabled} onPress={() => void submitAsync()} />}
      </View>
      {attach && <Sheet title="Add to message" onClose={() => setAttach(false)}>
        <Action icon="image-outline" label="Photo library" onPress={() => { setAttach(false); void pickAsync('image'); }} />
        <Action icon="document-attach-outline" label="Choose files" onPress={() => { setAttach(false); void pickAsync('file'); }} />
        <Action icon="clipboard-outline" label="Paste from clipboard" onPress={() => { setAttach(false); void pasteAsync(); }} />
      </Sheet>}
    </View>
  );
}

function useRemoteMentions(query?: string) {
  const { status, findUsersAsync } = useWorkspace();
  const findUsers = useRef(findUsersAsync);
  findUsers.current = findUsersAsync;
  const [remote, setRemote] = useState<{ query: string; users: User[] }>();
  useEffect(() => {
    if (!query || query.length < 2 || status !== 'online') return;
    let active = true;
    const timer = setTimeout(() => {
      void findUsers.current(query).then(users => {
        if (active) setRemote({ query, users });
      }).catch(() => { /* Cached users remain available on search failure. */ });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [query, status]);
  return remote && remote.query === query ? remote.users : [];
}

function mentionSuggestions(local: Record<string, User>, remote: User[], query: string) {
  const result = new Map<string, User>();
  for (const user of remote) {
    if (user.username) result.set(user.id, user);
    if (result.size === 5) return [...result.values()];
  }
  for (const user of Object.values(local)) {
    if (!result.has(user.id) && user.username && (user.username.toLowerCase().includes(query)
        || displayName(user).toLowerCase().includes(query))) result.set(user.id, user);
    if (result.size === 5) break;
  }
  return [...result.values()];
}

const styles = StyleSheet.create({
  composer: { paddingHorizontal: 10, paddingTop: 6, paddingBottom: 8, borderTopWidth: StyleSheet.hairlineWidth, gap: 5 },
  inputRow: { borderWidth: 1, borderRadius: 16, padding: 3, flexDirection: 'row', alignItems: 'flex-end' },
  input: { flex: 1, minHeight: 44, maxHeight: 120, paddingHorizontal: 7, paddingVertical: 10, textAlignVertical: 'top' },
  editing: { flexDirection: 'row', alignItems: 'center', paddingLeft: 10, borderRadius: 8 },
  suggestion: { minHeight: 44, paddingHorizontal: 10, paddingVertical: 5, flexDirection: 'row', alignItems: 'center', gap: 8 },
  uploads: { gap: 6, alignItems: 'center' },
  upload: { paddingLeft: 8, borderRadius: 12, alignItems: 'center', flexDirection: 'row', gap: 3 },
});
