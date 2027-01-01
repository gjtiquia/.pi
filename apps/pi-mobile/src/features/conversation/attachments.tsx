import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import * as Sharing from 'expo-sharing';
import { useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { FileInfo, Message } from '../../model';
import { useWorkspace } from '../../ui';
import { Action, IconButton, Sheet } from './controls';
import { fileSize } from './text';

export type Attachment = { name: string; mime: string; size?: number; fileId?: string; uri?: string };

export function messageAttachments(message: Message): Attachment[] {
  const files = message.metadata?.files ?? [];
  const ids = message.file_ids ?? [];
  const fromInfo = (file: FileInfo) => ({ name: file.name, mime: file.mime_type, size: file.size, fileId: file.id });
  const stored = [...files.map(fromInfo), ...ids.filter(id => !files.some(file => file.id === id)).map((id, index) => ({
    name: `Attachment ${files.length + index + 1}`, mime: 'application/octet-stream', fileId: id,
  }))];
  return message.delivery && message.uploads?.length ? message.uploads : stored;
}

export function AttachmentTile({ attachment, onOpen }: { attachment: Attachment; onOpen: () => void }) {
  const { colors } = useWorkspace();
  const size = fileSize(attachment.size);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Open attachment ${attachment.name}${size ? `, ${size}` : ''}`}
      onPress={onOpen} style={({ pressed }) => [styles.tile, {
        borderColor: colors.line, backgroundColor: pressed ? colors.tint : colors.surface,
      }]}>
      <Ionicons name={attachment.mime.startsWith('image/') ? 'image-outline' : 'document-outline'} size={21} color={colors.accent} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>{attachment.name}</Text>
        {size ? <Text style={{ color: colors.muted, fontSize: 11 }}>{size}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.muted} />
    </Pressable>
  );
}

export function AttachmentViewer({ file, onClose }: { file: Attachment; onClose: () => void }) {
  const { downloadAsync, colors, status } = useWorkspace();
  const uri = useRef(file.uri);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<string>();

  async function openAsync(action: 'download' | 'share' | 'preview') {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setNote('');
    try {
      if (!uri.current && file.fileId) uri.current = await downloadAsync(file.fileId, file.name);
      const localUri = uri.current;
      if (!localUri) throw new Error('No local file is available.');
      if (action === 'share') {
        if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is unavailable on this device.');
        await Sharing.shareAsync(localUri, { mimeType: file.mime, dialogTitle: file.name });
      } else if (action === 'preview') {
        setPreview(localUri);
      } else {
        setNote('Downloaded to private account storage. Use Share to export a copy.');
      }
    } catch {
      setNote(status === 'offline' ? 'This file may not be available offline. Reconnect and try again.'
        : `Could not ${action} this attachment. Try again.`);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (preview) return <ImagePreview uri={preview} name={file.name} onClose={() => setPreview(undefined)} />;

  return (
    <Sheet title={file.name} onClose={onClose}>
      {busy ? <ActivityIndicator style={styles.feedback} color={colors.accent} accessibilityLabel="Opening attachment" /> : <>
        {file.mime.startsWith('image/') && <Action icon="expand-outline" label="Preview image" onPress={() => void openAsync('preview')} />}
        {file.fileId && <Action icon="download-outline" label="Download" onPress={() => void openAsync('download')} />}
        <Action icon="share-social-outline" label="Share file" onPress={() => void openAsync('share')} />
      </>}
      {!!note && <Text accessibilityLiveRegion="polite" style={[styles.feedback, { color: colors.muted }]}>{note}</Text>}
    </Sheet>
  );
}

function ImagePreview({ uri, name, onClose }: { uri: string; name: string; onClose: () => void }) {
  const { colors } = useWorkspace();
  const [error, setError] = useState(false);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);

  const pinch = Gesture.Pinch()
    .onStart(() => { savedScale.value = scale.value; })
    .onUpdate(event => { scale.value = Math.min(5, Math.max(1, savedScale.value * event.scale)); })
    .onEnd(() => {
      const boundX = width.value * (scale.value - 1) / 2;
      const boundY = height.value * (scale.value - 1) / 2;
      x.value = Math.max(-boundX, Math.min(boundX, x.value));
      y.value = Math.max(-boundY, Math.min(boundY, y.value));
    });
  const pan = Gesture.Pan().onStart(() => { savedX.value = x.value; savedY.value = y.value; })
    .onUpdate(event => {
      const boundX = width.value * (scale.value - 1) / 2;
      const boundY = height.value * (scale.value - 1) / 2;
      x.value = Math.max(-boundX, Math.min(boundX, savedX.value + event.translationX));
      y.value = Math.max(-boundY, Math.min(boundY, savedY.value + event.translationY));
    });
  const transform = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));

  function zoom(change: number) {
    scale.value = Math.min(5, Math.max(1, scale.value + change));
    x.value = 0;
    y.value = 0;
  }

  return (
    <Modal animationType="fade" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
        <SafeAreaView style={{ flex: 1 }}>
          <View style={styles.previewBar}>
            <IconButton icon="arrow-back" label="Back to attachment actions" onPress={onClose} />
            <Text accessibilityRole="header" numberOfLines={1} style={{ color: colors.text, flex: 1, fontWeight: '700' }}>{name}</Text>
          </View>
          {error ? <Text accessibilityLiveRegion="polite" style={[styles.feedback, { color: colors.danger }]}>Could not preview this image.</Text> : <>
            <GestureDetector gesture={Gesture.Simultaneous(pinch, pan)}>
              <View style={{ flex: 1, overflow: 'hidden' }} collapsable={false} onLayout={event => {
                width.value = event.nativeEvent.layout.width;
                height.value = event.nativeEvent.layout.height;
              }}>
                <Animated.View style={[StyleSheet.absoluteFill, transform]}>
                  <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="contain" accessible accessibilityLabel={name}
                    onError={() => setError(true)} />
                </Animated.View>
              </View>
            </GestureDetector>
            <View style={[styles.previewBar, { justifyContent: 'center' }]}>
              <IconButton icon="remove-circle-outline" label="Zoom out" onPress={() => zoom(-1)} />
              <IconButton icon="add-circle-outline" label="Zoom in" onPress={() => zoom(1)} />
            </View>
          </>}
        </SafeAreaView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  tile: { flexDirection: 'row', alignItems: 'center', padding: 9, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, minHeight: 46, gap: 9 },
  feedback: { margin: 16, fontSize: 14 },
  previewBar: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
});
