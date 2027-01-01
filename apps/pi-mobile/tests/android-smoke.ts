import { strict as assert } from 'node:assert';

// Device-only checks for failures that SQLite fixtures and TypeScript cannot catch.
// Never choose a device implicitly or attempt to sign into a server.
const serial = process.env.ANDROID_SERIAL;
if (!serial || !/^emulator-\d+$/.test(serial)) throw new Error('Set ANDROID_SERIAL to a disposable emulator, not a phone.');
const app = 'tech.onetoten.pimobile';
const demo = 'Switch workspace, Field Notes, Demo workspace, Demo mode';
const composer = 'Message #General';
const marker = `Draft${Date.now()}`;

function adb(...args: string[]) {
  const result = Bun.spawnSync(['adb', '-s', serial!, ...args]);
  if (!result.success) throw new Error(`adb ${args[0]} failed. Check adb devices.`);
  return result.stdout.toString();
}

function screen() {
  const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
  return (xml.match(/<node [^>]+>/g) ?? []).filter(node => node.includes(`package="${app}"`));
}

function find(nodes: string[], label: string) {
  return nodes.find(node => node.includes(`content-desc="${label}"`) || node.includes(`text="${label}"`));
}

function tap(nodes: string[], label: string) {
  const node = find(nodes, label);
  const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  assert(bounds, `Cannot find ${label}. Start from sign-in or demo Home on an unlocked emulator.`);
  const [, x, y, right, bottom] = bounds.map(Number);
  adb('shell', 'input', 'tap', String(Math.round((x + right) / 2)), String(Math.round((y + bottom) / 2)));
}

function launch() {
  adb('shell', 'am', 'start', '-W', '-n', `${app}/.MainActivity`);
  return screen();
}

function openGeneral(home: string[]) {
  assert(find(home, demo), 'Refusing to operate outside demo Home.');
  tap(home, 'General');
  const channel = screen();
  assert(channel.some(node => node.includes('This sample workspace is entirely on your device.')));
  return channel;
}

let home = launch();
if (find(home, 'Explore the offline demo')) {
  tap(home, 'Explore the offline demo');
  home = screen();
}
const channel = openGeneral(home);
tap(channel, composer);
adb('shell', 'input', 'text', marker);
const editing = screen();
assert(find(editing, marker) && find(editing, 'Send message'), 'Expected draft and send control with keyboard open.');
adb('shell', 'am', 'force-stop', app);
const reopened = openGeneral(launch());
assert(find(reopened, marker), 'Draft did not survive a cold launch.');
tap(reopened, 'Send message');
assert(find(screen(), marker), 'Missing demo message.');
adb('shell', 'input', 'keyevent', 'BACK');
const refreshed = screen();
assert(find(refreshed, demo));
tap(refreshed, 'Search messages');
assert(find(screen(), 'Search for words or phrases'));
adb('shell', 'input', 'text', marker);
assert(screen().some(node => node.includes(marker) && !node.includes('EditText')), 'Expected a local FTS result.');
adb('shell', 'input', 'keyevent', 'BACK');
adb('shell', 'input', 'keyevent', 'BACK');
assert(find(screen(), demo));
console.log('Demo cold launch, draft, send and local search passed.');
