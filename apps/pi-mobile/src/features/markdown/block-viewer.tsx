import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { light } from '../../ui';

type Props = {
  kind: 'code' | 'table';
  title: string;
  colors: typeof light;
  action?: ReactNode;
  children(wrap: boolean, fullScreen: boolean): ReactNode;
};

// Leave the inline view mounted while reading. Full-screen wrapping and both scroll axes
// belong to the temporary viewer; closing it must not reflow the timeline underneath.
export function BlockViewer(props: Props) {
  const { children, ...toolbar } = props;
  const { kind, colors } = toolbar;
  const [wrap, setWrap] = useState(kind === 'table');
  const [fullWrap, setFullWrap] = useState<boolean>();
  const navigation = useNavigation();
  const close = () => setFullWrap(undefined);

  useEffect(() => {
    if (fullWrap === undefined) return;
    return navigation.addListener('blur', close);
  }, [navigation, fullWrap]);

  return <>
    <Toolbar {...toolbar} wrap={wrap} onWrap={() => setWrap(!wrap)} onSize={() => setFullWrap(wrap)} />
    {children(wrap, false)}
    {fullWrap !== undefined && <Modal animationType="fade" statusBarTranslucent onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={[styles.top, { borderColor: colors.line }]}>
          <Toolbar {...toolbar} fullScreen wrap={fullWrap} onWrap={() => setFullWrap(!fullWrap)} onSize={close} />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.reader} keyboardShouldPersistTaps="handled">
          {children(fullWrap, true)}
        </ScrollView>
      </SafeAreaView>
    </Modal>}
  </>;
}

function Toolbar({ kind, title, colors, action, wrap, fullScreen, onWrap, onSize }: Omit<Props, 'children'> & {
  wrap: boolean; fullScreen?: boolean; onWrap(): void; onSize(): void;
}) {
  return <View style={styles.bar}>
    <Text numberOfLines={1} style={{ flex: 1, color: colors.muted, fontSize: fullScreen ? 16 : 12 }}>{title}</Text>
    {action}
    <Pressable accessibilityRole="switch" accessibilityLabel={`Wrap ${kind}`} accessibilityState={{ checked: wrap }}
      onPress={onWrap} style={({ pressed }) => [styles.control, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={[styles.wrap, { backgroundColor: wrap ? colors.tint : undefined }]}>
        <Ionicons name="return-down-back-outline" color={wrap ? colors.accent : colors.muted} size={16} />
        <Text style={{ color: wrap ? colors.accent : colors.muted, fontWeight: '600', fontSize: 13 }}>Wrap</Text>
      </View>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={fullScreen ? 'Exit full screen' : `Open ${kind} full screen`}
      onPress={onSize} style={({ pressed }) => [styles.control, { opacity: pressed ? 0.6 : 1 }]}>
      <Ionicons name={fullScreen ? 'contract-outline' : 'expand-outline'} size={21} color={colors.accent} />
    </Pressable>
  </View>;
}

export function HorizontalBlock({ children, onWidth }: { children: ReactNode; onWidth?: (width: number) => void }) {
  return <ScrollView horizontal nestedScrollEnabled keyboardShouldPersistTaps="handled" style={styles.horizontal}
    onLayout={onWidth && (event => onWidth(event.nativeEvent.layout.width))}>
    {/* Claim touches inside the scroller before the enclosing message Pressable does.
        Native horizontal drags and vertical timeline drags can both cancel this responder. */}
    <View onStartShouldSetResponder={() => true}>{children}</View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 46 },
  control: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 7, borderRadius: 9 },
  top: { paddingLeft: 16, paddingRight: 6, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  reader: { padding: 12, paddingBottom: 24 },
  horizontal: { flexGrow: 0, maxWidth: '100%', paddingBottom: 4 },
});
