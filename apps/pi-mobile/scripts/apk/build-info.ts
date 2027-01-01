import { resolve } from 'node:path';

export const root = resolve(import.meta.dir, '../..');

export function revision() {
  const head = Bun.spawnSync(['git', 'rev-parse', '--verify', 'HEAD'], { cwd: root });
  if (!head.success) return 'local';
  const status = Bun.spawnSync(['git', 'status', '--porcelain', '--untracked-files=normal'], { cwd: root });
  if (!status.success) throw new Error('Could not check the working tree. Run git status.');
  const sha = head.stdout.toString().trim().slice(0, 7);
  return status.stdout.length ? `${sha}-dirty` : sha;
}

export function requireCleanRevision(current: string, expected?: string) {
  if (!/^[a-f0-9]{7}$/.test(current) || (expected && current !== expected)) {
    throw new Error('Distribution requires an unchanged, clean Git checkout. Check git status or use bun run apk locally.');
  }
  return current;
}

export function buildInfo(commit: string, now = new Date()) {
  const two = (part: number) => String(part).padStart(2, '0');
  const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  const time = `${two(now.getHours())}${two(now.getMinutes())}`;
  return { label: `${day}-${time}-${commit}`, code: Math.floor(now.getTime() / 1000) };
}
