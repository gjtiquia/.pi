import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { buildInfo, revision, root } from './build-info';

const signing = join(root, '.signing');
const key = join(signing, 'pi-mobile.p12');
const passwordFile = join(signing, 'password');

if (import.meta.main) buildApk(buildInfo(revision()), { allowNewKey: true });

export function buildApk(info: ReturnType<typeof buildInfo>, { allowNewKey = false } = {}) {
  const android = join(root, 'android');
  const sdk = process.env.ANDROID_HOME;
  const jdk = process.env.JAVA_HOME;
  if (!sdk || !jdk) throw new Error('Set ANDROID_HOME and JAVA_HOME (JDK 17). See README.md.');
  const tools = join(sdk, 'build-tools', '36.0.0');
  const signer = join(tools, 'apksigner');
  const output = join(root, 'dist', 'pi-mobile.apk');
  const build = join(android, 'app/build/outputs/apk/release/app-release.apk');
  const env = {
    ...process.env, PATH: `${jdk}/bin:${process.env.PATH}`, NODE_ENV: 'production',
    PI_MOBILE_BUILD_LABEL: info.label, PI_MOBILE_BUILD_CODE: String(info.code),
  };

  function run(cmd: string[], cwd = root, extraEnv: Record<string, string> = {}) {
    const result = Bun.spawnSync({ cmd, cwd, env: { ...env, ...extraEnv }, stdout: 'inherit', stderr: 'inherit' });
    if (!result.success) throw new Error(`${cmd[0]} failed with exit code ${result.exitCode}`);
  }

  if (!allowNewKey && (!existsSync(passwordFile) || !existsSync(key))) {
    throw new Error('Restore your original .signing directory before distributing. Never replace an existing signing identity.');
  }
  run(['bun', 'run', 'check']);
  run(['bunx', 'expo', 'prebuild', '-p', 'android', '--no-install']);
  run(['./gradlew', ':app:assembleRelease', ':pi-background:testDebugUnitTest', '--max-workers=4',
    '-PreactNativeArchitectures=arm64-v8a'], android);

  // Expo's intermediate release uses the public debug key. Only the re-signed APK leaves dist.
  mkdirSync(signing, { recursive: true, mode: 0o700 });
  if (allowNewKey && !existsSync(passwordFile) && !existsSync(key)) {
    writeFileSync(passwordFile, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    run(['keytool', '-genkeypair', '-keystore', key, '-alias', 'mobile', '-keyalg', 'RSA', '-keysize', '3072',
      '-storetype', 'PKCS12', '-validity', '10000', '-dname', 'CN=Pi Mobile', '-storepass:env', 'SIGN_PASSWORD'],
      root, { SIGN_PASSWORD: readFileSync(passwordFile, 'utf8') });
  }
  if (!existsSync(key) || !existsSync(passwordFile)) throw new Error('Restore both files in .signing before signing an update.');
  mkdirSync(join(root, 'dist'), { recursive: true });
  run([signer, 'sign', '--ks', key, '--ks-pass', `file:${passwordFile}`, '--out', output, build]);
  run([signer, 'verify', '--verbose', output]);

  const manifest = Bun.spawnSync([join(tools, 'aapt'), 'dump', 'badging', output], { env });
  const header = manifest.stdout.toString().split('\n')[0];
  if (!manifest.success || !header.includes(`versionCode='${info.code}'`) || !header.includes(`-${info.label}'`)) {
    throw new Error('The packaged Android version does not match this build. Check Expo prebuild.');
  }
  console.log(`Android ARM64: ${output} (${info.label}, ${info.code})`);
  return output;
}
