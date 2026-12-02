import { describe, expect, it } from 'vitest';
import {
  parseCliTarListing,
  validateCliRelease,
  type ReleaseArchiveEntry,
} from '../src/shared/release.js';

const validEntries: ReleaseArchiveEntry[] = [
  { path: 'workspace-layout/', mode: 'drwxr-xr-x' },
  { path: 'workspace-layout/workspace-layout', mode: '-rwxr-xr-x' },
  { path: 'workspace-layout/schema/', mode: 'drwxr-xr-x' },
  {
    path: 'workspace-layout/schema/workspace-layout.schema.json',
    mode: '-rw-r--r--',
  },
];

describe('CLI release tar validation', () => {
  it('accepts the expected package structure and executable mode', () => {
    expect(validateCliRelease(validEntries)).toEqual({ errors: [] });
  });

  it('requires the package root, CLI executable, and schema', () => {
    expect(
      validateCliRelease(
        validEntries.filter(
          (entry) =>
            entry.path !== 'workspace-layout/' &&
            entry.path !== 'workspace-layout/workspace-layout' &&
            entry.path !==
              'workspace-layout/schema/workspace-layout.schema.json',
        ),
      ).errors,
    ).toEqual([
      'workspace-layout/ must exist in the CLI archive',
      'workspace-layout/workspace-layout must exist in the CLI archive',
      'workspace-layout/schema/workspace-layout.schema.json must exist in the CLI archive',
    ]);
  });

  it.each([
    'outside/file',
    '/tmp/file',
    'C:/outside/file',
    '../outside',
    'workspace-layout/../outside',
    'workspace-layout//outside',
    'workspace-layout\\outside',
  ])('rejects unsafe or out-of-root entry %s', (path) => {
    expect(
      validateCliRelease([...validEntries, { path, mode: '-rw-r--r--' }])
        .errors,
    ).not.toEqual([]);
  });

  it('rejects duplicate archive paths after removing directory slashes', () => {
    expect(
      validateCliRelease([
        ...validEntries,
        { path: 'workspace-layout', mode: 'drwxr-xr-x' },
      ]).errors,
    ).toContain('Duplicate CLI archive entry: workspace-layout');
  });

  it('requires the CLI archive entry to be a regular executable file', () => {
    expect(
      validateCliRelease([
        ...validEntries.filter(
          (entry) => entry.path !== 'workspace-layout/workspace-layout',
        ),
        { path: 'workspace-layout/workspace-layout', mode: '-rw-r--r--' },
      ]).errors,
    ).toContain(
      'workspace-layout/workspace-layout must have the owner execute bit set in the archive',
    );

    expect(
      validateCliRelease([
        ...validEntries.filter(
          (entry) => entry.path !== 'workspace-layout/workspace-layout',
        ),
        { path: 'workspace-layout/workspace-layout', mode: 'lrwxrwxrwx' },
      ]).errors,
    ).toContain(
      'CLI archive entry must be a regular file or directory: workspace-layout/workspace-layout',
    );
  });

  it('requires execute permission for the archive owner', () => {
    expect(
      validateCliRelease([
        ...validEntries.filter(
          (entry) => entry.path !== 'workspace-layout/workspace-layout',
        ),
        { path: 'workspace-layout/workspace-layout', mode: '-rw-r-xr-x' },
      ]).errors,
    ).toContain(
      'workspace-layout/workspace-layout must have the owner execute bit set in the archive',
    );
  });
});

describe('parseCliTarListing', () => {
  it('parses GNU tar verbose entries', () => {
    const listing = [
      'drwxr-xr-x 1000/1000 0 2026-11-29 16:14:00 workspace-layout/',
      '-rwxr-xr-x 1000/1000 17322 2026-11-29 16:14:00 workspace-layout/workspace-layout',
    ].join('\n');

    expect(parseCliTarListing(listing)).toEqual([
      { path: 'workspace-layout/', mode: 'drwxr-xr-x' },
      { path: 'workspace-layout/workspace-layout', mode: '-rwxr-xr-x' },
    ]);
  });

  it('preserves leading spaces in archive member names', () => {
    const listing =
      '-rwxr-xr-x 1000/1000 17322 2026-11-29 16:14:00  workspace-layout/workspace-layout';

    expect(parseCliTarListing(listing)).toEqual([
      {
        path: ' workspace-layout/workspace-layout',
        mode: '-rwxr-xr-x',
      },
    ]);
  });

  it('rejects entries with an unexpected tar listing format', () => {
    expect(() => parseCliTarListing('unexpected output')).toThrow(
      'Could not parse tar listing entry: unexpected output',
    );
  });
});
