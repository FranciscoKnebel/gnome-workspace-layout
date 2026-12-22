import type * as FileSystem from 'node:fs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cliPaths, installBuild } from '../src/cli/install.js';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof FileSystem>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

describe('local install', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'workspace-layout-test-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function write(file: string, contents: string) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents, { mode: 0o755 });
  }

  function buildFixture() {
    for (const file of [
      'dist/extension.js',
      'dist/prefs.js',
      'dist/metadata.json',
      'dist/schema/workspace-layout.schema.json',
      'bin/workspace-layout.js',
    ]) {
      write(join(root, file), file);
    }
  }

  it('leaves a linked extension checkout untouched', () => {
    buildFixture();
    const paths = cliPaths({ HOME: root });
    const checkout = join(root, 'checkout');
    write(join(checkout, 'extension.js'), 'customized');
    mkdirSync(dirname(paths.extensionDir), { recursive: true });
    symlinkSync(checkout, paths.extensionDir, 'dir');
    expect(() => installBuild(root, paths)).toThrow('real extension directory');
    expect(readFileSync(join(checkout, 'extension.js'), 'utf8')).toBe(
      'customized',
    );
    expect(existsSync(join(checkout, 'prefs.js'))).toBe(false);
    expect(existsSync(paths.schemaPath)).toBe(false);
    expect(existsSync(paths.cliPath)).toBe(false);
  });

  it('checks each destination before publishing', () => {
    buildFixture();
    const paths = cliPaths({ HOME: root });
    const installed = join(paths.extensionDir, 'extension.js');
    write(installed, 'old');
    mkdirSync(join(paths.extensionDir, 'prefs.js'));
    expect(() => installBuild(root, paths)).toThrow('non-regular');
    expect(readFileSync(installed, 'utf8')).toBe('old');
  });

  it('restores old files and removes new files if a later rename fails', async () => {
    buildFixture();
    const paths = cliPaths({ HOME: root });
    const installed = join(paths.extensionDir, 'extension.js');
    write(installed, 'old');
    const fs = await vi.importActual<typeof FileSystem>('node:fs');
    vi.mocked(renameSync)
      .mockImplementationOnce(fs.renameSync)
      .mockImplementationOnce(fs.renameSync)
      .mockImplementationOnce(() => {
        throw new Error('failed to replace metadata');
      });
    expect(() => installBuild(root, paths)).toThrow(
      'failed to replace metadata',
    );
    expect(readFileSync(installed, 'utf8')).toBe('old');
    expect(existsSync(join(paths.extensionDir, 'prefs.js'))).toBe(false);
    expect(existsSync(paths.cliPath)).toBe(false);
  });

  it('keeps the previous installation intact when a build input is missing', () => {
    const paths = cliPaths({ HOME: root });
    const existing = join(paths.extensionDir, 'extension.js');
    write(existing, 'previous');
    write(join(root, 'dist/extension.js'), 'replacement');

    expect(() => installBuild(root, paths)).toThrow('prefs.js');
    expect(readFileSync(existing, 'utf8')).toBe('previous');
    expect(existsSync(paths.cliPath)).toBe(false);
  });

  it('ignores relative XDG overrides independently of absolute ones', () => {
    const defaults = cliPaths({ HOME: root });
    expect(
      cliPaths({
        HOME: root,
        XDG_CONFIG_HOME: 'relative',
        XDG_DATA_HOME: '../data',
      }),
    ).toEqual(defaults);
    const paths = cliPaths({
      HOME: root,
      XDG_CONFIG_HOME: '/settings',
      XDG_DATA_HOME: 'invalid',
    });
    expect(paths.layoutsDir).toBe('/settings/workspace-layout/layouts');
    expect(paths.schemaPath).toBe(defaults.schemaPath);
    expect(paths.extensionDir).toBe(defaults.extensionDir);
  });

  it('uses XDG directories and replaces only the packaged files', () => {
    const paths = cliPaths({
      HOME: root,
      XDG_CONFIG_HOME: join(root, 'settings'),
      XDG_DATA_HOME: join(root, 'data'),
    });
    const localFile = join(paths.extensionDir, 'custom.txt');
    write(localFile, 'local');
    buildFixture();
    installBuild(root, paths);
    expect(paths.layoutsDir).toBe(
      join(root, 'settings/workspace-layout/layouts'),
    );
    expect(
      readFileSync(
        join(
          root,
          'data/gnome-shell/extensions/workspace-layout@franciscoknebel.com/prefs.js',
        ),
        'utf8',
      ),
    ).toBe('dist/prefs.js');
    expect(readFileSync(paths.schemaPath, 'utf8')).toBe(
      'dist/schema/workspace-layout.schema.json',
    );
    expect(readFileSync(paths.cliPath, 'utf8')).toBe('bin/workspace-layout.js');
    expect(readFileSync(localFile, 'utf8')).toBe('local');
    expect(() => installBuild(dirname(dirname(paths.cliPath)), paths)).toThrow(
      'Missing build file',
    );
    expect(readFileSync(join(paths.extensionDir, 'extension.js'), 'utf8')).toBe(
      'dist/extension.js',
    );
  });
});
