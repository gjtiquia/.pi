import { strict as assert } from 'node:assert';
import {
  adb, app, appPid, assertAboveKeyboard, bounds, demo, explore, find, launchDemo, screen, swipe, tap, waitFor,
} from './android-device';

// This test resets the offline demo.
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
  assertAboveKeyboard(editing, [composer, 'Send message']);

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
    swipe(bounds(scroll, 'Settings scroll area'), 0.8, 0.2);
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
