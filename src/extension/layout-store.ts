import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import type { LayoutSnapshot } from '../shared/dbus-responses.js';
import {
  assertLayout,
  checkLayoutText,
  fitsLayoutFile,
  parseLayoutDocument,
  type LayoutFile,
} from '../shared/layout.js';
import { assertFileCurrent } from './file-input.js';
import { changeLayoutFile } from './file-change.js';
import { layoutAccess, readLayoutFile } from './layout-file.js';
import { ensureDirectory, layoutPath, layoutsDir } from './paths.js';

export function layoutExists(name: string): boolean {
  return GLib.file_test(layoutPath(name), GLib.FileTest.EXISTS);
}

export async function readLayout(
  name: string,
  cancellable: any = null,
): Promise<LayoutSnapshot> {
  return layoutAccess.read(async () => {
    const file = Gio.File.new_for_path(layoutPath(name));
    const snapshot = await readLayoutFile(file, cancellable);
    const layout = parseLayoutDocument(snapshot.contents);
    assertLayout(layout, name);
    // An external writer can replace the path after Gio takes its last
    // asynchronous sample but before we finish validating the commands.
    assertFileCurrent(file, snapshot);
    return { layout, revision: snapshot.revision };
  });
}

function serialize(layout: LayoutFile): string {
  const text = `${JSON.stringify(layout, null, 2)}\n`;
  if (fitsLayoutFile(text)) return text;
  // Don't reject a valid layout just because indentation pushed it over the limit.
  const compact = JSON.stringify(layout);
  checkLayoutText(compact);
  return compact;
}

export async function writeLayout(
  layout: LayoutFile,
  force: boolean,
  cancellable: any = null,
): Promise<string> {
  const path = layoutPath(layout.name);
  ensureDirectory(layoutsDir());
  const contents = serialize(layout);
  await layoutAccess.write(async () => {
    if (cancellable?.is_cancelled())
      throw new Error('Layout change cancelled.');
    await changeLayoutFile(
      Gio.File.new_for_path(path),
      { kind: force ? 'replace' : 'create', contents },
      force
        ? `Layout ${layout.name} changed on disk during replacement.`
        : `Layout already exists: ${layout.name}. Use --force to replace it or choose another name.`,
      cancellable,
    );
  });
  return path;
}

export async function updateLayout(
  name: string,
  serialized: string,
  revision: string,
  beforePublish?: () => void,
  cancellable: any = null,
): Promise<string> {
  checkLayoutText(serialized);
  const layout: unknown = JSON.parse(serialized);
  assertLayout(layout, name);
  const path = layoutPath(name);
  await layoutAccess.write(() =>
    changeLayoutFile(
      Gio.File.new_for_path(path),
      {
        kind: 'update',
        name,
        contents: serialize(layout),
        revision,
        beforePublish,
      },
      `Layout ${name} changed on disk. Reload it before saving.`,
      cancellable,
    ),
  );
  return path;
}

export async function deleteLayout(
  name: string,
  revision: string,
  cancellable: any = null,
): Promise<string> {
  const path = layoutPath(name);
  await layoutAccess.write(() =>
    changeLayoutFile(
      Gio.File.new_for_path(path),
      { kind: 'delete', revision },
      `Layout ${name} changed on disk. Refresh the list before deleting it.`,
      cancellable,
    ),
  );
  return path;
}
