import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function rclone(args: string[]) {
  // Literal arguments only. Keep the authenticated remote in rclone's own config, never in a command string.
  const result = Bun.spawnSync(['rclone', ...args], { stdin: 'ignore' });
  if (!result.success) throw new Error(`rclone ${args[0]} failed (exit ${result.exitCode}). Check the remote and its permissions.`);
  return result.stdout.toString().trim();
}

export function connectDrive(destination: unknown, run = rclone) {
  const match = typeof destination === 'string' && /^([\w][\w.-]*):([\w-]+(?:\/[\w-]+)*)$/.exec(destination);
  if (!match) throw new Error('Set destination to remote:folder in distribution.local.json. Use simple folder names.');
  const remote = match[1];
  if (run(['listremotes', '--type', 'drive', '--name', remote]) !== `${remote}:`) {
    throw new Error('Google Drive remote not found. Check rclone listremotes and distribution.local.json.');
  }

  return function publishApk(file: string, label: string) {
    const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
    const archive = `builds/pi-mobile-${label}.apk`;
    copyVerified(archive, true);
    // Re-upload from disk: Drive updates an existing file in place. A server-side copy can replace its ID.
    const id = copyVerified('pi-mobile-latest.apk', false);
    // A normal Drive URL respects the folder's ACL. `rclone link` would change sharing permissions.
    return { archive, url: `https://drive.google.com/file/d/${id}/view` };

    function copyVerified(name: string, immutable: boolean) {
      const path = `${destination}/${name}`;
      run(['copyto', '--checksum', ...(immutable ? ['--immutable'] : []), file, path]);
      const metadata = run(['lsjson', '--stat', '--hash', '--hash-type', 'sha256', path]);
      const item = JSON.parse(metadata) as { ID?: string; Hashes?: { sha256?: string } };
      if (item?.Hashes?.sha256 !== digest || !item.ID || !/^[\w-]+$/.test(item.ID)) {
        throw new Error(`Cannot verify ${name}. Check the Google Drive file before installing.`);
      }
      return item.ID;
    }
  };
}
