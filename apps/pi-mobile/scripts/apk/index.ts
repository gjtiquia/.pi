import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';

// Expo's stock release template signs with the public debug key. Never distribute that artifact as a personal client.
const root = resolve(import.meta.dir, '../..');
const android = join(root, 'android');
const sdk = process.env.ANDROID_HOME;
const jdk = process.env.JAVA_HOME;
if (!sdk || !jdk) throw new Error('Set ANDROID_HOME and JAVA_HOME (JDK 17). See README.md.');
const signer = join(sdk, 'build-tools', '36.0.0', 'apksigner');
const signing = join(root, '.signing');
const key = join(signing, 'pi-mobile.p12');
const passwordFile = join(signing, 'password');
const output = join(root, 'dist', 'pi-mobile.apk');
const build = join(android, 'app/build/outputs/apk/release/app-release.apk');
const env = { ...process.env, PATH: `${jdk}/bin:${process.env.PATH}`, NODE_ENV: 'production' };

function run(cmd: string[], cwd = root, extraEnv: Record<string, string> = {}) {
  const result = Bun.spawnSync({ cmd, cwd, env: { ...env, ...extraEnv }, stdout: 'inherit', stderr: 'inherit' });
  if (!result.success) throw new Error(`${cmd[0]} failed with exit code ${result.exitCode}`);
}

run(['bun', 'run', 'check']);
run(['bunx', 'expo', 'prebuild', '-p', 'android', '--no-install']);
run(['./gradlew', ':app:assembleRelease', ':pi-background:testDebugUnitTest', '--max-workers=4',
  '-PreactNativeArchitectures=arm64-v8a'], android);

mkdirSync(signing, { recursive: true, mode: 0o700 });
if (!existsSync(passwordFile) && !existsSync(key)) {
  writeFileSync(passwordFile, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  run(['keytool', '-genkeypair', '-keystore', key, '-alias', 'mobile', '-keyalg', 'RSA', '-keysize', '3072',
    '-storetype', 'PKCS12', '-validity', '10000', '-dname', 'CN=Pi Mobile', '-storepass:env', 'SIGN_PASSWORD'],
    root, { SIGN_PASSWORD: readFileSync(passwordFile, 'utf8') });
}
if (!existsSync(key) || !existsSync(passwordFile)) throw new Error('Restore both files in .signing before signing an update.');
mkdirSync(join(root, 'dist'), { recursive: true });
run([signer, 'sign', '--ks', key, '--ks-pass', `file:${passwordFile}`, '--out', output, build]);
run([signer, 'verify', '--verbose', output]);
console.log(`Android ARM64: ${output}`);
