import * as Sharing from 'expo-sharing';
import { useEffect, useState } from 'react';
import { Alert, AppState, FlatList, Modal, Pressable, Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useWorkspace } from '../../ui';
import { matchingRooms } from '../home/navigation';
import { Link } from '../settings/controls';

// Never resolve a shared URL or send a post automatically. Import only after choosing a destination.
export function IncomingShare({ open }: { open(channelId: string): void }) {
  const { account, colors, rooms, getDraft, setDraft, keepAsync } = useWorkspace();
  const [items, setItems] = useState(Sharing.getSharedPayloads);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') setItems(Sharing.getSharedPayloads());
    });
    return () => listener.remove();
  }, []);
  if (!items.length) return null;

  function clear() {
    Sharing.clearSharedPayloads();
    setItems([]);
    setQuery('');
  }

  async function importAsync(channelId: string) {
    if (busy) return;
    setBusy(true);
    try {
      const draft = getDraft({ channelId });
      for (const item of items) {
        if (item.shareType === 'text' || item.shareType === 'url') {
          draft.text = [draft.text, item.value].filter(Boolean).join('\n');
        } else {
          if (!item.value.startsWith('content://') || account.demo) throw new Error('Unsupported share.');
          const mime = item.mimeType ?? 'application/octet-stream';
          const ext = mime.split('/')[1]?.match(/^[a-zA-Z0-9]{1,8}$/)?.[0] ?? 'bin';
          draft.uploads.push(await keepAsync({ uri: item.value, mime, name: `Shared-${draft.uploads.length + 1}.${ext}` }));
        }
      }
      setDraft({ channelId }, draft);
      clear();
      open(channelId);
    } catch {
      Alert.alert('Could not import', 'Try attaching the file from the composer on a real account.');
    } finally { setBusy(false); }
  }

  return <Modal onRequestClose={clear}>
    <SafeAreaView style={{ flex: 1, padding: 20, backgroundColor: colors.bg, gap: 10 }}>
      <Link colors={colors} icon="close" title="Cancel" press={clear} />
      <Text style={{ fontSize: 24, fontWeight: '800', color: colors.text }}>Add to a draft</Text>
      <Text style={{ color: colors.muted }}>@{account.user.username} · {account.url} · Review before sending</Text>
      <TextInput value={query} onChangeText={setQuery} placeholder="Find a conversation" placeholderTextColor={colors.muted}
        style={{ padding: 14, borderRadius: 12, backgroundColor: colors.surface, color: colors.text }} />
      <FlatList data={matchingRooms(rooms, query)} keyExtractor={room => room.id} renderItem={({ item }) =>
        <Pressable disabled={busy} onPress={() => void importAsync(item.id)} style={{ paddingVertical: 15 }}>
          <Text style={{ fontWeight: '600', color: colors.text }}>{item.title}</Text>
        </Pressable>} />
    </SafeAreaView>
  </Modal>;
}
