import {
  copyFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { workspaceLayoutPaths } from '../shared/paths.js';

export const EXTENSION_UUID = 'workspace-layout@franciscoknebel.com';

export function cliPaths(env: typeof process.env) {
  const home = env.HOME ?? '';
  const paths = workspaceLayoutPaths(
    home,
    env.XDG_CONFIG_HOME,
    env.XDG_DATA_HOME,
  );
  return {
    ...paths,
    extensionDir: join(paths.dataDir, 'gnome-shell/extensions', EXTENSION_UUID),
    cliPath: join(home, '.local/bin/workspace-layout'),
  };
}

export function installBuild(
  projectRoot: string,
  paths: ReturnType<typeof cliPaths>,
): void {
  const extension = lstatSync(paths.extensionDir, { throwIfNoEntry: false });
  if (extension && !extension.isDirectory()) {
    throw new Error(
      `Expected a real extension directory: ${paths.extensionDir}`,
    );
  }
  const files = [
    ...['extension.js', 'prefs.js', 'metadata.json'].map((name) => ({
      source: join(projectRoot, 'dist', name),
      target: join(paths.extensionDir, name),
    })),
    {
      source: join(projectRoot, 'dist/schema/workspace-layout.schema.json'),
      target: paths.schemaPath,
    },
    {
      source: join(projectRoot, 'bin/workspace-layout.js'),
      target: paths.cliPath,
    },
  ];

  // The standalone CLI has no adjacent build. Check all inputs before touching
  // the installation, then stage copies on their destination filesystems.
  for (const { source, target } of files) {
    if (!statSync(source, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(
        `Missing build file ${source}. Run npm run install:local from the source checkout.`,
      );
    }
    const previous = lstatSync(target, { throwIfNoEntry: false });
    if (previous && !previous.isFile()) {
      throw new Error(`Refusing to replace a non-regular file: ${target}`);
    }
  }

  const staged: StagedFile[] = [];
  try {
    for (const { source, target } of files) {
      const parent = dirname(target);
      mkdirSync(parent, { recursive: true });
      const directory = mkdtempSync(join(parent, '.workspace-layout-'));
      const item: StagedFile = {
        directory,
        file: join(directory, 'new'),
        target,
      };
      staged.push(item);
      copyFileSync(source, item.file);
      if (lstatSync(target, { throwIfNoEntry: false })) {
        item.backup = join(directory, 'previous');
        linkSync(target, item.backup);
      }
    }
    publish(staged);
  } finally {
    for (const item of staged) {
      if (!item.keepBackup)
        rmSync(item.directory, { recursive: true, force: true });
    }
  }
}

type StagedFile = {
  directory: string;
  file: string;
  target: string;
  backup?: string;
  keepBackup?: boolean;
};

function publish(staged: StagedFile[]): void {
  const installed: StagedFile[] = [];
  try {
    for (const item of staged) {
      renameSync(item.file, item.target);
      installed.push(item);
    }
  } catch (error) {
    const failures: unknown[] = [error];
    for (let i = installed.length - 1; i >= 0; i--) {
      const item = installed[i];
      try {
        if (item.backup) renameSync(item.backup, item.target);
        else rmSync(item.target);
      } catch (restoreError) {
        item.keepBackup = true;
        failures.push(restoreError);
      }
    }
    if (failures.length > 1) {
      throw new AggregateError(
        failures,
        `Installation and rollback failed. Check these paths: ${failures.join('\n')}`,
        { cause: error },
      );
    }
    throw error;
  }
}
