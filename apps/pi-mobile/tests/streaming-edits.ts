import { strict as assert } from 'node:assert';
import { bounds, captureScreen, swipe, tap, waitFor } from './android-device';

const activity = 'Activity complete: 60 edits';

export function checkStreamingEdits(thread: string[]) {
  const timeline = bounds(thread.find(node => node.includes('class="android.widget.ScrollView"') &&
    node.includes('scrollable="true"')), 'thread');
  const last = textBounds(thread, 'Thread latest');
  const rowHeight = last.top - textBounds(thread, 'Thread reply 063').top;
  // Leave a sliver of the editing reply visible. Its top edge should stay still as the body grows below it.
  swipe(timeline, 0.4, 0.4 + 0.65 * rowHeight / (timeline.bottom - timeline.top), 500);
  const partial = waitFor('Jump to latest');
  const moved = textBounds(partial, 'Thread latest');
  assert(moved.top > last.top && moved.top < timeline.bottom, 'Expected a partially visible latest reply.');
  watchLine(partial, 'rocket, 1 reaction', 'Thread reply 060');
  tap(waitFor('Jump to latest'), 'Jump to latest');
  waitFor(activity);

  swipe(timeline, 0.25, 0.5, 550);
  const above = waitFor('Jump to latest');
  const latest = above.find(node => node.includes(`text="${activity}"`));
  assert(!latest || bounds(latest, activity).top >= timeline.bottom, 'Expected activity below the viewport.');
  watchLine(above, 'rocket, 2 reactions', 'Thread reply 058');
  tap(waitFor('Jump to latest'), 'Jump to latest');
  waitFor('Thread latest');
}

function watchLine(nodes: string[], reaction: string, anchor: string) {
  const line = textBounds(nodes, anchor);
  const trigger = textBounds(nodes, 'Thread reply 059');
  const chip = nodes.find(node => {
    if (!node.includes(`content-desc="${reaction}"`)) return false;
    const box = bounds(node, reaction);
    return box.top >= trigger.bottom && box.top - trigger.bottom < trigger.bottom - trigger.top;
  });
  assert(chip, `Missing ${reaction} on the activity trigger.`);

  // UIAutomator waits for the app to become idle, hiding jumps that correct themselves a frame later.
  // Sample the bright/dark glyphs themselves throughout the 7.8-second burst, not just the final bounds.
  const baseline = captureScreen();
  const background = baseline.brightness(line.right - 2, line.top);
  const ink: [number, number][] = [];
  for (let y = line.top; y < line.bottom; y += 2) {
    for (let x = line.left; x < line.right; x += 2) {
      if (Math.abs(baseline.brightness(x, y) - background) > 125) ink.push([x, y]);
    }
  }
  assert(ink.length > 50, 'Expected a readable line of text.');
  tap([chip], reaction);
  const start = performance.now();
  let samples = 0;
  while (performance.now() - start < 8300) {
    const frame = captureScreen();
    const stable = ink.filter(([x, y]) => [-1, 0, 1].some(dy => Math.abs(frame.brightness(x, y + dy) - background) > 85));
    assert(stable.length > ink.length * 0.9, `${anchor} moved during edit burst at sample ${samples}.`);
    samples++;
  }
  assert(samples >= 15, 'Too few frames to verify scroll stability.');
  const after = waitFor('Jump to latest');
  assert(Math.abs(textBounds(after, anchor).top - line.top) <= 1, `${anchor} drifted after the edit burst.`);
  console.log(`${anchor} stayed in place across ${samples} screen samples during streaming.`);
}

function textBounds(nodes: string[], text: string) {
  return bounds(nodes.find(node => node.includes(`text="${text}"`)), text);
}
