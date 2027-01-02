import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWorkspace } from '../../ui';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function IconButton({ icon, label, onPress, disabled, filled }: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  filled?: boolean;
}) {
  const { colors } = useWorkspace();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress} hitSlop={3}
      style={({ pressed }) => [styles.iconButton, {
        opacity: disabled ? 0.45 : 1,
        backgroundColor: filled ? colors.accent : pressed ? colors.tint : 'transparent',
      }]}
    >
      <Ionicons name={icon} size={21} color={filled ? colors.onAccent : colors.muted} />
    </Pressable>
  );
}

export function Sheet({ title, onClose, children, anchorY }: {
  title: string; onClose: () => void; children: ReactNode; anchorY?: number;
}) {
  const { colors } = useWorkspace();
  const { top, bottom, left, right } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // Place message actions on the side with more space. Moving the list would lose the reading position.
  const above = anchorY !== undefined && anchorY > height / 2;
  const maxHeight = anchorY === undefined ? height * 0.8
    : Math.min(height * 0.8, (above ? anchorY : height - anchorY) - 40);
  return (
    <Modal transparent animationType={anchorY === undefined ? 'slide' : 'fade'} statusBarTranslucent onRequestClose={onClose}>
      <View style={[styles.overlay, { paddingLeft: left, paddingRight: right },
        anchorY !== undefined && { backgroundColor: '#0005' }, above && { justifyContent: 'flex-start' }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} />
        <View accessibilityViewIsModal style={[styles.sheet, {
          maxHeight,
          paddingTop: above ? top : 0, paddingBottom: above ? 8 : bottom + 8, backgroundColor: colors.raised,
        }, above && styles.topSheet]}>
          <View style={[styles.sheetHeading, { borderBottomColor: colors.line }]}>
            <Text accessibilityRole="header" style={[styles.sheetTitle, { color: colors.text }]} numberOfLines={1}>{title}</Text>
            <IconButton icon="close" label={`Close ${title.toLowerCase()}`} onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function Action({ icon, label, onPress, danger }: {
  icon: IconName; label: string; onPress: () => void; danger?: boolean;
}) {
  const { colors } = useWorkspace();
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.surface }]}>
      <Ionicons name={icon} size={20} color={danger ? colors.danger : colors.muted} />
      <Text style={{ color: danger ? colors.danger : colors.text, fontSize: 15, flex: 1 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  iconButton: { width: 44, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  overlay: { flex: 1, backgroundColor: '#0008', justifyContent: 'flex-end' },
  sheet: { width: '100%', maxWidth: 640, alignSelf: 'center', borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  topSheet: { borderTopLeftRadius: 0, borderTopRightRadius: 0, borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  sheetHeading: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth },
  sheetTitle: { flex: 1, fontSize: 17, fontWeight: '700' },
  action: { minHeight: 47, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 6, gap: 14 },
});
