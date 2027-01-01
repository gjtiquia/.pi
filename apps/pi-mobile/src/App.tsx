import { useEffect, useState } from 'react';
import { Alert, Image, Linking, Text, ToastAndroid, useColorScheme, View } from 'react-native';
import { DarkTheme, DefaultTheme, NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { authenticateAsync, eraseAccountAsync, loadDevice, saveDevice, type Device } from './accounts';
import { ConversationScreen } from './features/conversation';
import { HomeScreen } from './features/home';
import { SettingsScreen } from './features/settings';
import { LoginForm } from './features/settings/Login';
import { Button } from './features/settings/controls';
import { IncomingShare } from './features/share';
import { openRuntime, type Runtime } from './runtime';
import type { Login } from './transport';
import { dark, light, type Routes, WorkspaceContext, type Workspace } from './ui';

const Stack = createNativeStackNavigator<Routes>();

export function App() {
  const [{ device, generation, showSetup }, setApp] = useState(() => ({
    device: loadDevice(), generation: 0, showSetup: false,
  }));
  const appearance = useColorScheme();
  const night = (device.prefs.theme === 'system' ? appearance : device.prefs.theme) === 'dark';
  const colors = night ? dark : light;
  const active = device.accounts.find(account => account.id === device.active);

  function update(patch: Partial<Device>, login = false, setup = showSetup) {
    const next = { ...device, ...patch };
    saveDevice(next);
    setApp({ device: next, generation: login ? generation + 1 : generation, showSetup: setup });
  }

  async function signInAsync(input: Login | 'demo', signal: AbortSignal) {
    const account = await authenticateAsync(input, device.accounts, signal);
    if (signal.aborted) return;
    const setup = !device.setupDone && !account.demo;
    update({ active: account.id, setupDone: device.setupDone || setup,
      accounts: [...device.accounts.filter(item => item.id !== account.id), account] }, true, setup);
  }

  function remove() {
    const accounts = device.accounts.filter(account => account.id !== device.active);
    update({ accounts, active: accounts[0]?.id }, false, false);
  }

  return <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
    <SafeAreaProvider>
      <StatusBar style={night ? 'light' : 'dark'} />
      {active ? <SignedIn key={`${active.id}:${generation}`} device={device} colors={colors} update={update} remove={remove}
          signInAsync={signInAsync} showSetup={showSetup} dismissSetup={() => setApp(state => ({ ...state, showSetup: false }))} /> :
          <LoginForm colors={colors} signInAsync={signInAsync} />}
    </SafeAreaProvider>
  </GestureHandlerRootView>;
}

type Props = {
  device: Device;
  colors: typeof light;
  update(patch: Partial<Device>): void;
  remove(): void;
  signInAsync(input: Login | 'demo', signal: AbortSignal): Promise<void>;
  showSetup: boolean;
  dismissSetup(): void;
};

function SignedIn({ device, colors, update, remove, signInAsync, showSetup, dismissSetup }: Props) {
  const account = device.accounts.find(item => item.id === device.active)!;
  const [runtime, setRuntime] = useState<Runtime>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [link, setLink] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const navigation = useNavigationContainerRef<Routes>();

  useEffect(() => {
    try {
      const session = openRuntime(account, () => setRevision(n => n + 1));
      setRuntime(session);
      return session.close;
    } catch {
      setFailed(true);
    }
  }, [account]);

  useEffect(() => {
    const subscription = Linking.addEventListener('url', event => setLink(event.url));
    void Linking.getInitialURL().then(setLink).catch(() => {});
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!runtime || leaving) return;
    runtime.configureBackground(device.prefs);
  }, [runtime, revision, device.prefs, leaving]);

  if (failed) return <View style={{ flex: 1, padding: 24, justifyContent: 'center', gap: 14 }}>
    <Text style={{ color: colors.text }}>Could not open this account. Try signing in again. Your local data has not been erased.</Text>
    <Button title="Return to sign-in" colors={colors} press={() => update({ active: undefined })} />
  </View>;
  if (!runtime || leaving) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
    <Image source={require('../assets/icon.png')} style={{ width: 72, height: 72, borderRadius: 20 }} />
  </View>;

  function signOut() {
    if (!runtime || leaving) return;
    setLeaving(true);
    void runtime.logoutAsync().catch(() => ToastAndroid.show('Signed out locally. Server session may still be active.', ToastAndroid.LONG));
    void eraseAccountAsync(account).catch(() => Alert.alert('Local cleanup failed', 'Clear app storage in Android settings to remove remaining data.'))
      .finally(remove);
  }

  const workspace: Workspace = {
    ...runtime.snapshot(), revision, account, accounts: device.accounts, colors, prefs: device.prefs,
    selectAccount: active => { if (device.accounts.some(item => item.id === active)) update({ active }); },
    downloadAsync: runtime.downloadAsync, keepAsync: runtime.keepAsync,
  };
  const settings = {
    pending: runtime.pendingCount(), signOut, signIn: () => navigation.navigate('Login'),
    change: (patch: Partial<Device['prefs']>) => update({ prefs: { ...device.prefs, ...patch } }),
  };

  return <WorkspaceContext.Provider value={workspace}>
    <NavigationContainer ref={navigation} theme={colors === dark ? DarkTheme : DefaultTheme} onReady={() => setReady(true)}>
    <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="Home" component={HomeScreen} />
      <Stack.Screen name="Conversation" component={ConversationScreen} />
      <Stack.Screen name="Settings">{({ navigation }) => <SettingsScreen {...settings} done={navigation.goBack} />}</Stack.Screen>
      <Stack.Screen name="Login">{({ navigation }) => <LoginForm colors={colors} back={navigation.goBack}
        previousUrl={workspace.status === 'expired' ? account.url : undefined} signInAsync={signInAsync} />}</Stack.Screen>
      <Stack.Screen name="Setup">{({ navigation }) => <SettingsScreen {...settings} setup done={navigation.goBack} />}</Stack.Screen>
    </Stack.Navigator>
    </NavigationContainer>
    {ready && <Startup navigation={navigation} workspace={workspace} link={link} dismissLink={() => setLink(null)}
      showSetup={showSetup} dismissSetup={dismissSetup} />}
  </WorkspaceContext.Provider>;
}

type StartupProps = Pick<Props, 'showSetup' | 'dismissSetup'> & {
  navigation: ReturnType<typeof useNavigationContainerRef<Routes>>;
  workspace: Workspace; link: string | null; dismissLink(): void;
};
function Startup({ navigation, workspace, link, dismissLink, showSetup, dismissSetup }: StartupProps) {
  useEffect(() => {
    if (!navigation.isReady()) return;
    if (showSetup) {
      dismissSetup();
      navigation.navigate('Setup');
      return;
    }
    if (!link) return;
    const match = /^pimobile:\/\/post\/([\w-]+)\/([\w-]+)\/([\w-]+)\/([\w-]+)$/.exec(link);
    if (match && match[1] === workspace.account.id) {
      const [, , channelId, rootId, focusId] = match;
      navigation.navigate('Conversation', { channelId, rootId: rootId === focusId ? undefined : rootId, focusId });
    }
    dismissLink();
  }, [workspace.account.id, navigation, link, showSetup, dismissSetup, dismissLink]);
  return <IncomingShare open={channelId => navigation.resetRoot({ index: 1, routes: [{ name: 'Home' }, { name: 'Conversation', params: { channelId } }] })} />;
}
