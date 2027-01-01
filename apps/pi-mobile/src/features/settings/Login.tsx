import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { HttpError, type Login } from '../../transport';
import type { light } from '../../ui';
import { Button, Link } from './controls';

type Props = {
  colors: typeof light;
  back?: () => void;
  previousUrl?: string;
  signInAsync(input: Login | 'demo', signal: AbortSignal): Promise<void>;
};

export function LoginForm({ colors, back, previousUrl, signInAsync }: Props) {
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);
  const [url, setUrl] = useState(previousUrl ?? '');
  const [user, setUser] = useState('');
  const [secret, setSecret] = useState('');
  const [mfa, setMfa] = useState('');
  const [token, setToken] = useState(false);
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const userInput = useRef<TextInput>(null);
  const password = useRef<TextInput>(null);
  const field = { borderRadius: 12, backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 16, color: colors.text, minHeight: 52, borderWidth: 1, borderColor: colors.line };
  const common = { editable: !busy, autoCapitalize: 'none' as const, autoCorrect: false, placeholderTextColor: colors.muted };
  const label = { color: colors.text, fontWeight: '600' as const, marginTop: 7 };
  const canSubmit = url.trim() && (token || user.trim()) && secret;

  async function submitAsync(demo = false) {
    if (busy || (!demo && !canSubmit)) return;
    attempt.current?.abort();
    const controller = new AbortController();
    attempt.current = controller;
    setBusy(true);
    setError('');
    try {
      await signInAsync(demo ? 'demo' : token ? { url, token: secret } : { url, login: user.trim(), password: secret, mfa: mfa.trim() }, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      setError(error instanceof HttpError ? `Sign-in failed (${error.status}). Check your server, credentials and two-factor code.`
        : 'Could not sign in. Check the HTTPS address, connection and login method.');
    } finally { setBusy(false); }
  }

  return <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
    <ScrollView contentContainerStyle={{ padding: 24, gap: 9, alignSelf: 'center', maxWidth: 510, width: '100%' }}
      keyboardShouldPersistTaps="handled">
      {back && <Link colors={colors} title="Back" icon="arrow-back" press={() => { attempt.current?.abort(); back(); }} />}
      <Image source={require('../../../assets/icon.png')} style={{ width: 60, height: 60, borderRadius: 17, marginTop: 12 }} />
      <Text accessibilityRole="header" style={{ fontSize: 31, letterSpacing: -1, fontWeight: '800', color: colors.text }}>Pi Mobile</Text>
      <Text style={{ fontSize: 16, lineHeight: 23, color: colors.muted, marginBottom: 12 }}>
        Connect directly to your Mattermost server. Conversations you open stay available offline.
      </Text>
      <Text style={label}>Server</Text>
      <TextInput {...common} accessibilityLabel="Server address" value={url} onChangeText={setUrl} keyboardType="url"
        placeholder="https://chat.example.com" style={field} returnKeyType="next"
        onSubmitEditing={() => (token ? password : userInput).current?.focus()} />
      {!token && <>
        <Text style={label}>Email or username</Text>
        <TextInput {...common} accessibilityLabel="Email or username" ref={userInput} value={user} onChangeText={setUser}
          autoComplete="username" style={field} returnKeyType="next" onSubmitEditing={() => password.current?.focus()} />
      </>}
      <Text style={label}>{token ? 'Personal access token' : 'Password'}</Text>
      <View style={{ justifyContent: 'center' }}>
        <TextInput {...common} ref={password} value={secret} onChangeText={setSecret} accessibilityLabel={token ? 'Token' : 'Password'}
          autoComplete={token ? 'off' : 'password'} secureTextEntry={hidden} style={[field, { paddingRight: 54 }]}
          onSubmitEditing={() => void submitAsync()} />
        <Pressable accessibilityRole="button" accessibilityLabel={hidden ? 'Show secret' : 'Hide secret'}
          onPress={() => setHidden(!hidden)} style={{ position: 'absolute', right: 0, padding: 15 }}>
          <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} color={colors.muted} size={21} />
        </Pressable>
      </View>
      {!token && <TextInput {...common} accessibilityLabel="Two-factor code" placeholder="Two-factor code (if required)"
        keyboardType="number-pad" value={mfa} onChangeText={setMfa} style={field} onSubmitEditing={() => void submitAsync()} />}
      {error ? <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{error}</Text> : null}
      <Button colors={colors} title="Sign in" disabled={busy || !canSubmit} press={() => void submitAsync()} />
      {busy && <ActivityIndicator color={colors.accent} />}
      <Link colors={colors} title={token ? 'Use a password' : 'Use a personal access token'} icon="key-outline" press={() => {
        if (!busy) { setToken(!token); setSecret(''); setHidden(true); setError(''); }
      }} />
      <View style={{ borderTopWidth: 1, borderColor: colors.line, paddingTop: 8, marginTop: 6 }}>
        <Link colors={colors} title="Explore the offline demo" icon="play-circle-outline" press={() => void submitAsync(true)} />
        <Text style={{ color: colors.muted }}>Sample conversations only. Nothing is sent to a server.</Text>
      </View>
    </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
