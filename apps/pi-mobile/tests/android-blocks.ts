import { strict as assert } from 'node:assert';
import { adb, app, bounds, captureScreen, demo, find, onlyDemoHome, screen, swipe, tap, waitFor } from './android-device';

type Area = ReturnType<typeof bounds>;

const composer = 'Message #Scroll Lab';
const description = 'A long description with wrapping text';
const table = `| Platform | Notes | Status | Owner |\n|---|---|---|---|\n| Android | ${description} | Verified | Dev |`;
const line = 'START ' + 'M'.repeat(28) + ' '.repeat(46) + 'END';
const code = ['```text', line, 'second line', 'third line', '```'].join('\n');
const fixture = ['## Block controls', ...Array(52).fill('Earlier text.'), table, code].join('\n\n');

onlyDemoHome();
shareToLab(fixture);
tap(waitFor('Expand message'), 'Expand message');
tap(waitFor('Jump to latest'), 'Jump to latest');
const inline = waitFor('Copy code');
assertWrap(inline, 'code', false);
assertWrap(inline, 'table', true);
checkHorizontalCode(inline);
const before = screen();
const column = bounds(find(before, 'Notes'), 'Notes');
swipeLeft(bounds(find(before, description), 'notes cell'));
const moved = screen();
assert(!find(moved, 'Message actions'), 'The message menu stole a table drag.');
assert(bounds(find(moved, 'Notes'), 'Notes').left < column.left, 'The table did not scroll left.');
console.log('Horizontal drags moved both blocks in an expanded message without opening Message actions.');

const single = codeBounds(moved);
tap(moved, 'Wrap code');
const wrapped = screen();
assertWrap(wrapped, 'code', true);
assert(height(codeBounds(wrapped)) > height(single), 'The long code line did not wrap.');
const original = bounds(find(wrapped, 'Open code full screen'), 'inline code button');
tap(wrapped, 'Open code full screen');
const codeScreen = waitFor('Exit full screen');
assertWrap(codeScreen, 'code', true);
assert(!find(codeScreen, composer));
tap(codeScreen, 'Wrap code');
const wide = screen();
assertWrap(wide, 'code', false);
const full = codeBounds(wide);
assert(full.right - full.left > single.right - single.left, 'Code did not use the full width.');
checkHorizontalCode(wide);
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
const back = waitFor(composer);
assertWrap(back, 'code', true);
assertSamePlace(original, bounds(find(back, 'Open code full screen'), 'inline code button'));
console.log('Code wrap, full width, horizontal drag and Android Back passed.');

const notes = bounds(find(back, description), 'wrapped cell');
tap(back, 'Wrap table');
const noWrap = screen();
assertWrap(noWrap, 'table', false);
assert(height(bounds(find(noWrap, description), 'natural width cell')) < height(notes), 'Cell did not unwrap.');
const tableButton = bounds(find(noWrap, 'Open table full screen'), 'inline table button');
tap(noWrap, 'Open table full screen');
const tableScreen = waitFor('Exit full screen');
assertWrap(tableScreen, 'table', false);
const flat = bounds(find(tableScreen, description), 'full width cell');
tap(tableScreen, 'Wrap table');
const fitted = screen();
assertWrap(fitted, 'table', true);
assert(height(bounds(find(fitted, description), 'wrapped full screen cell')) > height(flat));
tap(fitted, 'Exit full screen');
const returned = waitFor(composer);
assertWrap(returned, 'table', false);
assertSamePlace(tableButton, bounds(find(returned, 'Open table full screen'), 'inline table button'));
tap(returned, 'Go back');
waitFor(demo);
console.log('Table wrapping, full screen and independent inline state passed.');

// A long code block has a separate inline length limit. Full screen must not inherit it.
shareToLab(['```text', ...Array.from({ length: 65 }, (_, i) => `line ${i + 1}`), '```'].join('\n'));
const clipped = waitFor('Expand code');
tap(clipped, 'Open code full screen');
const tall = waitFor('Exit full screen');
const body = tall.find(node => node.includes('text="line 1&#10;'));
assert(body?.includes('line 65'), 'Full screen kept the inline preview cutoff.');
const bodyBounds = bounds(body, 'full code');
const toolbar = bounds(find(tall, 'Exit full screen'), 'full screen control');
const pixels = captureScreen();
swipe(bodyBounds, 0.82, 0.2, 350);
const scrolled = screen();
assertSamePlace(toolbar, bounds(find(scrolled, 'Exit full screen'), 'full screen control'));
assertPixelsMoved(bodyBounds, pixels);
tap(scrolled, 'Exit full screen');
const originalPreview = waitFor('Expand code');
tap(originalPreview, 'Go back');
waitFor(demo);
console.log('The viewer scrolls through the full code without expanding the original preview.');

function shareToLab(text: string) {
  // Only constant fixtures from this file are passed to the emulator shell.
  assert(!text.includes("'"));
  adb('shell', `am start -W -a android.intent.action.SEND -t text/plain -p ${app} --es android.intent.extra.TEXT '${text}'`);
  const share = waitFor('Add to a draft');
  assert(share.some(node => node.includes('@demo') && node.includes('https://demo.invalid')));
  tap(share, 'Scroll Lab');
  const editor = waitFor(composer);
  assert(find(editor, composer)?.includes(text.split('\n')[0]), 'Expected the fixture in the demo composer.');
  tap(editor, 'Send message');
}

function assertWrap(nodes: string[], kind: string, enabled: boolean) {
  assert(find(nodes, `Wrap ${kind}`)?.includes(`checked="${enabled}"`), `Expected ${kind} wrap ${enabled}.`);
}

function height(area: Area): number { return area.bottom - area.top; }
function codeBounds(nodes: string[]) {
  return bounds(nodes.find(node => node.includes('text="START ')), 'wide code');
}
function assertSamePlace(before: Area, after: Area) {
  assert(Math.abs(before.top - after.top) < height(before) / 4, `Position changed: ${before.top} → ${after.top}`);
}

function checkHorizontalCode(nodes: string[]) {
  const area = codeBounds(nodes);
  const before = captureScreen();
  swipeLeft(area);
  const moved = screen();
  assert(!find(moved, 'Message actions'), 'The message hold gesture intercepted a horizontal code drag.');
  assertSamePlace(area, codeBounds(moved));
  assertPixelsMoved(area, before);
}

function assertPixelsMoved(area: Area, before: ReturnType<typeof captureScreen>) {
  // A Text node exposes even its clipped text to UIAutomator. Check visible glyphs instead.
  const after = captureScreen();
  let changed = 0;
  for (let x = area.left + 5; x < area.right - 5; x += 2) {
    for (let y = area.top; y < (area.top + area.bottom) / 2; y += 2) {
      if (Math.abs(before.brightness(x, y) - after.brightness(x, y)) > 45) changed++;
    }
  }
  assert(changed > 100, `Drag moved too few visible pixels: ${changed}`);
}

function swipeLeft(area: Area) {
  const width = area.right - area.left;
  const y = String(Math.round((area.top + area.bottom) / 2));
  // The duration includes Android's long-press timeout. A quick fling alone can beat the row responder.
  adb('shell', 'input', 'draganddrop', String(Math.round(area.left + width * 0.87)), y,
    String(Math.round(area.left + width * 0.13)), y, '1200');
}
