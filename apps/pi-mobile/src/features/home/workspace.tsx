import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { displayName } from '../../model';
import type { Room } from '../../model';
import type { Workspace } from '../../ui';
import { IconButton, ListRow, Note, Panel, SectionTitle, textSize } from './home-ui';
import type { IconName } from './home-ui';
import { accountHost } from './navigation';

const connection: Record<Workspace['status'], { label: string; detail: string; icon: IconName }> = {
  connecting: { label: 'Connecting', detail: 'Trying to reach your server. You can still browse downloaded conversations.', icon: 'sync-outline' },
  online: { label: 'Connected', detail: 'Receiving live updates.', icon: 'wifi-outline' },
  offline: { label: 'Offline', detail: 'Showing downloaded conversations. Pull down to retry.', icon: 'cloud-offline-outline' },
  expired: { label: 'Sign-in expired', detail: 'Sign in again to receive new messages. Downloaded conversations are still available.', icon: 'alert-circle-outline' },
  demo: { label: 'Demo mode', detail: 'You are exploring a workspace without a server connection.', icon: 'flask-outline' },
};

export function WorkspaceHeader({ workspace, switchWorkspace, openSettings }: {
  workspace: Workspace; switchWorkspace: () => void; openSettings: () => void;
}) {
  const { colors, account, team, status } = workspace;
  const host = accountHost(account);
  const title = team?.display_name || team?.name || host;
  const subtitle = team ? host : `@${account.user.username}`;
  const initials = title.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]?.toUpperCase()).join('') || 'M';

  return (
    <View style={[styles.header, { backgroundColor: colors.bg, borderColor: colors.line }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Switch workspace, ${title}, ${subtitle}, ${connection[status].label}`}
        onPress={switchWorkspace} android_ripple={{ color: colors.tint }} style={styles.workspaceButton}>
        <View style={[styles.avatar, { backgroundColor: colors.accent }]}>
          <Text accessible={false} style={{ color: colors.onAccent, fontSize: textSize(workspace, 16), fontWeight: '800' }} numberOfLines={1}>
            {initials}
          </Text>
          <View accessible={false} style={[styles.statusDot, {
            backgroundColor: status === 'online' ? colors.accent : status === 'expired' ? colors.danger : colors.muted,
            borderColor: colors.bg,
          }]} />
        </View>
        <View style={styles.headerText}>
          <Text numberOfLines={1} style={{ color: colors.muted, fontSize: textSize(workspace, 12), fontWeight: '600' }}>{subtitle}</Text>
          <Text numberOfLines={1} style={{ color: colors.text, fontSize: textSize(workspace, 21), fontWeight: '800' }}>{title}</Text>
        </View>
        <Ionicons name="chevron-down" size={16} color={colors.muted} accessible={false} />
      </Pressable>
      <IconButton appearance={workspace} icon="settings-outline" label="Settings" onPress={openSettings} />
    </View>
  );
}

export function ConnectionNotice({ workspace, problem, refresh, signIn }: {
  workspace: Workspace; problem?: string; refresh: () => void; signIn: () => void;
}) {
  const { status, colors } = workspace;
  if ((status === 'online' || status === 'demo') && !problem) return null;

  const state = connection[status];
  const showProblem = !!problem && status !== 'expired';
  const isWarning = status === 'expired' || showProblem;
  const action = status === 'expired' ? signIn : refresh;
  const actionLabel = status === 'expired' ? 'Sign in' : status === 'connecting' && !problem ? undefined : 'Retry';

  return (
    <View style={[styles.notice, { backgroundColor: colors.surface, borderColor: colors.line }]}>
      <Ionicons name={showProblem ? 'alert-circle-outline' : state.icon} size={20} color={isWarning ? colors.danger : colors.muted} accessible={false} />
      <View style={styles.noticeText} accessibilityLiveRegion="polite">
        <Text style={{ color: colors.text, fontSize: textSize(workspace, 14), fontWeight: '700' }}>{showProblem ? 'Workspace needs attention' : state.label}</Text>
        <Text style={{ color: colors.muted, fontSize: textSize(workspace, 13) }}>{showProblem ? problem : state.detail}</Text>
      </View>
      {actionLabel && <Pressable accessibilityRole="button" onPress={action} android_ripple={{ color: colors.tint }} style={styles.noticeAction}>
        <Text style={{ color: colors.accent, fontSize: textSize(workspace, 13), fontWeight: '800' }}>{actionLabel}</Text>
      </Pressable>}
    </View>
  );
}

export function WorkspacePanel({ workspace, close, addServer, refresh }: {
  workspace: Workspace; close: () => void; addServer: () => void; refresh: () => void;
}) {
  const { accounts, account, teams, team, lastSync, colors, status } = workspace;
  const state = connection[status];
  const detail = lastSync ? `Last synced ${new Date(lastSync).toLocaleString()}` : state.detail;

  return (
    <Panel appearance={workspace} title="Switch workspace" close={close}>
      <ScrollView contentContainerStyle={styles.panelContent}>
        <SectionTitle appearance={workspace} title="Accounts" />
        {(accounts.some(item => item.id === account.id) ? accounts : [account, ...accounts]).map(item => (
          <ListRow key={item.id} appearance={workspace} icon={item.demo ? 'flask-outline' : 'server-outline'}
            title={accountHost(item)} subtitle={`${displayName(item.user)} · @${item.user.username}`}
            selected={item.id === account.id} trailing={item.id === account.id ?
              <Ionicons name="checkmark-circle" size={20} color={colors.accent} accessible={false} /> : undefined}
            onPress={() => {
              if (item.id !== account.id) workspace.selectAccount(item.id);
              close();
            }} />))}
        <ListRow appearance={workspace} title="Add server" subtitle="Sign in to another Mattermost account" icon="add-outline" onPress={addServer} />
        <SectionTitle appearance={workspace} title="Teams" />
        {teams.length === 0 && <Note appearance={workspace}>No teams are available on this account.</Note>}
        {teams.map(item => (
          <ListRow key={item.id} appearance={workspace} icon="people-outline" title={item.display_name || item.name}
            selected={item.id === team?.id} trailing={item.id === team?.id ?
              <Ionicons name="checkmark-circle" size={20} color={colors.accent} accessible={false} /> : undefined}
            onPress={() => {
              if (item.id !== team?.id) workspace.selectTeam(item.id);
              close();
            }} />))}
        <SectionTitle appearance={workspace} title="Connection" />
        <ListRow appearance={workspace} title={state.label} subtitle={detail} icon={state.icon}
          trailing={<Ionicons name={status === 'expired' ? 'log-in-outline' : 'refresh-outline'} size={19} color={colors.accent} accessible={false} />}
          label={`${state.label}, ${detail}. ${status === 'expired' ? 'Sign in again' : 'Refresh workspace'}`} onPress={() => {
            if (status === 'expired') addServer();
            else { close(); refresh(); }
          }} />
      </ScrollView>
    </Panel>
  );
}

export function RoomOptions({ workspace, room, close }: { workspace: Workspace; room: Room; close: () => void }) {
  const [problem, setProblem] = useState('');
  const { colors } = workspace;

  function change(toggle: (id: string) => void, failure: string) {
    setProblem('');
    try {
      toggle(room.id);
    } catch {
      setProblem(failure);
    }
  }

  return (
    <Panel appearance={workspace} title={room.title} close={close}>
      <ScrollView contentContainerStyle={styles.panelContent}>
        <SectionTitle appearance={workspace} title="Conversation settings" />
        {!!(problem || workspace.problem) && <Note appearance={workspace} error>{problem || workspace.problem}</Note>}
        <View style={[styles.settingRow, { borderBottomColor: colors.line }]}>
          <Ionicons name={room.favorite ? 'star' : 'star-outline'} size={22} color={colors.accent} accessible={false} />
          <View style={styles.noticeText}>
            <Text style={{ color: colors.text, fontSize: textSize(workspace, 16), fontWeight: '700' }}>Favorite</Text>
            <Text style={{ color: colors.muted, fontSize: textSize(workspace, 13) }}>Keep this conversation at the top of Home.</Text>
          </View>
          <Switch accessibilityLabel={`Favorite ${room.title}`} value={room.favorite} trackColor={{ true: colors.tint, false: colors.line }}
            thumbColor={room.favorite ? colors.accent : colors.muted}
            onValueChange={() => change(workspace.toggleFavorite, 'Could not update this favorite. Try again.')} />
        </View>
        <View style={[styles.settingRow, { borderBottomColor: colors.line }]}>
          <Ionicons name={room.muted ? 'notifications-off-outline' : 'notifications-outline'} size={22} color={colors.accent} accessible={false} />
          <View style={styles.noticeText}>
            <Text style={{ color: colors.text, fontSize: textSize(workspace, 16), fontWeight: '700' }}>Mute</Text>
            <Text style={{ color: colors.muted, fontSize: textSize(workspace, 13) }}>De-emphasize unread activity from this conversation.</Text>
          </View>
          <Switch accessibilityLabel={`Mute ${room.title}`} value={room.muted} trackColor={{ true: colors.tint, false: colors.line }}
            thumbColor={room.muted ? colors.accent : colors.muted}
            onValueChange={() => change(workspace.toggleMute, 'Could not update mute. Try again.')} />
        </View>
        <SectionTitle appearance={workspace} title="Mobile notifications" />
        <Note appearance={workspace}>{room.muted ? 'Unmute to receive alerts.' : 'Changes your Mattermost push preference for this conversation.'}</Note>
        {([['default', 'Account default'], ['all', 'All messages'], ['mention', 'Mentions and direct messages'],
          ['none', 'Never']] as const).map(([level, label]) =>
          <ListRow key={level} appearance={workspace} title={label} selected={room.push === level}
            icon={room.push === level ? 'checkmark-circle' : 'ellipse-outline'}
            onPress={() => workspace.setChannelPush(room.id, level)} />)}
      </ScrollView>
    </Panel>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingStart: 10, paddingEnd: 4, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth },
  workspaceButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, borderRadius: 14, paddingHorizontal: 5, overflow: 'hidden' },
  avatar: { minWidth: 39, minHeight: 39, paddingHorizontal: 5, paddingVertical: 3, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  statusDot: { position: 'absolute', bottom: -2, end: -2, width: 12, height: 12, borderWidth: 2, borderRadius: 6 },
  headerText: { flex: 1, gap: 2 },
  notice: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 14, marginTop: 10, borderWidth: StyleSheet.hairlineWidth,
    gap: 9, padding: 10, borderRadius: 14 },
  noticeText: { flex: 1, gap: 3 },
  noticeAction: { minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  panelContent: { paddingBottom: 20 },
  settingRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 13, gap: 12, borderBottomWidth: StyleSheet.hairlineWidth },
});
