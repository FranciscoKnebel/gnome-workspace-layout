import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { LayoutAccess } from '../shared/layout-access.js';
import { checkLayoutSize } from '../shared/layout.js';
import { gioAsync } from './gio.js';
import {
  assertFileCurrent,
  assertUnchanged,
  readDescriptor,
  regularFileMetadata,
  sameFileState,
  withReadDescriptor,
  type FileInfo,
} from './file-input.js';

// Public reads, listings and mutations share this queue. Internal checks
// during publication read the descriptor directly to avoid re-entering it.
export const layoutAccess = new LayoutAccess();

async function layoutFileInfo(
  file: any,
  cancellable: any,
  flags = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
) {
  const info = await regularFileMetadata(file, cancellable, 'layout', flags);
  checkLayoutSize(info.size);
  return info;
}

export async function regularFileId(
  file: any,
  cancellable: any = null,
): Promise<string> {
  return (await layoutFileInfo(file, cancellable)).id;
}

type OpenFile = { input: any; pinned: any; info: FileInfo };

// Only follow the kernel's reference to our own open descriptor.
function pinnedFileInfo(pinned: any, cancellable: any) {
  return layoutFileInfo(pinned, cancellable, Gio.FileQueryInfoFlags.NONE);
}

async function withOpenFile<T>(
  file: any,
  expectedId: string,
  cancellable: any,
  operation: (opened: OpenFile) => Promise<T>,
): Promise<T> {
  return withReadDescriptor(
    file,
    'layout',
    cancellable,
    async (input, pinned) => {
      const info = await pinnedFileInfo(pinned, cancellable);
      if (info.id !== expectedId)
        throw new Error('Layout changed on disk before the read. Try again.');
      return operation({ input, pinned, info });
    },
  );
}

function fileRevision({ id, etag }: FileInfo, contents: Uint8Array): string {
  // An in-place edit can reuse a timestamp. A replacement can even have
  // the same bytes and timestamp, but it does not share the file identity.
  const digest = GLib.compute_checksum_for_data(
    GLib.ChecksumType.SHA256,
    contents,
  );
  return JSON.stringify([id, etag, digest]);
}

export async function readLayoutFile(file: any, cancellable: any = null) {
  const expectedId = await regularFileId(file, cancellable);
  return withOpenFile(
    file,
    expectedId,
    cancellable,
    async ({ input, info }) => {
      const contents = await readDescriptor(input, info.size, cancellable);
      const revision = fileRevision(info, contents);
      assertUnchanged(info, await layoutFileInfo(file, cancellable));
      return { ...info, contents, revision };
    },
  );
}

// Callers must never publish or describe an incomplete recovery copy as valid.
export class RecoveryError extends Error {}

async function copySnapshot(pinned: any, original: any): Promise<boolean> {
  // Stream even an oversized file without loading it into Shell. A successful
  // copy can still contain just a prefix if the writer appended during EOF.
  const followDescriptor = Gio.FileQueryInfoFlags.NONE;
  const before = await regularFileMetadata(
    pinned,
    null,
    'layout',
    followDescriptor,
  );
  await gioAsync(
    (done) =>
      pinned.copy_async(
        original,
        Gio.FileCopyFlags.NONE,
        GLib.PRIORITY_DEFAULT,
        null,
        null,
        done,
      ),
    (source, pending) => source.copy_finish(pending),
  );
  const saved = await regularFileMetadata(original, null, 'layout');
  const after = await regularFileMetadata(
    pinned,
    null,
    'layout',
    followDescriptor,
  );
  return saved.size === before.size && sameFileState(before, after);
}

async function recoverOriginal(pinned: any, original: any) {
  try {
    if (await copySnapshot(pinned, original)) return;
    // Only discard our private, unstable copy. Retry from the still-open
    // descriptor into a fresh file, without blocking on a continuous writer.
    original.delete(null);
    if (!(await copySnapshot(pinned, original)))
      throw new Error('The layout kept changing during recovery.');
  } catch (error) {
    throw new RecoveryError(
      `Could not recover the original layout. Check ${original.get_path()} for a partial copy. ${String(error)}`,
      { cause: error },
    );
  }
}

// A confirmation verifies the bytes asynchronously and returns the final
// synchronous check and release of the private staging file.
export type ConfirmPublication = () => Promise<() => void>;

// Keep a reference to the actual inode across unlink. A writer that opened
// the original before isolation may still change it after the last check.
// Only remove private paths. Finish verification and recovery even on disable.
export async function removePrivateLayout(
  original: any,
  expected: { id: string; changed: string; revision: string },
  cancellable: any,
  confirmPublication: ConfirmPublication,
): Promise<void> {
  await withOpenFile(
    original,
    expected.id,
    cancellable,
    async ({ input, pinned, info }) => {
      if (info.changed !== expected.changed)
        throw new Error('Layout changed on disk before removal.');
      if (cancellable?.is_cancelled())
        throw new Error('Layout change cancelled.');
      original.delete(null);
      try {
        // Unlink itself changes ctime. Use a fresh baseline on the pinned
        // inode and cover both the asynchronous read and public confirmation.
        const unlinked = await pinnedFileInfo(pinned, null);
        const bytes = await readDescriptor(input, unlinked.size, null);
        if (fileRevision(unlinked, bytes) !== expected.revision)
          throw new Error('Layout changed on disk during removal.');
        assertUnchanged(unlinked, await pinnedFileInfo(pinned, null));
        const finish = await confirmPublication();
        assertFileCurrent(pinned, unlinked, Gio.FileQueryInfoFlags.NONE);
        finish();
      } catch (error) {
        await recoverOriginal(pinned, original);
        throw error;
      }
    },
  );
}
