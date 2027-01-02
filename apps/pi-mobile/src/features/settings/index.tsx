import Ionicons from '@expo/vector-icons/Ionicons';
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, AppState, PermissionsAndroid, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Background from '../../../modules/pi-background';
import type { Preferences } from '../../model';
import { useWorkspace } from '../../ui';
import { Button, Link, type Icon } from './controls';

type Props = {
  setup?: boolean;
  done(): void;
  change(prefs: Partial<Preferences>): void;
  pending: number;
  signOut(): void;
  signIn(): void;
};

function useSystemStatus() {
  const [system, set] = useState(Background.getStatus);
  useEffect(() => {
    function refresh() {
      if (AppState.currentState !== 'active') return;
      set(Background.getStatus());
    }
    const listener = AppState.addEventListener('change', refresh);
    const timer = setInterval(refresh, 2000);
    return () => { listener.remove(); clearInterval(timer); };
  }, []);
  return system;
}

export function SettingsScreen({ setup, change, done, pending, signOut, signIn }: Props) {
  const { colors, prefs, account, status, lastSync, refreshAsync } = useWorkspace();
  const system = useSystemStatus();
  const [requesting, setRequesting] = useState(false);
  const text = { color: colors.text, fontWeight: '700' as const, fontSize: 16 };
  const detail = { color: colors.muted, fontSize: 14, lineHeight: 20 };
  const section = { fontSize: 13, fontWeight: '700' as const, color: colors.muted, marginTop: 12, marginBottom: 2 };
  const card = { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 12 };
  const row = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const connected = system.connected ? 'Listening' : system.running ? 'Connecting' : 'Stopped';

  async function requestAsync() {
    if (requesting) return;
    setRequesting(true);
    try {
      const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
      if (Platform.OS === 'android' && Number(Platform.Version) >= 33 && !(await PermissionsAndroid.check(permission))) {
        const response = await PermissionsAndroid.request(permission);
        if (response === PermissionsAndroid.RESULTS.GRANTED) change({ background: true });
        if (response === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) Background.openNotificationSettings();
      } else Background.openNotificationSettings();
    } catch { Background.openNotificationSettings(); }
    finally { setRequesting(false); }
  }

  function toggle(title: string, field: 'background' | 'compact' | 'previews', description: string) {
    return <View style={row}>
      <View style={{ flex: 1, gap: 4 }}><Text style={text}>{title}</Text><Text style={detail}>{description}</Text></View>
      <Switch accessibilityLabel={title} value={prefs[field]} trackColor={{ true: colors.accent }}
        onValueChange={value => {
          change({ [field]: value });
          if (field === 'background' && value && !system.notifications) void requestAsync();
        }} />
    </View>;
  }

  function step(icon: Icon, title: string, detailText: string, label: string, enabled: boolean, press: () => void) {
    return <View style={card}>
      <View style={row}>
        <Ionicons name={icon} size={23} color={colors.accent} />
        <Text style={[text, { flex: 1 }]}>{title}</Text>
        <Text style={{ color: enabled ? colors.accent : colors.muted, fontWeight: '600' }}>{enabled ? 'Allowed' : 'Restricted'}</Text>
      </View>
      <Text style={detail}>{detailText}</Text>
      <Link colors={colors} title={label} press={press} icon="open-outline" />
    </View>;
  }

  function choice(label: string, selected: boolean, press: () => void, content?: ReactNode) {
    return <Pressable key={label} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: selected }}
      onPress={press} style={{ flex: 1, paddingVertical: 14, alignItems: 'center', borderRadius: 12,
        backgroundColor: selected ? colors.tint : colors.bg }}>
      {content ?? <Text style={{ color: selected ? colors.accent : colors.text, fontWeight: '600' }}>{label}</Text>}
    </Pressable>;
  }

  return <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
    <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28, gap: 10,
      maxWidth: 620, width: '100%', alignSelf: 'center' }}>
      <View style={{ alignSelf: setup ? 'flex-end' : 'flex-start' }}>
        <Link colors={colors} title={setup ? 'Skip for now' : 'Back'} icon={setup ? 'close-outline' : 'arrow-back'} press={done} />
      </View>
      <Text accessibilityRole="header" style={[text, { fontSize: 28, letterSpacing: -0.7 }]}>
        {setup ? 'Stay in the conversation' : 'Settings'}
      </Text>
      {setup && <Text style={{ color: colors.muted, fontSize: 16, lineHeight: 24 }}>
        Pi Mobile can listen directly to Mattermost while your screen is off. No push relay is needed. Set this up now or later in Settings.
      </Text>}
      {account.demo && <Text style={[detail, { color: colors.accent }]}>Demo mode never connects. Alerts start only with a real account.</Text>}
      <Text style={section}>MESSAGE ALERTS</Text>
      <View style={card}>
        {toggle('Stay connected', 'background', 'Keeps a quiet status notification for the active account. Uses more battery. Reopen Pi Mobile after a reboot or force-stop.')}
        <View style={row}>
          <Ionicons name={system.connected ? 'radio' : 'radio-outline'} size={20} color={colors.accent} />
          <Text style={detail}>Background service: {connected}</Text>
        </View>
        {toggle('Show message previews', 'previews', 'Show the sender and first line. Expand an alert to read more.')}
      </View>
      {step('notifications-outline', 'Notifications',
        'Allow Pi Mobile to show message alerts and connection status. In Android settings, also check the New messages category.',
        system.notifications ? 'Notification settings' : 'Allow notifications', system.notifications,
        system.notifications ? Background.openNotificationSettings : () => void requestAsync())}
      {step('battery-charging-outline', 'Background battery use',
        system.batteryExempt ? 'Android is not optimizing Pi Mobile. You can undo this in system settings.'
          : 'Choose Allow when Android asks. If Android shows a list, find Pi Mobile and select Don’t optimize or Unrestricted. This can reduce battery life.',
        system.batteryExempt ? 'Battery settings' : 'Allow background use', system.batteryExempt, Background.openBatterySettings)}
      {setup ? <Button colors={colors} title="Continue to conversations" press={done} /> : <>
        <Text style={section}>APPEARANCE</Text>
        <View style={card}>
          <Text style={text}>Theme</Text>
          <View style={row}>{(['system', 'light', 'dark'] as const).map(theme => choice(
            theme[0].toUpperCase() + theme.slice(1), prefs.theme === theme, () => change({ theme })))}</View>
          <Text style={text}>Message text</Text>
          <View style={row}>{[14, 16, 18, 20].map(fontSize => choice(`${fontSize} point`, fontSize === prefs.fontSize,
            () => change({ fontSize }), <Text style={{ fontSize, color: colors.text }}>{fontSize}</Text>))}</View>
          {toggle('Compact spacing', 'compact', 'Fit more messages on screen.')}
        </View>
        <Text style={section}>INSTALLED BUILD</Text>
        <View style={card}>
          <Text selectable style={text}>Pi Mobile {nativeApplicationVersion}</Text>
          <Text selectable style={detail}>Android build {nativeBuildVersion}</Text>
        </View>
        <Text style={section}>ACTIVE ACCOUNT</Text>
        <View style={card}>
          <Text style={text}>@{account.user.username}</Text>
          <Text selectable style={detail}>{account.url}</Text>
          <Text style={detail}>Sync: {status} · {pending} in outbox{'\n'}Last directory update: {lastSync ? new Date(lastSync).toLocaleString() : 'Not yet'}</Text>
          {status === 'expired' ? <Link colors={colors} icon="log-in-outline" title="Sign in again" press={signIn} /> :
            <Link colors={colors} title="Refresh workspace" icon="refresh" press={() => {
              void refreshAsync().catch(() => Alert.alert('Sync failed', 'Check the server and your connection.'));
            }} />}
          <Link colors={colors} title={account.demo ? 'Remove demo' : 'Sign out and clear local data'} icon="log-out-outline" danger
            press={() => Alert.alert('Remove this account?',
              `This deletes its cached conversations, drafts, files and ${pending} outbox messages on this device. Server messages will not be deleted.`,
              [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: signOut }])} />
        </View>
      </>}
    </ScrollView>
  </SafeAreaView>;
}
