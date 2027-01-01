import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildInfo, requireCleanRevision, revision, root } from '../apk/build-info';
import { buildApk } from '../apk';
import { connectDrive } from './drive';

const commit = requireCleanRevision(revision());
const publishApk = connectDrive(readDestination());
const info = buildInfo(commit);
const file = buildApk(info);
requireCleanRevision(revision(), commit);
const { archive, url } = publishApk(file, info.label);
const size = (statSync(file).size / 1024 ** 2).toFixed(1);
console.log(`Verified Pi Mobile · ${size} MiB · ${archive}\nLatest: ${url}`);

function readDestination(): unknown {
  try {
    const config = JSON.parse(readFileSync(join(root, 'distribution.local.json'), 'utf8'));
    return config.destination;
  } catch {
    throw new Error('Create distribution.local.json with your rclone destination. See README.md.');
  }
}
