import { strict as assert } from 'node:assert';
import {
  adb, app, assertAboveKeyboard, bounds, demo, find, keyboardTop, launchDemo, screen, swipe, tap, waitFor, waitUntil,
} from './android-device';

const composer = 'Message #Scroll Lab';
const reportEnd = 'End of report';
const draft = 'ScrollLabDraft'.repeat(7);

const first = openScrollLab(onlyDemoHome());
tap(first, 'rocket, 1 reaction');
const grown = waitUntil('the report to grow', nodes => nodes.some(node => node.includes('text="Update paragraph 12.')));
assertLatest(grown, reportEnd, composer);
tap(grown, 'rocket, 2 reactions');
const shrunk = waitFor('rocket, 1 reaction');
assert(!shrunk.some(node => node.includes('text="Update paragraph')));
assertLatest(shrunk, reportEnd, composer);
console.log('First open, growing and shrinking the same tall post all stay at the bottom.');

const dismissed = checkKeyboardScrolling(shrunk);
console.log('The latest report stays above the keyboard and growing composer. Swiping preserves focus and the draft.');

// Leave from real history, not just a few pixels away from the bottom.
const history = scrollToThread(dismissed);
tap(history.nodes, 'Go back');
const reopened = openScrollLab(waitFor(demo));
console.log('Reopening Scroll Lab starts at the latest post, not the previous reading position.');

const parent = scrollToThread(reopened);
tap(parent.nodes, parent.label);
const thread = waitFor('Thread latest');
assertLatest(thread, 'Thread latest', 'Thread reply');
tap(thread, 'Go back');
const returned = waitFor(composer);
const restored = bounds(find(returned, parent.label), parent.label);
assert(Math.abs(restored.top - parent.button.top) < (parent.button.bottom - parent.button.top) / 4,
  `Thread return moved the parent from ${parent.button.top} to ${restored.top}.`);
console.log('Thread opens at its latest reply and Back preserves the channel reading position.');
const away = checkWhileReading(returned, parent.label);
const oldest = reachOldest(away);
tap(oldest, 'Jump to latest · 1 new');
const latest = waitFor('Incoming 1');
assertLatest(latest, 'Incoming 1', composer);
tap(latest, 'eyes, 1 reaction');
const second = waitFor('Incoming 2');
assertLatest(second, 'Incoming 2', composer);
assert(!second.some(node => node.includes('Jump to latest')));
console.log('History auto-paged through 150 entries. Latest resumed following incoming posts.');

tap(second, 'Go back');
tap(waitFor(demo), 'Search messages');
waitFor('Search for words or phrases');
adb('shell', 'input', 'text', 'Entry%s004');
const search = waitFor('On this device');
tap(search.filter(node => node.includes('class="android.widget.TextView"')), 'Entry 004');
const linked = waitUntil('a deep search hit in the timeline', nodes => !!find(nodes, composer) && !!find(nodes, 'Entry 004'));
const result = bounds(find(linked, 'Entry 004'), 'Entry 004');
const viewport = scrollArea(linked);
assert(result.top >= viewport.top && result.bottom <= viewport.bottom, 'Search target is clipped.');
tap(linked, 'Go back');
waitFor(demo);
console.log('Search reached a message outside the initial window.');

checkInlineMessage();
console.log('One tap expanded Markdown inline through a live edit. Both collapse controls preserved position.');

function checkInlineMessage() {
  // Share a fixed fixture into the guarded demo instead of typing thousands of keys or bypassing the UI.
  const heading = 'Start of message';
  function assertTable(nodes: string[]) {
    assert(find(nodes, heading), 'Expected a formatted heading without literal Markdown markers.');
    const first = bounds(find(nodes, 'Rendering'), 'first column');
    const second = bounds(find(nodes, 'Passed'), 'second column');
    assert(first.right <= second.left && first.top === second.top, 'Expected two cells on the same table row.');
  }
  const body = Array.from({ length: 53 }, (_, i) =>
    `Paragraph ${i + 1}. This is a long message with **formatting** and a clear spot to keep reading.`);
  const table = '| Check | Status |\n| --- | --- |\n| Rendering | **Passed** |';
  const text = [`## ${heading}`, table, ...body, '**Final paragraph**'].join('\n\n');
  adb('shell', `am start -W -a android.intent.action.SEND -t text/plain -p ${app} --es android.intent.extra.TEXT '${text}'`);
  const share = waitFor('Add to a draft');
  assert(share.some(node => node.includes('@demo') && node.includes('https://demo.invalid')));
  tap(share, 'Scroll Lab');
  const editor = waitFor(composer);
  assert(find(editor, composer)?.includes(heading), 'Shared content is missing from the demo draft.');
  tap(editor, 'Send message');
  const preview = waitFor('Expand message');
  assertTable(preview);
  const start = bounds(find(preview, 'Expand message'), 'Expand message');
  tap(preview, 'Expand message');
  const expanded = waitFor('Collapse message');
  assertTable(expanded);
  assert(!find(expanded, 'Next page') && !find(expanded, 'Previous page'));
  assert(find(expanded, heading) && find(expanded, 'Copy message'), 'Expansion jumped past the formatted heading.');
  tap(expanded, 'Collapse message');
  const collapsed = waitFor('Expand message');
  const again = bounds(find(collapsed, 'Expand message'), 'Expand message');
  assert(Math.abs(again.top - start.top) < (start.bottom - start.top) / 4, 'The preview moved after collapsing.');

  tap(collapsed, 'Expand message');
  // The previous post's rocket reaction edits the newest message without changing its ID.
  const reading = waitFor('Collapse message');
  const original = bounds(find(reading, heading), heading);
  tap(reading, 'rocket, 1 reaction');
  const edited = waitFor('rocket, 2 reactions');
  const current = bounds(find(edited, heading), heading);
  assert(Math.abs(original.top - current.top) < (original.bottom - original.top) / 4, 'Live edit moved the heading.');
  assert(find(edited, 'Collapse message'), 'Live edit collapsed the message.');

  let rows = edited;
  let reachedFinal = false;
  for (let i = 0; i < 15; i++) {
    swipe(scrollArea(rows), 0.8, 0.2, 430);
    rows = screen();
    assert(!find(rows, 'Next page') && !find(rows, 'Previous page'));
    if (find(rows, 'Final paragraph')) reachedFinal = true;
    // The footer can enter the viewport a few pixels before the post's reactions.
    if (find(rows, reportEnd) && find(rows, 'Collapse message') && !find(rows, 'Jump to latest')) break;
  }
  assert(reachedFinal && find(rows, reportEnd), 'Continuous scrolling did not reach the final paragraph and live update.');
  assert(!find(rows, 'Jump to latest'), 'Did not reach the bottom before collapsing.');
  const footer = bounds(find(rows, 'Collapse message'), 'Collapse message');
  tap(rows, 'Collapse message');
  const end = waitFor('Expand message');
  const previewFooter = bounds(find(end, 'Expand message'), 'Expand message');
  assert(Math.abs(footer.bottom - previewFooter.bottom) < (footer.bottom - footer.top) / 4, 'The bottom control moved.');
  assert(!find(end, 'Jump to latest'), 'Bottom collapse lost the latest position.');
  tap(end, 'Go back');
  waitFor(demo);
}

function onlyDemoHome() {
  const home = launchDemo();
  tap(home, demo);
  const panel = waitFor('Teams');
  const start = panel.findIndex(node => node.includes('text="Accounts"'));
  const end = panel.findIndex(node => node.includes('text="Teams"'));
  const accounts = panel.slice(start, end);
  const buttons = accounts.filter(node => node.includes(' clickable="true"'));
  assert(start >= 0 && end > start && buttons.length === 2 && find(accounts, 'Add server') && find(accounts, 'Demo workspace'),
    'Use a disposable emulator with only the offline demo account.');
  tap(panel, 'Close');
  return waitFor(demo);
}

function openScrollLab(home: string[]) {
  assert(find(home, demo), 'Refusing to operate outside demo Home.');
  for (let i = 0; i < 4 && !find(home, 'Scroll Lab'); i++) {
    swipe(scrollArea(home), 0.8, 0.2);
    home = screen();
  }
  tap(home, 'Scroll Lab');
  const nodes = waitFor(reportEnd);
  assertLatest(nodes, reportEnd, composer);
  return nodes;
}

function scrollArea(nodes: string[]) {
  return bounds(nodes.find(node => node.includes('class="android.widget.ScrollView"') && node.includes('scrollable="true"')), 'scroll area');
}

function assertLatest(nodes: string[], marker: string, input: string) {
  const list = scrollArea(nodes);
  // A pressable row can repeat its text as a content description, but its bounds include the reaction chips.
  const text = bounds(nodes.find(node => node.includes(`text="${marker}"`)), marker);
  const field = bounds(find(nodes, input), input);
  assert(list.top <= text.top && text.bottom <= list.bottom && list.bottom <= field.top && field.top - list.bottom < field.bottom - field.top,
    `${marker} must be inside the timeline immediately above ${input}.`);
  // The last row ends with two reaction chips. Measure the trailing gap in chip heights, not device pixels.
  for (const emoji of ['eyes', 'rocket']) {
    const chips = nodes.filter(node => node.includes(`content-desc="${emoji}, `)).map(node => bounds(node, emoji));
    assert(chips.some(chip => {
      const height = chip.bottom - chip.top;
      return text.bottom <= chip.top && chip.top - text.bottom < height && chip.bottom <= list.bottom && list.bottom - chip.bottom < height;
    }), `Expected ${emoji} below ${marker} at the bottom of the timeline.`);
  }
}

function checkKeyboardScrolling(channel: string[]) {
  const interrupted = find(channel, composer)?.includes(`text="${draft}"`);
  assert(interrupted || find(channel, 'Send message')?.includes('enabled="false"'), 'Unexpected draft in Scroll Lab.');
  tap(channel, composer);
  if (interrupted) clearTestDraft();
  const editing = waitUntil('a docked keyboard', nodes => !!find(nodes, composer) && keyboardTop() !== undefined);
  assertAboveKeyboard(editing, [composer, 'Send message']);
  assertLatest(editing, reportEnd, composer);
  const single = bounds(find(editing, composer), composer);

  // Force line wrapping and verify it actually increased the field height on this device.
  adb('shell', 'input', 'text', draft);
  const wrapped = screen();
  assertEditing(wrapped);
  assertLatest(wrapped, reportEnd, composer);
  const multi = bounds(find(wrapped, composer), composer);
  assert(multi.bottom - multi.top > single.bottom - single.top, 'The test draft did not grow the composer.');

  const list = scrollArea(wrapped);
  const paragraphs = wrapped.flatMap(node => node.match(/text="(Report paragraph [^"]+)"/)?.[1] ?? []);
  const marker = paragraphs.find(label => {
    const { top } = bounds(find(wrapped, label), label);
    return top > list.top && top < (list.top + list.bottom) / 2;
  });
  assert(marker, 'Expected a report paragraph in the upper half of the timeline.');
  const before = bounds(find(wrapped, marker), marker);
  swipe(list, 0.25, 0.55, 500);
  const scrolled = screen();
  assertEditing(scrolled);
  const after = bounds(find(scrolled, marker), marker);
  assert(after.top > before.top, `Swiping toward history did not move ${marker} down the screen.`);

  assertAboveKeyboard(clearTestDraft(), [composer, 'Send message']);
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  return waitUntil('Back to dismiss the keyboard without leaving Scroll Lab', nodes => !!find(nodes, composer) && keyboardTop() === undefined);
}

function assertEditing(nodes: string[]) {
  const field = find(nodes, composer);
  assert(field?.includes('focused="true"') && field.includes(`text="${draft}"`), 'Lost focus or changed the draft.');
  assertAboveKeyboard(nodes, [composer, 'Send message']);
}

function clearTestDraft() {
  adb('shell', 'input', 'keycombination', 'KEYCODE_CTRL_LEFT', 'KEYCODE_A');
  adb('shell', 'input', 'keyevent', 'KEYCODE_DEL');
  return waitUntil('the test draft to clear', nodes => !!find(nodes, 'Send message')?.includes('enabled="false"'));
}

function checkWhileReading(nodes: string[], anchor: string) {
  const initial = bounds(find(nodes, anchor), anchor);
  const viewport = scrollArea(nodes);
  const stable = (current: string[]) => {
    const position = bounds(find(current, anchor), anchor);
    assert(Math.abs(position.top - initial.top) < (initial.bottom - initial.top) / 4,
      `Lost reading position: ${initial.top} → ${position.top}.`);
  };
  function react(current: string[], emoji: string) {
    const visible = current.filter(node => {
      if (!node.includes(`content-desc="${emoji}, `)) return false;
      const chip = bounds(node, emoji);
      return chip.top > viewport.top && chip.bottom < viewport.bottom;
    });
    // Use a fully visible chip near the bottom, not a clipped adjacent row.
    const label = visible[0]?.match(/content-desc="([^"]+)"/)?.[1];
    assert(label, `No visible ${emoji} reaction.`);
    tap(visible, label);
  }

  react(nodes, 'rocket');
  const grown = waitFor('rocket, 2 reactions');
  stable(grown);
  assert(find(grown, 'Jump to latest'), 'An edit should not count as a new message.');
  tap(grown, 'rocket, 2 reactions');
  const shrunk = waitUntil('the latest edit to shrink', rows => !find(rows, 'rocket, 2 reactions') && !!find(rows, anchor));
  stable(shrunk);
  react(shrunk, 'eyes');
  const incoming = waitFor('Jump to latest · 1 new');
  stable(incoming);
  assert(!find(incoming, 'Incoming 1'), 'New message interrupted reading.');
  console.log('Growing and shrinking the post below the viewport and a new arrival preserved the reader.');
  return incoming;
}

function reachOldest(nodes: string[]) {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (find(nodes, 'Entry 001')) return nodes;
    swipe(scrollArea(nodes), 0.1, 0.9, 90);
    nodes = screen();
  }
  throw new Error('Flinging through history did not automatically load Entry 001.');
}

function scrollToThread(nodes: string[]) {
  for (let i = 0; i < 20; i++) {
    const list = scrollArea(nodes);
    const label = nodes.find(node => node.includes('content-desc="Open thread, '))?.match(/content-desc="([^"]+)"/)?.[1];
    if (label) {
      const button = bounds(find(nodes, label), label);
      if (button.top > list.top && button.bottom < list.bottom) {
        assert(!find(nodes, reportEnd), 'Expected to be reading history, not the latest post.');
        return { nodes, label, button };
      }
    }
    swipe(list, 0.2, 0.65, 550);
    nodes = screen();
  }
  throw new Error('Could not reach the Scroll Lab thread in channel history.');
}
