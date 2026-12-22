import { expect, it, vi } from 'vitest';

const { file, timeout } = vi.hoisted(() => ({
  file: { read_async: vi.fn(), read_finish: vi.fn() },
  timeout: vi.fn(() => 1),
}));
vi.mock('gi://GLib', () => ({
  default: { timeout_add: timeout, PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false },
}));
vi.mock('gi://Gio', () => ({
  default: {
    File: { new_for_path: () => file },
    FileType: { REGULAR: 1 },
    FileQueryInfoFlags: { NONE: 0, NOFOLLOW_SYMLINKS: 1 },
  },
}));

const { withReadDescriptor } = await import('../src/extension/file-input.js');

it('releases a legacy open that stalls after metadata checks and closes a late stream', async () => {
  file.query_info_async = (_attributes, _flags, _priority, _cancel, done) =>
    done(file);
  file.query_info_finish = () => ({
    get_file_type: () => 1,
    get_attribute_string: () => 'identity',
    get_etag: () => 'revision',
    get_size: () => 5,
    get_attribute_uint64: () => 0,
    get_attribute_uint32: () => 0,
    has_attribute: () => false,
  });
  const operation = vi.fn();
  const opened = withReadDescriptor(
    { get_path: () => '/layout' },
    'layout',
    null,
    operation,
  );
  await vi.waitFor(() => expect(file.read_async).toHaveBeenCalledOnce());
  const [, , expire] = timeout.mock.calls[0];
  expect(expire()).toBe(false);
  await expect(opened).rejects.toThrow('Timed out');
  const input = { close: vi.fn() };
  file.read_finish.mockReturnValue(input);
  const [, , complete] = file.read_async.mock.calls[0];
  complete(file);
  expect(input.close).toHaveBeenCalledOnce();
  expect(operation).not.toHaveBeenCalled();
});
