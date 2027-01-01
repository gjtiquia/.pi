import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connectDrive } from './drive';

// The runner is a recorder. No remote config, APK, network or credentials are required.
const file = import.meta.path;
const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
const label = '20261102-0904-1234567';
const archive = `builds/pi-mobile-${label}.apk`;
const latest = 'pi-mobile-latest.apk';

function recorder(corrupt?: string) {
  const calls: string[][] = [];
  const publish = connectDrive('personal:apps/mobile', args => {
    calls.push(args);
    const path = args.at(-1)!;
    if (args[0] === 'listremotes') return 'personal:';
    if (args[0] === 'lsjson') return JSON.stringify({
      ID: path.endsWith(latest) ? 'current' : 'history',
      Hashes: { sha256: corrupt && path.endsWith(corrupt) ? 'mismatch' : digest },
    });
    return '';
  });
  return { publish, calls };
}

test('archives before updating latest, uploads only the signed file, and never asks for public sharing', () => {
  const { publish, calls } = recorder();
  expect(publish(file, label)).toEqual({ archive, url: 'https://drive.google.com/file/d/current/view' });
  expect(calls).toEqual([
    ['listremotes', '--type', 'drive', '--name', 'personal'],
    ['copyto', '--checksum', '--immutable', file, `personal:apps/mobile/${archive}`],
    ['lsjson', '--stat', '--hash', '--hash-type', 'sha256', `personal:apps/mobile/${archive}`],
    ['copyto', '--checksum', file, `personal:apps/mobile/${latest}`],
    ['lsjson', '--stat', '--hash', '--hash-type', 'sha256', `personal:apps/mobile/${latest}`],
  ]);
});

test('a mismatched archive cannot update latest; a mismatched latest cannot produce a download URL', () => {
  const failed = recorder(archive);
  expect(() => failed.publish(file, label)).toThrow(archive);
  expect(failed.calls.some(args => args.at(-1)?.endsWith(latest))).toBe(false);
  expect(() => recorder(latest).publish(file, label)).toThrow(latest);
});

test('no default destination, arbitrary command, local path, traversal, or non-Drive backend', () => {
  for (const target of [undefined, '', 'remote:', '/tmp', 'remote:../elsewhere', 'remote:foo;echo', '--config:folder']) {
    expect(() => connectDrive(target, () => { throw new Error('Unexpected command'); })).toThrow('remote:folder');
  }
  expect(() => connectDrive('personal:mobile', () => '')).toThrow('Google Drive remote not found');
});
