import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { parseLayoutDocument, validateLayoutName } from '../shared/layout.js';
import { LayoutPageSelection, type LayoutPage } from '../shared/layout-page.js';
import {
  summarizeLayout,
  type LayoutEnvironment,
  type LayoutSummary,
  type LayoutSummaryMetadata,
} from '../shared/layout-summary.js';
import { gioAsync, isIoError } from './gio.js';
import { layoutAccess, readLayoutFile } from './layout-file.js';
import { modificationTime } from './file-input.js';
import { layoutsDir } from './paths.js';

const BATCH_SIZE = 8;
const PRIORITY = GLib.PRIORITY_DEFAULT;

export function listLayouts(
  environment: LayoutEnvironment,
  cancellable: any,
  after: string | null = null,
): Promise<LayoutPage> {
  return layoutAccess.read(async () => {
    const directory = Gio.File.new_for_path(layoutsDir());
    const { entries, nextAfter } = await selectPage(
      directory,
      after,
      cancellable,
    );
    const layouts: LayoutSummary[] = [];
    for (let index = 0; index < entries.length; index += BATCH_SIZE) {
      const batch = entries.slice(index, index + BATCH_SIZE);
      const summaries = await Promise.all(
        batch.map(({ name, modifiedAt }) =>
          readSummary(
            directory.get_child(name + '.json'),
            name,
            modifiedAt,
            environment,
            cancellable,
          ),
        ),
      );
      layouts.push(...summaries);
    }
    return { layouts, nextAfter };
  });
}

async function selectPage(
  directory: any,
  after: string | null,
  cancellable: any,
) {
  const selection = new LayoutPageSelection(after);
  let enumerator;
  try {
    enumerator = await gioAsync(
      (done) =>
        directory.enumerate_children_async(
          'standard::name,standard::type,time::modified',
          Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
          PRIORITY,
          cancellable,
          done,
        ),
      (file, pending) => file.enumerate_children_finish(pending),
    );
  } catch (error) {
    if (isIoError(error, Gio.IOErrorEnum.NOT_FOUND)) {
      return selection.page();
    }
    throw error;
  }

  try {
    for (;;) {
      const entries = await gioAsync<any[]>(
        (done) =>
          enumerator.next_files_async(BATCH_SIZE, PRIORITY, cancellable, done),
        (source, pending) => source.next_files_finish(pending),
      );
      if (entries.length === 0) break;
      for (const info of entries) {
        if (info.get_file_type() !== Gio.FileType.REGULAR) continue;
        let filename: string;
        try {
          filename = info.get_name();
        } catch {
          // Linux filenames can contain arbitrary bytes. A display name
          // with replacement characters could point to another file.
          continue;
        }
        if (!filename.endsWith('.json')) continue;
        selection.add({
          name: filename.slice(0, -'.json'.length),
          modifiedAt: modificationTime(info),
        });
      }
    }
  } finally {
    await gioAsync(
      (done) => enumerator.close_async(PRIORITY, null, done),
      (source, pending) => source.close_finish(pending),
    );
  }

  return selection.page();
}

async function readSummary(
  file: any,
  name: string,
  listedTime: number | null,
  environment: LayoutEnvironment,
  cancellable: any,
): Promise<LayoutSummary> {
  const metadata: LayoutSummaryMetadata = {
    name,
    path: file.get_path(),
    modifiedAt: listedTime,
  };
  const errors = validateLayoutName(name);
  if (errors.length === 0) {
    try {
      const { contents, revision, modifiedAt } = await readLayoutFile(
        file,
        cancellable,
      );
      // Enumeration may describe an older directory entry. Keep the time and
      // the revision together even when only the JSON parsing fails.
      metadata.modifiedAt = modifiedAt;
      // A readable file can be deleted even when its JSON cannot be parsed.
      metadata.revision = revision;
      const layout = parseLayoutDocument(contents);
      return summarizeLayout(layout, environment, metadata);
    } catch (error) {
      if (cancellable.is_cancelled()) throw error;
      errors.push(`Could not read layout: ${String(error).slice(0, 220)}`);
    }
  }
  return { ...summarizeLayout(null, environment, metadata), errors };
}
