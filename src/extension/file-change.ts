import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { assertLayout, parseLayoutDocument } from '../shared/layout.js';
import { joinPath } from '../shared/paths.js';
import { gioAsync, isIoError } from './gio.js';
import { assertFileCurrent, assertSameRegularFile } from './file-input.js';
import {
  type ConfirmPublication,
  readLayoutFile,
  RecoveryError,
  regularFileId,
  removePrivateLayout,
} from './layout-file.js';
import { layoutsDir } from './paths.js';

type Change =
  | { kind: 'create' | 'replace'; contents: string }
  | {
      kind: 'update';
      name: string;
      contents: string;
      revision: string;
      beforePublish?: () => void;
    }
  | { kind: 'delete'; revision: string };

// A move without OVERWRITE can still race between testing the destination
// and renaming. A hard link publishes the complete file in one exclusive
// operation. GJS has no binding for link(2). Pass literal paths without a shell.
async function linkExclusive(source: any, target: any): Promise<boolean> {
  return runExclusive([
    '/usr/bin/ln',
    '-T',
    '--',
    source.get_path(),
    target.get_path(),
  ]);
}

async function runExclusive(argv: string[]): Promise<boolean> {
  const process = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDERR_SILENCE);
  // Once started, always wait for the outcome before deciding on rollback.
  await gioAsync(
    (done) => process.wait_async(null, done),
    (child, pending) => child.wait_finish(pending),
  );
  return process.get_successful();
}

async function prepare(
  staged: any,
  contents: Uint8Array,
  cancellable: any,
): Promise<string> {
  await gioAsync(
    (done) =>
      staged.replace_contents_bytes_async(
        new GLib.Bytes(contents),
        null,
        false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
        cancellable,
        done,
      ),
    (file, pending) => file.replace_contents_finish(pending),
  );
  return regularFileId(staged, cancellable);
}

async function publish(staged: any, file: any, conflict: string) {
  if (!(await linkExclusive(staged, file))) {
    if (file.query_exists(null)) throw new Error(conflict);
    throw new Error(
      'Could not publish the layout. Check permissions and hard link support in the layouts directory.',
    );
  }
}

async function readPublishedFile(file: any, id: string, contents: Uint8Array) {
  const saved = await readLayoutFile(file);
  if (
    saved.id !== id ||
    !new GLib.Bytes(saved.contents).equal(new GLib.Bytes(contents))
  ) {
    throw new Error('The published layout was replaced by another writer.');
  }
  return saved;
}

async function verify(
  file: any,
  revision: string,
  conflict: string,
  cancellable: any,
) {
  try {
    if (!revision) throw new Error(conflict);
    const current = await readLayoutFile(file, cancellable);
    if (current.revision !== revision) throw new Error(conflict);
    return current;
  } catch (error) {
    if (isIoError(error, Gio.IOErrorEnum.NOT_FOUND))
      throw new Error(conflict, { cause: error });
    throw error;
  }
}

// Check before removal as well as after it, so an already changed
// original stays intact at its existing path whenever possible.
async function removeOriginal(
  original: any,
  revision: string,
  conflict: string,
  cancellable: any,
  confirm: ConfirmPublication,
): Promise<void> {
  const first = await verify(original, revision, conflict, cancellable);
  const second = await verify(original, revision, conflict, cancellable);
  if (first.id !== second.id || first.changed !== second.changed)
    throw new Error(conflict);
  // A different process can claim the public name while the original is read.
  await confirm();
  await removePrivateLayout(original, second, cancellable, confirm);
}

function checkVacant(file: any, conflict: string): void {
  if (file.query_exists(null)) throw new Error(conflict);
}

// Isolate the actual directory entry and check it again. Only private paths
// are ever unlinked, including after a failed or interrupted write.
export async function changeLayoutFile(
  file: any,
  change: Change,
  conflict: string,
  cancellable: any = null,
): Promise<void> {
  if ('revision' in change) {
    const current = await verify(file, change.revision, conflict, cancellable);
    // ListLayouts provides revisions even for invalid files so they can be
    // deleted. An edit still requires a readable, valid source document.
    if (change.kind === 'update')
      assertLayout(parseLayoutDocument(current.contents), change.name);
  }
  const directory = joinPath(
    layoutsDir(),
    `.workspace-layout-${GLib.uuid_string_random()}`,
  );
  // The older GLib typelib lacks mkdir. Set the private mode at creation.
  const created = GLib.mkdir
    ? GLib.mkdir(directory, 0o700) === 0
    : await runExclusive(['/usr/bin/mkdir', '-m', '700', '--', directory]);
  if (!created)
    throw new Error(`Could not create a private directory in ${layoutsDir()}`);
  const staged = Gio.File.new_for_path(joinPath(directory, 'new.json'));
  const original = Gio.File.new_for_path(joinPath(directory, 'original.json'));
  let cleanStaged = true;
  function discardStaged() {
    if (cleanStaged) GLib.unlink(staged.get_path());
    cleanStaged = false;
  }
  try {
    if (change.kind === 'delete') {
      isolateOriginal(file, original, conflict, cancellable);
      try {
        const check = () => checkVacant(file, conflict);
        await removeOriginal(
          original,
          change.revision,
          conflict,
          cancellable,
          async () => {
            check();
            return check;
          },
        );
      } catch (error) {
        if (error instanceof RecoveryError) throw error;
        await restoreOriginal(original, file, conflict);
        throw error;
      }
      return;
    }

    const contents = new TextEncoder().encode(change.contents);
    const id = await prepare(staged, contents, cancellable);
    const confirm: ConfirmPublication = async () => {
      const saved = await readPublishedFile(file, id, contents);
      return () => {
        assertFileCurrent(file, saved);
        discardStaged();
      };
    };
    if (change.kind === 'replace') {
      // --force allows replacement. Stage under a short name because
      // appending a temporary suffix to the final name can exceed NAME_MAX.
      staged.move(
        file,
        Gio.FileCopyFlags.OVERWRITE |
          Gio.FileCopyFlags.NO_FALLBACK_FOR_MOVE |
          Gio.FileCopyFlags.NOFOLLOW_SYMLINKS,
        cancellable,
        null,
      );
      cleanStaged = false;
    } else if (change.kind === 'update') {
      // Verify hard link support before moving a user's file.
      const probe = Gio.File.new_for_path(joinPath(directory, 'probe'));
      if (!(await linkExclusive(staged, probe)))
        throw new Error(
          'The layouts directory must support hard links to edit a layout.',
        );
      probe.delete(null);
      isolateOriginal(file, original, conflict, cancellable);
      try {
        await verify(original, change.revision, conflict, cancellable);
        checkVacant(file, conflict);
        change.beforePublish?.();
        await publish(staged, file, conflict);
      } catch (error) {
        // If a concurrent writer also blocks restoration, leave the prepared
        // submission beside the private original for manual recovery.
        cleanStaged = false;
        await restoreOriginal(original, file, conflict, staged.get_path());
        cleanStaged = true;
        throw error;
      }
    } else {
      await publish(staged, file, conflict);
    }

    try {
      if (change.kind === 'update') {
        await removeOriginal(
          original,
          change.revision,
          conflict,
          null,
          confirm,
        );
      } else {
        const finish = await confirm();
        finish();
      }
    } catch (error) {
      cleanStaged = false;
      throw await publicationConflict(
        error,
        conflict,
        original,
        staged,
        contents,
      );
    }
  } finally {
    discardStaged();
    // Nonempty directories hold recovery files and must survive a conflict.
    GLib.rmdir(directory);
  }
}

async function publicationConflict(
  error: unknown,
  conflict: string,
  original: any,
  staged: any,
  contents: Uint8Array,
): Promise<Error> {
  let message = conflict;
  if (error instanceof RecoveryError) message += ' ' + error.message;
  else if (original.query_exists(null))
    message += ` The original is preserved at ${original.get_path()}.`;
  // The staging path may be absent after a forced rename or hard-linked
  // to a public file. Always restore an independent copy of the submission.
  try {
    await prepare(staged, contents, null);
  } catch (saveError) {
    return new Error(
      `${message} Could not save a separate copy of your edit. Check ${staged.get_path()} before retrying.`,
      { cause: saveError },
    );
  }
  return new Error(
    `${message} The submitted layout is preserved at ${staged.get_path()}.`,
    { cause: error },
  );
}

function isolateOriginal(
  file: any,
  original: any,
  conflict: string,
  cancellable: any,
): void {
  if (cancellable?.is_cancelled()) throw new Error('Layout change cancelled.');
  if (
    file.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null) !==
    Gio.FileType.REGULAR
  )
    throw new Error(conflict);
  try {
    file.move(
      original,
      Gio.FileCopyFlags.NO_FALLBACK_FOR_MOVE |
        Gio.FileCopyFlags.NOFOLLOW_SYMLINKS,
      null,
      null,
    );
  } catch (error) {
    if (isIoError(error, Gio.IOErrorEnum.NOT_FOUND))
      throw new Error(conflict, { cause: error });
    throw error;
  }
}

async function restoreOriginal(
  original: any,
  file: any,
  conflict: string,
  submittedPath?: string,
): Promise<void> {
  try {
    if (!(await linkExclusive(original, file)))
      throw new Error('Cannot restore the original path.');
    // The public link can disappear while waiting for ln to exit. Do not
    // yield between checking it and dropping the private recovery link.
    assertSameRegularFile(original, file);
    original.delete(null);
  } catch (error) {
    let message = `${conflict} The original file is preserved at ${original.get_path()}.`;
    if (submittedPath)
      message += ` The submitted layout is preserved at ${submittedPath}.`;
    throw new Error(message, { cause: error });
  }
}
