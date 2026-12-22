import { execFileSync } from 'node:child_process';
import process from 'node:process';
import {
  parseCliTarListing,
  validateCliRelease,
} from '../lib/shared/release.js';

const archivePath = process.argv[2];

if (archivePath === undefined) {
  process.stderr.write(
    'Usage: node scripts/validate-cli-release.mjs <tar.gz>\n',
  );
  process.exit(1);
}

let entries;
try {
  const listing = execFileSync(
    'tar',
    [
      '-tvzf',
      archivePath,
      '--full-time',
      '--numeric-owner',
      '--quoting-style=escape',
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
    },
  );
  entries = parseCliTarListing(listing);
} catch (error) {
  process.stderr.write(
    `Could not read CLI release tarball: ${String(error)}\n`,
  );
  process.exit(1);
}

const { errors } = validateCliRelease(entries);
if (errors.length > 0) {
  process.stderr.write(`${errors.join('\n')}\n`);
  process.exit(1);
}

process.stdout.write(`Validated CLI release tarball: ${archivePath}\n`);
