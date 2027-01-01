import { strict as assert } from 'node:assert';

// Never pick a device implicitly or enter a real workspace.
const serial = process.env.ANDROID_SERIAL;
if (!serial || !/^emulator-\d+$/.test(serial)) throw new Error('Set ANDROID_SERIAL to a disposable emulator, not a phone.');
export const app = 'tech.onetoten.pimobile';
export const demo = 'Switch workspace, Field Notes, Demo workspace, Demo mode';
export const explore = 'Explore the offline demo';

export function launchDemo() {
  adb('shell', 'am', 'start', '-W', '-n', `${app}/.MainActivity`);
  const first = waitFor([demo, explore]);
  if (!find(first, demo)) {
    assert(find(first, 'Server address') && !find(first, 'Back'), 'Start from a disposable login or the offline demo Home.');
    tap(first, explore);
  }
  const home = find(first, demo) ? first : waitFor(demo);
  assert(find(home, demo)?.includes(`content-desc="${demo}"`) && find(home, 'Settings'), 'Refusing to operate outside demo Home.');
  return home;
}

export function appPid() {
  const result = adb('shell', `pidof ${app} || true`).trim();
  assert(/^\d+$/.test(result), 'Pi Mobile process disappeared during database close. Check adb logcat -b crash.');
  return result;
}

export function waitFor(expected: string | string[], expectedPid?: string) {
  const labels = Array.isArray(expected) ? expected : [expected];
  return waitUntil(labels.join(' or '), nodes => {
    if (expectedPid) assert.equal(appPid(), expectedPid, 'The Pi Mobile process restarted while resetting the demo.');
    return labels.some(label => find(nodes, label));
  });
}

export function waitUntil(description: string, ready: (nodes: string[]) => boolean) {
  const deadline = Date.now() + 12_000;
  do {
    const nodes = screen();
    if (ready(nodes)) return nodes;
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}. Check the emulator screen and adb logcat -b crash.`);
}

export function screen() {
  const xml = adb('exec-out', 'uiautomator', 'dump', '/dev/tty');
  return (xml.match(/<node [^>]+>/g) ?? []).filter(node => node.includes(`package="${app}"`));
}

export function find(nodes: string[], label: string) {
  return nodes.find(node => node.includes(`content-desc="${label}"`) || node.includes(`text="${label}"`));
}

export function bounds(node: string | undefined, label: string) {
  const match = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  assert(match, `Missing bounds for ${label}.`);
  const [, left, top, right, bottom] = match.map(Number);
  assert(left < right && top < bottom, `Empty bounds for ${label}.`);
  return { left, top, right, bottom };
}

export function tap(nodes: string[], label: string) {
  const { left, right, top, bottom } = bounds(find(nodes, label), label);
  adb('shell', 'input', 'tap', String(Math.round((left + right) / 2)), String(Math.round((top + bottom) / 2)));
}

export function adb(...args: string[]) {
  const result = Bun.spawnSync(['adb', '-s', serial!, ...args], { timeout: 30_000 });
  if (!result.success) throw new Error(`adb ${args[0]} failed. Check adb devices.`);
  return result.stdout.toString();
}

export function swipe(area: ReturnType<typeof bounds>, from: number, to: number, durationMs = 350) {
  const x = String(Math.round((area.left + area.right) / 2));
  const y = (fraction: number) => String(Math.round(area.top + fraction * (area.bottom - area.top)));
  adb('shell', 'input', 'swipe', x, y(from), x, y(to), String(durationMs));
}

export function keyboardTop() {
  // UIAutomator can report a tappable node even when the keyboard covers it. Compare screen pixels.
  const keyboard = adb('shell', 'dumpsys', 'window', 'displays').split('\n').find(line =>
    /\b(?:type|mType)=ime\b/.test(line) && /\b(?:visible|mVisible)=true\b/.test(line));
  const frame = keyboard?.match(/\b(?:frame|mFrame)=\[\d+,(\d+)\]\[\d+,(\d+)\]/);
  if (frame && Number(frame[1]) < Number(frame[2])) return Number(frame[1]);
}

export function assertAboveKeyboard(nodes: string[], labels: string[]) {
  const top = keyboardTop();
  assert(top !== undefined, 'No visible IME inset. Enable a docked on-screen keyboard on the emulator.');
  for (const label of labels) {
    const { bottom } = bounds(find(nodes, label), label);
    assert(bottom <= top, `${label} overlaps the keyboard: bottom ${bottom}px, keyboard starts at ${top}px.`);
  }
}
