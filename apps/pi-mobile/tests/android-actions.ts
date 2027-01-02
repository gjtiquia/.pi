import { strict as assert } from 'node:assert';
import { adb, bounds, captureScreen, demo, find, keyboardTop, launchDemo, screen, swipe, tap, waitFor, waitUntil } from './android-device';

const composer = 'Message #General';
const welcome = 'Welcome to Field Notes.';
const reminder = '@demo The release checklist';
const home = launchDemo();
assert(find(home, demo));
tap(home, 'General');
const channel = waitFor(composer);
const first = paragraph(channel, welcome);
const second = paragraph(channel, reminder);
const before = edgeContrast(first, second);
assert(before.every(value => value < 3), 'Expected the two resting posts to have the same background.');

// The finger is already up when the sheet opens. A press-only effect would have disappeared.
swipe(first, 0.5, 0.5, 750);
const actions = waitFor('Message actions');
assert(find(actions, 'Unpin message') && find(actions, 'Copy message text'), 'Expected actions for the pinned first post.');
assert(edgeContrast(first, second).every(value => value >= 12), 'Expected a persistent highlight across both edges of the held post.');
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
const dismissed = waitFor(composer);
assert(edgeContrast(first, second).every(value => value < 3), 'Dismissal left a highlight behind.');

// Opening from a resized viewport should still leave the selected message visible after the IME closes.
tap(dismissed, composer);
const typing = waitUntil('software keyboard', nodes => !!find(nodes, composer) && keyboardTop() !== undefined);
swipe(paragraph(typing, reminder), 0.5, 0.5, 750);
const menu = waitFor('Message actions');
assert(find(menu, 'Pin to channel'), 'Expected the unpinned second post.');
assert(bounds(find(menu, 'Message actions'), 'Menu title').top < second.top);
assert(edgeContrast(first, second).every(value => value >= 12), 'The menu covered the selected message.');

tap(menu, 'Select text');
const source = waitFor('Close select text');
swipe(paragraph(source, reminder), 0.5, 0.5, 750);
const selected = screen();
assert(selected.some(node => node.includes(`text="${reminder}`) && node.includes('focused="true"')),
  'The native text view did not receive selection focus.');
assert(adb('shell', 'dumpsys', 'window', 'windows').includes('ty=APPLICATION_ABOVE_SUB_PANEL'),
  'Expected Android’s native text selection toolbar.');
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
tap(waitFor('Close select text'), 'Close select text');
const restored = waitFor(composer);
assert(edgeContrast(first, second).every(value => value < 3));

const more = restored.find(node => node.includes('content-desc="Actions for Product'));
const label = more?.match(/content-desc="([^"]+)"/)?.[1];
assert(label, 'Missing accessible message actions button.');
tap(restored, label);
tap(waitFor('Close message actions'), 'Close message actions');
tap(waitFor(composer), 'Go back');
waitFor(demo);
console.log('Hold, row highlight, dismissal, native selection and the actions button passed.');

function paragraph(nodes: string[], prefix: string) {
  return bounds(nodes.find(node => node.includes(`text="${prefix}`)), prefix);
}

// Compare bare horizontal padding, not text, avatars or a hard-coded light/dark palette.
function edgeContrast(a: ReturnType<typeof bounds>, b: ReturnType<typeof bounds>) {
  const { width, brightness } = captureScreen();
  return [width * 0.01, width * 0.99].map(x => Math.abs(
    brightness(x, (a.top + a.bottom) / 2) - brightness(x, (b.top + b.bottom) / 2),
  ));
}
