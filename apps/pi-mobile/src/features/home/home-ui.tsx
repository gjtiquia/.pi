import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps, ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Workspace } from '../../ui';

export type Appearance = Pick<Workspace, 'colors' | 'prefs'>;
export type IconName = ComponentProps<typeof Ionicons>['name'];

export function textSize({ prefs }: Appearance, base: number) {
  return base + prefs.fontSize - 16;
}

export function IconButton({ appearance, icon, label, onPress }: {
  appearance: Appearance; icon: IconName; label: string; onPress: () => void;
}) {
  const { colors } = appearance;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      android_ripple={{ color: colors.tint, borderless: true }} style={styles.iconButton}>
      <Ionicons name={icon} size={21} color={colors.text} accessible={false} />
    </Pressable>
  );
}

export function SectionTitle({ appearance, title, detail }: {
  appearance: Appearance; title: string; detail?: string;
}) {
  const { colors } = appearance;
  return (
    <View style={styles.sectionHeader}>
      <Text accessibilityRole="header" style={{ color: colors.text, fontSize: textSize(appearance, 15), fontWeight: '700', flexShrink: 1 }}>
        {title}
      </Text>
      {!!detail && <Text style={{ color: colors.muted, fontSize: textSize(appearance, 12) }}>{detail}</Text>}
    </View>
  );
}

export function Note({ appearance, children, error = false }: {
  appearance: Appearance; children: ReactNode; error?: boolean;
}) {
  const { colors } = appearance;
  return (
    <Text accessibilityLiveRegion={error ? 'polite' : 'none'} accessibilityRole={error ? 'alert' : undefined}
      style={[styles.note, { color: error ? colors.danger : colors.muted, fontSize: textSize(appearance, 14) }]}>
      {children}
    </Text>
  );
}

export function ListRow({ appearance, title, subtitle, icon, trailing, selected, unread, label, onPress, disabled }: {
  appearance: Appearance; title: string; subtitle?: string; icon?: IconName; trailing?: ReactNode;
  selected?: boolean; unread?: boolean; label?: string; onPress: () => void; disabled?: boolean;
}) {
  const { colors, prefs } = appearance;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, disabled }}
      disabled={disabled} onPress={onPress} android_ripple={{ foreground: true, color: colors.accent + '25' }}
      style={[styles.row, {
        backgroundColor: selected || unread ? colors.tint : undefined,
        marginVertical: unread !== undefined ? 2 : 0,
        minHeight: prefs.compact ? 48 : 54,
        paddingVertical: prefs.compact ? 5 : 9,
      }]}>
      {icon && <View style={[styles.rowIcon, { backgroundColor: unread ? colors.accent : selected ? colors.bg : colors.surface }]}>
        <Ionicons name={icon} size={17} color={unread ? colors.onAccent : selected ? colors.accent : colors.muted} accessible={false} />
      </View>}
      <View style={styles.rowText}>
        <Text numberOfLines={2} style={{ color: unread === false || disabled ? colors.muted : colors.text,
          fontSize: textSize(appearance, 15), fontWeight: unread ? '800' : selected ? '700' : '500' }}>
          {title}
        </Text>
        {!!subtitle && <Text numberOfLines={3} style={{ color: colors.muted, fontSize: textSize(appearance, 13) }}>{subtitle}</Text>}
      </View>
      {trailing}
    </Pressable>
  );
}

export function CountBadge({ appearance, count, mention = false }: {
  appearance: Appearance; count: number; mention?: boolean;
}) {
  const { colors } = appearance;
  if (count <= 0) return null;
  return (
    <View accessible={false} style={[styles.count, { backgroundColor: mention ? colors.badge : colors.accent }]}>
      <Text style={{ color: mention ? '#FFFFFF' : colors.onAccent, fontSize: textSize(appearance, 11), fontWeight: '800' }}>
        {mention ? '@' : ''}{count > 99 ? '99+' : count}
      </Text>
    </View>
  );
}

export function Panel({ appearance, title, close, children }: {
  appearance: Appearance; title: string; close: () => void; children: ReactNode;
}) {
  const { colors } = appearance;
  return (
    <Modal animationType="slide" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView style={[styles.panel, { backgroundColor: colors.bg }]}>
        <View style={[styles.panelHeader, { borderBottomColor: colors.line }]}>
          <IconButton appearance={appearance} icon="arrow-back" label="Close" onPress={close} />
          <Text accessibilityRole="header" style={{ flex: 1, color: colors.text, fontSize: textSize(appearance, 21), fontWeight: '800' }}>
            {title}
          </Text>
        </View>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">{children}</KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

export function SearchField({ appearance, query, setQuery, placeholder, onSubmit }: {
  appearance: Appearance; query: string; setQuery: (value: string) => void; placeholder: string; onSubmit?: () => void;
}) {
  const { colors } = appearance;
  return (
    <View style={[styles.searchField, { backgroundColor: colors.surface, borderColor: colors.line }]}>
      <Ionicons name="search-outline" size={19} color={colors.muted} accessible={false} />
      <TextInput accessibilityLabel={placeholder} autoFocus autoCorrect={false} autoCapitalize="none"
        value={query} onChangeText={setQuery} placeholder={placeholder} placeholderTextColor={colors.muted}
        returnKeyType={onSubmit ? 'search' : 'done'} onSubmitEditing={onSubmit}
        style={[styles.input, { fontSize: textSize(appearance, 15), color: colors.text }]} />
      {!!query && <IconButton appearance={appearance} icon="close-circle-outline" label="Clear search" onPress={() => setQuery('')} />}
    </View>
  );
}

const styles = StyleSheet.create({
  iconButton: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, paddingStart: 16, paddingEnd: 16, paddingTop: 17, paddingBottom: 6 },
  note: { paddingHorizontal: 16, paddingVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, marginHorizontal: 4, borderRadius: 12, overflow: 'hidden' },
  rowIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  count: { borderRadius: 12, minWidth: 21, paddingVertical: 2, paddingHorizontal: 6, alignItems: 'center' },
  panel: { flex: 1 },
  panelHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 5, paddingEnd: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  searchField: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingStart: 12, marginHorizontal: 14, marginVertical: 12, borderWidth: 1, borderRadius: 14 },
  input: { flex: 1, minHeight: 48, paddingEnd: 8, paddingVertical: 8 },
});
