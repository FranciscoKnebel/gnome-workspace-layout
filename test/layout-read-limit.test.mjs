import { expect, it, vi } from 'vitest';

const { read, info } = vi.hoisted(() => ({
  read: vi.fn(),
  info: { get_file_type: () => 1, get_size: vi.fn() },
}));
vi.mock('gi://Gio', () => ({
  default: {
    File: { new_for_path: () => ({ query_info: () => info, read }) },
    FileType: { REGULAR: 1 },
    FileQueryInfoFlags: { NOFOLLOW_SYMLINKS: 1 },
  },
}));
vi.mock('gi://GLib', () => ({ default: {} }));
vi.mock('../src/extension/paths.js', () => ({ layoutPath: (name) => name }));
const { readLayout } = await import('../src/extension/layout-store.js');

it('rejects an oversized layout before opening the stream', () => {
  info.get_size.mockReturnValue(1024 * 1024 + 1);
  expect(() => readLayout('large')).toThrow('1 MiB');
  expect(read).not.toHaveBeenCalled();
});

it('bounds the read even when the file grows after the size check', () => {
  info.get_size.mockReturnValue(4);
  const stream = {
    read_bytes: vi.fn(() => ({ get_data: () => new Uint8Array(5) })),
    close: vi.fn(),
  };
  read.mockReturnValue(stream);
  expect(() => readLayout('changed')).toThrow('changed');
  expect(stream.read_bytes).toHaveBeenCalledWith(5, null);
  expect(stream.close).toHaveBeenCalled();
});
