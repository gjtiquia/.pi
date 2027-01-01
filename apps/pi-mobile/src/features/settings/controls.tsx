import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, Text } from 'react-native';
import type { light } from '../../ui';

type Action = { colors: typeof light; title: string; press: () => void; disabled?: boolean };
export type Icon = keyof typeof Ionicons.glyphMap;

export function Button({ colors, title, press, disabled }: Action) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={press}
    style={({ pressed }) => ({ backgroundColor: colors.accent, padding: 15, alignItems: 'center', borderRadius: 13,
      opacity: disabled ? 0.45 : pressed ? 0.8 : 1, marginTop: 8 })}>
    <Text style={{ color: colors.onAccent, fontSize: 16, fontWeight: '700' }}>{title}</Text>
  </Pressable>;
}

export function Link({ colors, title, press, icon, danger }: Action & { icon: Icon; danger?: boolean }) {
  const color = danger ? colors.danger : colors.accent;
  return <Pressable accessibilityRole="button" onPress={press} android_ripple={{ color: colors.tint }}
    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingVertical: 8 }}>
    <Ionicons name={icon} color={color} size={20} />
    <Text style={{ color, fontSize: 15, fontWeight: '700', flexShrink: 1 }}>{title}</Text>
  </Pressable>;
}
