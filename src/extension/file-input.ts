import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import { gioAsync } from './gio.js';

// Linux open(2) flags are not exported by GJS. The x86-64 and AArch64
// ABIs swap O_NOFOLLOW and O_LARGEFILE, so request both on either ABI.
const O_NONBLOCK = 0x800;
const O_NOFOLLOW_AND_LARGEFILE = 0x20000 | 0x8000;
const O_CLOEXEC = 0x80000;
const O_NOCTTY = 0x100;

type FileKind = 'layout' | 'desktop';
export type FileInfo = ReturnType<typeof fileMetadata>;

const FILE_ATTRIBUTES =
  'standard::type,standard::size,id::file,etag::value,time::modified,time::changed,time::changed-nsec';

export function modificationTime(info: any): number | null {
  return info.has_attribute('time::modified')
    ? info.get_attribute_uint64('time::modified')
    : null;
}

export async function regularFileMetadata(
  file: any,
  cancellable: any,
  kind: FileKind,
  flags = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
) {
  const info = await gioAsync<any>(
    (done) =>
      file.query_info_async(
        FILE_ATTRIBUTES,
        flags,
        GLib.PRIORITY_DEFAULT,
        cancellable,
        done,
      ),
    (source, pending) => source.query_info_finish(pending),
  );
  return fileMetadata(info, kind);
}

function fileIdentity(info: any, kind: FileKind): string {
  if (info.get_file_type() !== Gio.FileType.REGULAR) {
    throw new Error(`Expected a regular ${kind} file.`);
  }
  const id: string = info.get_attribute_string('id::file');
  if (!id) throw new Error(`Missing ${kind} file identity.`);
  return id;
}

function fileMetadata(info: any, kind: FileKind) {
  const id = fileIdentity(info, kind);
  const etag: string = info.get_etag();
  if (!etag) throw new Error(`Missing ${kind} file revision.`);
  const size: number = info.get_size();
  // An open writer can preserve both the modification time and file size.
  // Compare ctime only within a read, since our own renames also change it.
  const changed = `${info.get_attribute_uint64('time::changed')}:${info.get_attribute_uint32('time::changed-nsec')}`;
  return { id, etag, size, changed, modifiedAt: modificationTime(info) };
}

export function sameFileState(before: FileInfo, after: FileInfo): boolean {
  return (
    before.id === after.id &&
    before.size === after.size &&
    before.etag === after.etag &&
    before.modifiedAt === after.modifiedAt &&
    before.changed === after.changed
  );
}

export function assertUnchanged(before: FileInfo, after: FileInfo): void {
  if (!sameFileState(before, after))
    throw new Error('Layout changed on disk during the read. Try again.');
}

// Only the final metadata checks run synchronously. Yielding to the main
// loop here could invalidate the other check before releasing the private file.
export function assertFileCurrent(
  file: any,
  expected: FileInfo,
  flags = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
): void {
  assertUnchanged(
    expected,
    fileMetadata(file.query_info(FILE_ATTRIBUTES, flags, null), 'layout'),
  );
}

// An original can grow past the layout read limit during rollback. Check
// the directory entries themselves without following links or reading bytes.
export function assertSameRegularFile(original: any, restored: any): void {
  const identity = (file: any) =>
    fileIdentity(
      file.query_info(
        'standard::type,id::file',
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
        null,
      ),
      'layout',
    );
  if (identity(original) !== identity(restored))
    throw new Error(
      'The restored path no longer points to the original layout.',
    );
}

// Exported desktop launchers (including Flatpak apps) can be symlinks.
// Never follow layout symlinks. In both cases use nonblocking open, then
// validate the actual descriptor before reading anything from it.
export async function withReadDescriptor<T>(
  file: any,
  kind: FileKind,
  operation: (fd: number, pinned: any) => Promise<T>,
): Promise<T> {
  const flags =
    O_NONBLOCK |
    O_CLOEXEC |
    O_NOCTTY |
    (kind === 'layout' ? O_NOFOLLOW_AND_LARGEFILE : 0);
  const fd = GLib.open(file.get_path(), flags, 0);
  if (fd < 0) throw new Error(`Could not open a regular ${kind} file.`);
  try {
    return await operation(fd, Gio.File.new_for_path(`/proc/self/fd/${fd}`));
  } finally {
    GLib.close(fd);
  }
}

export async function readDescriptor(
  fd: number,
  size: number,
  cancellable: any,
): Promise<Uint8Array> {
  const input = GioUnix.InputStream.new(fd, false);
  const contents = new Uint8Array(size);
  let offset = 0;
  // Read at most one byte beyond the checked size, even if the file grows.
  for (;;) {
    const count = Math.min(64 * 1024, size - offset + 1);
    const chunk = await gioAsync<Uint8Array>(
      (done) =>
        input.read_bytes_async(count, GLib.PRIORITY_DEFAULT, cancellable, done),
      (stream, pending) => stream.read_bytes_finish(pending).toArray(),
    );
    if (!chunk.length && offset === size) return contents;
    if (!chunk.length || offset + chunk.length > size) {
      throw new Error('File changed on disk during the read. Try again.');
    }
    contents.set(chunk, offset);
    offset += chunk.length;
  }
}
