import { createHash } from 'node:crypto';
import { expect, vi } from 'vitest';

// Directory entries can share an inode. Open descriptors keep the same file
// object even after the corresponding name is replaced or removed.
export const files = new Map();
export const descriptors = new Map();
export const hooks = {
  beforeOpen: vi.fn(),
  beforeLookup: vi.fn(),
  beforeWrite: vi.fn(),
  beforeChecksum: vi.fn(),
  beforeCopy: vi.fn(),
  afterCopy: vi.fn(),
  beforeDelete: vi.fn(),
  beforeMove: vi.fn(),
  afterMove: vi.fn(),
  afterLink: vi.fn(),
  denyLink: vi.fn(),
  readContents: vi.fn(),
};

let nextId = 0;
export function putFile(path, bytes) {
  files.set(path, { id: String(++nextId), bytes, etag: 'initial' });
}

export function fileAt(path) {
  const descriptor = path.startsWith('/proc/self/fd/')
    ? descriptors.get(Number(path.split('/').pop()))
    : null;
  return {
    get_path: () => path,
    get_child: fileAt,
    enumerate_children_async(_attrs, _flags, _priority, _cancel, done) {
      done(this);
    },
    enumerate_children_finish() {
      // Take a snapshot before readLayoutFile can see a later replacement.
      const entries = [];
      for (const [name, file] of files) {
        if (name.includes('/')) continue;
        const modified = file.modifiedAt ?? 0;
        entries.push({
          get_file_type: () => file.type ?? 1,
          get_name: () => name,
          has_attribute: (key) => key === 'time::modified',
          get_attribute_uint64: () => modified,
        });
      }
      return {
        next_files_async(count, _priority, _cancel, done) {
          done(this, count);
        },
        next_files_finish: (count) => entries.splice(0, count),
        close_async(_priority, _cancel, done) {
          done(this);
        },
        close_finish: () => true,
      };
    },
    move: (destination, flags) => {
      expect(flags).toBe(path.endsWith('/new.json') ? 21 : 20);
      hooks.beforeMove(path);
      if (!files.has(path))
        throw { matches: (domain, code) => code === domain.NOT_FOUND };
      files.set(destination.get_path(), files.get(path));
      files.delete(path);
      hooks.afterMove(path);
    },
    delete: () => {
      hooks.beforeDelete(path);
      return files.delete(path);
    },
    copy_async(destination, flags, _priority, _cancel, _progress, done) {
      const target = destination.get_path();
      expect(flags).toBe(0);
      expect(descriptor).toBeDefined();
      if (files.has(target))
        throw new Error('Refusing to overwrite a recovery file.');
      hooks.beforeCopy(target);
      putFile(target, descriptor.file.bytes.slice());
      hooks.afterCopy(target);
      done(this);
    },
    copy_finish: () => true,
    query_exists: () => {
      hooks.beforeLookup(path);
      return files.has(path);
    },
    query_file_type: () => (files.has(path) ? (files.get(path).type ?? 1) : 0),
    query_info(_attrs, flags) {
      hooks.beforeLookup(path);
      expect(flags).toBe(descriptor ? 0 : 1);
      return this.query_info_finish();
    },
    query_info_async(_attrs, flags, _priority, _cancel, done) {
      hooks.beforeLookup(path);
      expect(flags).toBe(descriptor ? 0 : 1);
      done(this);
    },
    query_info_finish() {
      const file = descriptor?.file ?? files.get(path);
      if (!file) throw { matches: (domain, code) => code === domain.NOT_FOUND };
      return {
        get_file_type: () => file.type ?? 1,
        get_etag: () => file.etag,
        get_size: () => file.bytes.length,
        get_attribute_string: () => file.id,
        has_attribute: (key) => key === 'time::modified',
        get_attribute_uint64: (key) =>
          key === 'time::changed' ? 12345 : (file.modifiedAt ?? 0),
        get_attribute_uint32: (key) =>
          key === 'time::changed-nsec' ? (file.changedNsec ?? 123000) : 0,
      };
    },
    replace_contents_bytes_async(bytes, _etag, _backup, flags, _cancel, done) {
      expect(flags).toBe(3);
      expect(path).toMatch(/[/]new[.]json$/);
      hooks.beforeWrite(path);
      putFile(path, bytes.toArray());
      done(this);
    },
    replace_contents_finish: () => [true, 'initial'],
  };
}

const GioUnix = {
  InputStream: {
    new(fd) {
      const { file, path } = descriptors.get(fd);
      let offset = 0;
      return {
        read_bytes_async(count, _priority, _cancel, done) {
          hooks.readContents(path, count);
          const bytes = file.bytes.slice(offset, offset + count);
          offset += bytes.length;
          done(this, bytes);
        },
        read_bytes_finish: (bytes) => ({ toArray: () => bytes }),
      };
    },
  },
};

const Gio = {
  FileCreateFlags: { PRIVATE: 1, REPLACE_DESTINATION: 2 },
  FileCopyFlags: {
    NONE: 0,
    OVERWRITE: 1,
    NOFOLLOW_SYMLINKS: 4,
    NO_FALLBACK_FOR_MOVE: 16,
  },
  FileQueryInfoFlags: { NONE: 0, NOFOLLOW_SYMLINKS: 1 },
  FileType: { REGULAR: 1 },
  IOErrorEnum: { NOT_FOUND: 4 },
  File: { new_for_path: fileAt },
  SubprocessFlags: { STDERR_SILENCE: 1 },
  Subprocess: {
    new: ([program, flag, end, source, target]) => {
      expect([program, flag, end]).toEqual(['/usr/bin/ln', '-T', '--']);
      const linked =
        !hooks.denyLink() && files.has(source) && !files.has(target);
      if (linked) {
        files.set(target, files.get(source));
        if (!target.endsWith('/probe')) hooks.afterLink(target);
      }
      return {
        wait_async(_cancel, done) {
          done(this);
        },
        wait_finish: () => true,
        get_successful: () => linked,
      };
    },
  },
};

const GLib = {
  open(path, flags) {
    hooks.beforeOpen(path);
    const file = files.get(path);
    if (!file || (file.type === 'symlink' && flags & 0x20000)) return -1;
    if (file.type === 'FIFO') expect(flags & 0x800).not.toBe(0);
    const fd = ++nextId;
    descriptors.set(fd, { path, file });
    return fd;
  },
  close: (fd) => descriptors.delete(fd),
  Bytes: class {
    constructor(bytes) {
      this.bytes = bytes;
    }
    toArray() {
      return this.bytes;
    }
    equal(other) {
      const bytes = other.toArray();
      return (
        bytes.length === this.bytes.length &&
        bytes.every((value, index) => value === this.bytes[index])
      );
    }
  },
  ChecksumType: { SHA256: 'sha256' },
  compute_checksum_for_data: (type, data) => {
    hooks.beforeChecksum(data);
    return createHash(type).update(data).digest('hex');
  },
  uuid_string_random: () => String(++nextId),
  mkdir: (_path, mode) => (mode === 0o700 ? 0 : -1),
  rmdir: () => 0,
  unlink: (path) => files.delete(path),
};

// Install before dynamically importing the extension modules under test.
export function mockLayoutFiles() {
  vi.doMock('gi://GioUnix', () => ({ default: GioUnix }));
  vi.doMock('gi://Gio', () => ({ default: Gio }));
  vi.doMock('gi://GLib', () => ({ default: GLib }));
  vi.doMock('../../src/extension/paths.js', () => ({
    layoutPath: (name) => name + '.json',
    layoutsDir: () => '.',
    ensureDirectory: () => {},
  }));
}
