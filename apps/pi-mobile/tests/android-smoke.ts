import { strict as assert } from 'node:assert';

// This test resets the offline demo. Never pick a device implicitly or enter a real workspace.
const serial = process.env.ANDROID_SERIAL;
if (!serial || !/^emulator-\d+$/.test(serial)) throw new Error('Set ANDROID_SERIAL to a disposable emulator, not a phone.');
const app = 'tech.onetoten.pimobile';
const demo = 'Switch workspace, Field Notes, Demo workspace, Demo mode';
const explore = 'Explore the offline demo';
const composer = 'Message #General';
const marker = `Draft${Date.now()}`;

const channel = openGeneral(launchDemo());
const interrupted = find(channel, composer)?.match(/text="Draft\d+"/);
assert(interrupted || find(channel, 'Send message')?.includes('enabled="false"'), 'Unexpected existing draft in General.');
tap(channel, composer);
// An interrupted keyboard regression leaves its draft behind on the next install.
if (interrupted) adb('shell', 'input', 'keycombination', 'KEYCODE_CTRL_LEFT', 'KEYCODE_A');
adb('shell', 'input', 'text', marker);
assert(find(screen(), composer)?.includes(`text="${marker}"`), 'Expected the draft in the demo composer.');

adb('shell', 'am', 'force-stop', app);
const reopened = openGeneral(launchDemo());
assert(find(reopened, composer)?.includes(`text="${marker}"`), 'Draft did not survive a cold launch.');
sendWithKeyboardOpen(reopened);
console.log('Cold launch, draft restoration and sending above the keyboard passed.');

const results = searchDevice(waitFor(demo), marker);
assert(hasMessage(results, marker), 'Expected a local FTS result, not just the search field.');
tap(results, 'Close');
resetAndReopenDemo(waitFor(demo));
console.log('Local search, closing SQLite and reopening a fresh demo without a process restart passed.');

function sendWithKeyboardOpen(channel: string[]) {
  tap(channel, composer);
  const editing = screen();
  // UIAutomator can report a tappable node even when the keyboard covers it. Compare screen pixels.
  const keyboard = adb('shell', 'dumpsys', 'window', 'displays').split('\n').find(line =>
    /\b(?:type|mType)=ime\b/.test(line) && /\b(?:visible|mVisible)=true\b/.test(line));
  const frame = keyboard?.match(/\b(?:frame|mFrame)=\[\d+,(\d+)\]\[\d+,(\d+)\]/);
  assert(frame && Number(frame[1]) < Number(frame[2]), 'No visible IME inset. Enable a docked on-screen keyboard on the emulator.');
  const keyboardTop = Number(frame[1]);
  for (const label of [composer, 'Send message']) {
    const { bottom } = bounds(find(editing, label), label);
    assert(bottom <= keyboardTop, `${label} overlaps the keyboard: bottom ${bottom}px, keyboard starts at ${keyboardTop}px.`);
  }

  tap(editing, 'Send message');
  const sent = screen();
  assert(hasMessage(sent, marker), 'Tapping Send with the keyboard open did not put the message in the timeline.');
  assert(find(sent, 'Send message')?.includes('enabled="false"'), 'Send did not clear the draft.');
  tap(sent, 'Go back');
}

function resetAndReopenDemo(home: string[]) {
  const pid = appPid();
  tap(home, 'Settings');
  let settings = waitFor('Settings');
  for (let i = 0; i < 4 && !find(settings, 'Remove demo'); i++) {
    const scroll = settings.find(node => node.includes('scrollable="true"'));
    const { left, right, top, bottom } = bounds(scroll, 'Settings scroll area');
    const x = String(Math.round((left + right) / 2));
    const inset = Math.round((bottom - top) / 5);
    adb('shell', 'input', 'swipe', x, String(bottom - inset), x, String(top + inset), '350');
    settings = screen();
  }
  assert(find(settings, '@demo') && find(settings, 'https://demo.invalid'), 'Refusing to remove a non-demo account.');
  tap(settings, 'Remove demo');
  const dialog = waitFor('Remove this account?');
  assert(dialog.some(node => node.includes(' and 0 outbox messages ')), 'Refusing to remove a demo with pending messages.');
  tap(dialog, 'REMOVE');

  // This must be an in-process close. Relaunching the activity here would hide a native SQLite abort.
  const login = waitFor(explore, pid);
  tap(login, explore);
  const fresh = openGeneral(waitFor(demo, pid));
  assert(!find(fresh, marker), 'Old message survived demo removal.');
  tap(fresh, 'Go back');
  const results = searchDevice(waitFor(demo, pid), marker);
  assert(find(results, 'No downloaded messages match.'), 'The new demo still contains the old search result.');
  tap(results, 'Close');
  waitFor(demo, pid);
}

function hasMessage(nodes: string[], text: string) {
  return nodes.some(node => node.includes(`text="${text}"`) && node.includes('class="android.widget.TextView"'));
}

function searchDevice(home: string[], query: string) {
  tap(home, 'Search messages');
  waitFor('Search for words or phrases');
  adb('shell', 'input', 'text', query);
  return waitFor('On this device');
}

function openGeneral(home: string[]) {
  assert(find(home, demo), 'Refusing to operate outside demo Home.');
  tap(home, 'General');
  const channel = waitFor(composer);
  assert(channel.some(node => node.includes('This sample workspace is entirely on your device.')));
  return channel;
}

function launchDemo() {
  adb('shell', 'am', 'start', '-W', '-n', `${app}/.MainActivity`);
  const first = waitFor([demo, explore]);
  if (find(first, demo)) return first;
  tap(first, explore);
  return waitFor(demo);
}

function appPid() {
  const result = adb('shell', `pidof ${app} || true`).trim();
  assert(/^\d+$/.test(result), 'Pi Mobile process disappeared during database close. Check adb logcat -b crash.');
  return result;
}

function waitFor(expected: string | string[], expectedPid?: string) {
  const labels = Array.isArray(expected) ? expected : [expected];
  const deadline = Date.now() + 12_000;
  do {
    const nodes = screen();
    if (expectedPid) assert.equal(appPid(), expectedPid, 'The Pi Mobile process restarted while resetting the demo.');
    if (labels.some(label => find(nodes, label))) return nodes;
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${labels.join(' or ')}. Check the emulator screen and adb logcat -b crash.`);
}

function screen() {
  const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
  return (xml.match(/<node [^>]+>/g) ?? []).filter(node => node.includes(`package="${app}"`));
}

function find(nodes: string[], label: string) {
  return nodes.find(node => node.includes(`content-desc="${label}"`) || node.includes(`text="${label}"`));
}

function bounds(node: string | undefined, label: string) {
  const match = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  assert(match, `Missing bounds for ${label}.`);
  const [, left, top, right, bottom] = match.map(Number);
  assert(left < right && top < bottom, `Empty bounds for ${label}.`);
  return { left, top, right, bottom };
}

function tap(nodes: string[], label: string) {
  const { left, right, top, bottom } = bounds(find(nodes, label), label);
  adb('shell', 'input', 'tap', String(Math.round((left + right) / 2)), String(Math.round((top + bottom) / 2)));
}

function adb(...args: string[]) {
  const result = Bun.spawnSync(['adb', '-s', serial!, ...args], { timeout: 30_000 });
  if (!result.success) throw new Error(`adb ${args[0]} failed. Check adb devices.`);
  return result.stdout.toString();
}
