import type { ConfigContext, ExpoConfig } from 'expo/config';

// Only these two public values enter the native build. Keep distribution config outside Expo.
export default function configure({ config }: ConfigContext): ExpoConfig {
  const label = process.env.PI_MOBILE_BUILD_LABEL;
  const code = process.env.PI_MOBILE_BUILD_CODE;
  if (!label && !code) return config as ExpoConfig;
  if (!label || !/^\d{8}-\d{4}-(?:[a-f0-9]{7}(?:-dirty)?|local)$/.test(label) ||
      !code || !/^\d+$/.test(code) || Number(code) < 1 || Number(code) > 2_100_000_000) {
    throw new Error('Invalid Android build identity. Use bun run apk.');
  }
  return {
    ...config as ExpoConfig,
    android: { ...config.android, versionCode: Number(code), version: `${config.version}-${label}` },
  };
}
