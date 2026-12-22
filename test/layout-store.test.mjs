import { TextDecoder, TextEncoder } from 'node:util';
import { MAX_LAYOUT_BYTES } from '../src/shared/layout.js';
import { LAYOUT_PAGE_SIZE } from '../src/shared/layout-page.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  descriptors,
  fileAt,
  files,
  hooks,
  mockLayoutFiles,
  putFile,
} from './helpers/layout-files.mjs';

mockLayoutFiles();

vi.mock('../src/extension/shell.js', () => ({}));
vi.mock('../src/extension/status-service.js', () => ({
  runtimeStatus: vi.fn(),
}));
const { runtimeStatus } = await import('../src/extension/status-service.js');
const { applyLayout } = await import('../src/extension/apply-service.js');
const { readLayoutFile } = await import('../src/extension/layout-file.js');
const { listLayouts } = await import('../src/extension/layout-list.js');
const { readLayout, writeLayout, updateLayout, deleteLayout } =
  await import('../src/extension/layout-store.js');
const original = {
  name: 'B',
  workspaces: {},
  sticky: [{ command: 'editor', monitor: 0, position: 'right' }],
};
const replacement = {
  ...original,
  sticky: [{ command: 'concurrent', monitor: 0, position: 'full' }],
};
const edited = {
  ...original,
  sticky: [{ ...original.sticky[0], position: 'left' }],
};
function replaceExternally(path) {
  putFile(path, new TextEncoder().encode(JSON.stringify(replacement)));
}
function recoveryFile(name = 'original') {
  const backup = [...files.keys()].find((path) =>
    path.endsWith('/' + name + '.json'),
  );
  return JSON.parse(new TextDecoder().decode(files.get(backup).bytes));
}

describe('layout file identity and concurrency', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    files.clear();
    descriptors.clear();
    await writeLayout(original, false);
    vi.clearAllMocks();
  });

  it('opens only the requested page even if the previous cursor file disappeared', async () => {
    files.clear();
    const names = Array.from(
      { length: LAYOUT_PAGE_SIZE * 2 + 1 },
      (_, index) => 'Layout' + String(index).padStart(3, '0'),
    );
    for (const name of [...names].reverse()) {
      putFile(
        name + '.json',
        new TextEncoder().encode(JSON.stringify({ ...original, name })),
      );
    }
    const readPage = (after = null) =>
      listLayouts(
        { workspaces: [], monitors: [0] },
        { is_cancelled: () => false },
        after,
      );
    const first = await readPage();
    expect(first.layouts.map((entry) => entry.name)).toEqual(
      names.slice(0, LAYOUT_PAGE_SIZE),
    );
    expect(first.nextAfter).toBe(names[LAYOUT_PAGE_SIZE - 1]);
    expect(hooks.beforeOpen).toHaveBeenCalledTimes(LAYOUT_PAGE_SIZE);
    files.delete(first.nextAfter + '.json');
    const second = await readPage(first.nextAfter);
    expect(second.layouts.map((entry) => entry.name)).toEqual(
      names.slice(LAYOUT_PAGE_SIZE, -1),
    );
    expect(second.nextAfter).toBe(names.at(-2));
    const last = await readPage(second.nextAfter);
    expect(last.layouts.map((entry) => entry.name)).toEqual(names.slice(-1));
    expect(last.nextAfter).toBeNull();
    expect(hooks.beforeOpen).toHaveBeenCalledTimes(names.length);
    expect(descriptors.size).toBe(0);
  });

  it.each(['valid', 'invalid', 'epoch', 'unreadable'])(
    'lists the modification time from the same read as the revision (%s)',
    async (variant) => {
      files.get('B.json').modifiedAt = 100;
      const modifiedAt = variant === 'epoch' ? 0 : 200;
      hooks.beforeLookup.mockImplementationOnce((path) => {
        const contents =
          variant === 'invalid' ? '{' : JSON.stringify(replacement);
        putFile(path, new TextEncoder().encode(contents));
        files.get(path).modifiedAt = modifiedAt;
        if (variant === 'unreadable') files.get(path).type = 'FIFO';
      });
      const {
        layouts: [entry],
      } = await listLayouts(
        { workspaces: [], monitors: [0] },
        { is_cancelled: () => false },
      );
      if (variant === 'unreadable') {
        expect(entry.modifiedAt).toBe(100);
        expect(entry.revision).toBeNull();
      } else {
        const current = await readLayoutFile(fileAt('B.json'));
        expect(entry.revision).toBe(current.revision);
        expect(entry.modifiedAt).toBe(modifiedAt);
        expect(entry.valid).toBe(variant !== 'invalid');
      }
    },
  );

  it.each([false, true])(
    'protects the submission after the final asynchronous read (force=%s)',
    async (force) => {
      const layout = { ...edited, name: 'New' };
      let lookups = 0;
      hooks.beforeLookup.mockImplementation((path) => {
        if (path === 'New.json' && ++lookups === 2) {
          // Replace the path after Gio has taken the last metadata sample
          // but before its async caller resumes.
          Promise.resolve().then(() =>
            putFile(path, new TextEncoder().encode('external')),
          );
        }
      });
      await expect(writeLayout(layout, force)).rejects.toThrow(/new[.]json/);
      expect(new TextDecoder().decode(files.get('New.json').bytes)).toBe(
        'external',
      );
      expect(recoveryFile('new')).toEqual(layout);
      expect(descriptors.size).toBe(0);
    },
  );

  it('refuses to apply a layout replaced after the last asynchronous sample', async () => {
    let lookups = 0;
    hooks.beforeLookup.mockImplementation((path) => {
      if (path === 'B.json' && ++lookups === 2) {
        Promise.resolve().then(() => replaceExternally(path));
      }
    });
    const result = await applyLayout('B');
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('changed on disk');
    expect(runtimeStatus).not.toHaveBeenCalled();
    expect((await readLayout('B')).layout).toEqual(replacement);
    expect(descriptors.size).toBe(0);
  });

  it('replaces a sticky layout with only the new workspace entries', async () => {
    const layout = {
      name: 'B',
      workspaces: {
        Dev: { windows: [{ command: 'new', monitor: 0, position: 'left' }] },
      },
    };
    await writeLayout(layout, true);
    expect((await readLayout('B')).layout).toEqual(layout);
    expect([...files.keys()]).toEqual(['B.json']);
  });

  it('leaves the original intact if a forced publication fails', async () => {
    hooks.beforeMove.mockImplementationOnce(() => {
      throw new Error('Cannot rename staging file');
    });
    await expect(writeLayout(edited, true)).rejects.toThrow('Cannot rename');
    expect([...files.keys()]).toEqual(['B.json']);
    expect((await readLayout('B')).layout).toEqual(original);
  });

  it('preserves the submission if a forced publication is immediately replaced', async () => {
    hooks.afterMove.mockImplementationOnce(() => replaceExternally('B.json'));
    await expect(writeLayout(edited, true)).rejects.toThrow('changed on disk');
    expect((await readLayout('B')).layout).toEqual(replacement);
    expect(recoveryFile('new')).toEqual(edited);
  });

  it('refuses invalid UTF-8 in a command for read, apply and edit but permits a confirmed delete', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(original));
    bytes[JSON.stringify(original).indexOf('editor')] = 0xff;
    putFile('B.json', bytes);
    const { revision } = await readLayoutFile(fileAt('B.json'));
    await expect(readLayout('B')).rejects.toThrow('UTF-8');
    const result = await applyLayout('B');
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('UTF-8');
    expect(runtimeStatus).not.toHaveBeenCalled();
    await expect(
      updateLayout('B', JSON.stringify(edited), revision),
    ).rejects.toThrow('UTF-8');
    expect(hooks.beforeMove).not.toHaveBeenCalled();
    expect(files.get('B.json').bytes).toEqual(bytes);
    await deleteLayout('B', revision);
    expect(files.size).toBe(0);
  });

  it('preserves a literal replacement character and valid Unicode', async () => {
    const layout = {
      ...original,
      sticky: [{ ...original.sticky[0], title: '🪟 café \uFFFD' }],
    };
    await writeLayout(layout, true);
    const { revision } = await readLayout('B');
    await updateLayout('B', JSON.stringify(layout), revision);
    expect((await readLayout('B')).layout).toEqual(layout);
  });

  it('refuses oversized files before opening a descriptor', async () => {
    putFile('B.json', new Uint8Array(MAX_LAYOUT_BYTES + 1));
    await expect(readLayout('B')).rejects.toThrow('1 MiB');
    expect(hooks.beforeOpen).not.toHaveBeenCalled();
    expect(hooks.readContents).not.toHaveBeenCalled();
  });

  it.each([0, MAX_LAYOUT_BYTES + 1])(
    'stops reading if the file changes to %i bytes',
    async (length) => {
      const file = files.get('B.json');
      const size = file.bytes.length;
      hooks.readContents.mockImplementationOnce(() => {
        file.bytes = new Uint8Array(length);
      });
      await expect(readLayout('B')).rejects.toThrow('changed on disk');
      expect(hooks.readContents).toHaveBeenCalledExactlyOnceWith(
        'B.json',
        size + 1,
      );
      expect(descriptors.size).toBe(0);
    },
  );

  it('checks encoded bytes for every save and preserves the original', async () => {
    const { revision } = await readLayout('B');
    const large = { ...edited, $schema: 'é'.repeat(MAX_LAYOUT_BYTES / 2) };
    const json = JSON.stringify(large);
    expect(json.length).toBeLessThan(MAX_LAYOUT_BYTES);
    await expect(updateLayout('B', json, revision)).rejects.toThrow('1 MiB');
    await expect(writeLayout(large, true)).rejects.toThrow('1 MiB');
    await expect(writeLayout({ ...large, name: 'New' }, false)).rejects.toThrow(
      '1 MiB',
    );
    expect([...files.keys()]).toEqual(['B.json']);
    expect((await readLayout('B')).revision).toBe(revision);
  });

  it('saves a compact document when only the indentation would exceed the limit', async () => {
    const value = { ...original, $schema: '' };
    value.$schema = 'x'.repeat(MAX_LAYOUT_BYTES - JSON.stringify(value).length);
    await writeLayout(value, true);
    expect(files.get('B.json').bytes.length).toBe(MAX_LAYOUT_BYTES);
    expect((await readLayout('B')).layout.$schema.length).toBe(
      value.$schema.length,
    );
  });

  it.each(['FIFO', 'symlink', 'directory'])(
    'never opens a layout replaced by a %s',
    async (type) => {
      files.get('B.json').type = type;
      await expect(readLayout('B')).rejects.toThrow('regular layout file');
      expect(hooks.readContents).not.toHaveBeenCalled();
    },
  );

  it.each(['symlink', 'FIFO'])(
    'rejects a %s swapped in between checking and opening the file',
    async (type) => {
      hooks.beforeOpen.mockImplementationOnce((path) =>
        files.set(path, { type, id: 'changed' }),
      );
      await expect(readLayout('B')).rejects.toThrow('regular layout file');
      expect(hooks.readContents).not.toHaveBeenCalled();
      expect(descriptors.size).toBe(0);
    },
  );

  it('rejects a different regular file swapped just before opening', async () => {
    hooks.beforeOpen.mockImplementationOnce(replaceExternally);
    await expect(readLayout('B')).rejects.toThrow('changed on disk');
    expect(hooks.readContents).not.toHaveBeenCalled();
    expect(descriptors.size).toBe(0);
  });

  it('rejects a replacement during a read', async () => {
    hooks.readContents.mockImplementationOnce(replaceExternally);
    await expect(readLayout('B')).rejects.toThrow('changed on disk');
  });

  it('only exposes complete files and refuses a concurrent creation during staging', async () => {
    const next = { ...original, name: 'New' };
    hooks.beforeWrite.mockImplementationOnce(() => {
      expect(files.has('New.json')).toBe(false);
      putFile('New.json', new TextEncoder().encode(JSON.stringify(next)));
    });
    await expect(
      writeLayout({ ...edited, name: 'New' }, false),
    ).rejects.toThrow('already exists');
    expect((await readLayout('New')).layout).toEqual(next);
  });

  it('does not leave a partial file on a failed write', async () => {
    hooks.beforeWrite.mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    await expect(
      writeLayout({ ...original, name: 'Failed' }, false),
    ).rejects.toThrow('disk full');
    expect([...files.keys()]).toEqual(['B.json']);
  });

  it('does not overwrite a concurrent creation while staging an edit', async () => {
    const { revision } = await readLayout('B');
    hooks.beforeWrite.mockImplementationOnce(() => replaceExternally('B.json'));
    await expect(
      updateLayout('B', JSON.stringify(edited), revision),
    ).rejects.toThrow('changed on disk');
    expect((await readLayout('B')).layout).toEqual(replacement);
    expect([...files.keys()]).toEqual(['B.json']);
  });

  it('keeps all three versions if a writer claims the path just before the publication link', async () => {
    const { revision } = await readLayout('B');
    // Allow the probe, then occupy the public path after the vacancy check.
    hooks.denyLink.mockReturnValueOnce(false).mockImplementationOnce(() => {
      replaceExternally('B.json');
      return false;
    });
    await expect(
      updateLayout('B', JSON.stringify(edited), revision),
    ).rejects.toThrow(/changed on disk.*original[.]json.*new[.]json/);
    expect(hooks.denyLink).toHaveBeenCalledTimes(3);
    expect((await readLayout('B')).layout).toEqual(replacement);
    expect(recoveryFile()).toEqual(original);
    expect(recoveryFile('new')).toEqual(edited);
    expect(files.size).toBe(3);
  });

  it('rejects a successful publication superseded before its completion', async () => {
    const { revision } = await readLayout('B');
    hooks.afterLink.mockImplementationOnce(replaceExternally);
    await expect(
      updateLayout('B', JSON.stringify(edited), revision),
    ).rejects.toThrow(/changed on disk.*original[.]json/);
    expect((await readLayout('B')).layout).toEqual(replacement);
    expect(recoveryFile()).toEqual(original);
  });

  it('rejects bytes read before an inode change within the same microsecond', async () => {
    const handle = files.get('B.json');
    hooks.readContents.mockImplementation((_path, count) => {
      if (count === 1) handle.changedNsec = 123001;
    });
    await expect(readLayout('B')).rejects.toThrow('changed on disk');
    expect(descriptors.size).toBe(0);
  });

  it.each([
    ['delete', 1],
    ['update', 1],
    ['delete', 2],
    ['update', 2],
  ])(
    'retains an equal-size write before EOF during %s verification pass %i',
    async (action, pass) => {
      const { revision } = await readLayout('B');
      const handle = files.get('B.json');
      const bytes = new TextEncoder().encode(
        new TextDecoder().decode(handle.bytes).replace('editor', 'writer'),
      );
      expect(bytes.length).toBe(handle.bytes.length);
      let published = false;
      let changed = false;
      let reads = 0;
      hooks.afterLink.mockImplementationOnce(() => {
        published = true;
      });
      hooks.readContents.mockImplementation((path, count) => {
        if (changed || !path.endsWith('/original.json') || count !== 1) return;
        if (action === 'update' && !published) return;
        if (++reads !== pass) return;
        // Neither timestamp changes, even on the final read before unlink.
        handle.bytes = bytes;
        changed = true;
      });
      if (action === 'delete') {
        await expect(deleteLayout('B', revision)).rejects.toThrow(
          'changed on disk',
        );
        expect((await readLayout('B')).layout.sticky[0].command).toBe('writer');
      } else {
        await expect(
          updateLayout('B', JSON.stringify(edited), revision),
        ).rejects.toThrow(/original[.]json/);
        expect((await readLayout('B')).layout).toEqual(edited);
        expect(recoveryFile().sticky[0].command).toBe('writer');
      }
      expect(changed).toBe(true);
      expect(descriptors.size).toBe(0);
    },
  );

  it.each([
    ['delete', 'checksum'],
    ['update', 'checksum'],
    ['delete', 'unlink'],
    ['update', 'unlink'],
  ])('recovers writes racing %s at the last %s', async (action, phase) => {
    const { revision } = await readLayout('B');
    const writer = files.get('B.json');
    const update = () => {
      writer.bytes = new TextEncoder().encode(
        new TextDecoder().decode(writer.bytes).replace('editor', 'writer'),
      );
      writer.changedNsec = 123002;
    };
    let published = false;
    let samples = 0;
    hooks.afterLink.mockImplementationOnce(() => {
      published = true;
    });
    hooks.readContents.mockImplementation((path, count) => {
      if (
        phase === 'checksum' &&
        path.endsWith('/original.json') &&
        count === 1 &&
        (action === 'delete' || published) &&
        ++samples === 2
      )
        hooks.beforeChecksum.mockImplementationOnce(update);
    });
    hooks.beforeDelete.mockImplementation((path) => {
      if (phase === 'unlink' && path.endsWith('/original.json')) update();
    });
    if (action === 'delete') {
      await expect(deleteLayout('B', revision)).rejects.toThrow(
        'changed on disk',
      );
      expect((await readLayout('B')).layout.sticky[0].command).toBe('writer');
    } else {
      await expect(
        updateLayout('B', JSON.stringify(edited), revision),
      ).rejects.toThrow(/original[.]json/);
      expect((await readLayout('B')).layout).toEqual(edited);
      expect(recoveryFile().sticky[0].command).toBe('writer');
    }
    expect(descriptors.size).toBe(0);
  });

  it.each(['replace', 'modify', 'unlink', 'recreate after delete'])(
    'detects a public change during the last descriptor query (%s)',
    async (action) => {
      const { revision } = await readLayout('B');
      const writer = files.get('B.json');
      let unlinked = false;
      let queries = 0;
      hooks.beforeDelete.mockImplementation((path) => {
        if (files.get(path) === writer) unlinked = true;
      });
      hooks.beforeLookup.mockImplementation((path) => {
        if (!unlinked || !path.startsWith('/proc/self/fd/')) return;
        const handle = descriptors.get(Number(path.split('/').pop()));
        if (handle.file !== writer || ++queries !== 3) return;
        if (action === 'unlink') files.delete('B.json');
        else if (action === 'modify') {
          const current = files.get('B.json');
          current.bytes = new TextEncoder().encode(
            new TextDecoder().decode(current.bytes).replace('editor', 'writer'),
          );
          current.changedNsec = 123001;
        } else replaceExternally('B.json');
      });
      if (action === 'recreate after delete') {
        await expect(deleteLayout('B', revision)).rejects.toThrow(
          /original[.]json/,
        );
      } else {
        await expect(
          updateLayout('B', JSON.stringify(edited), revision),
        ).rejects.toThrow(/original[.]json.*new[.]json/);
        expect(recoveryFile('new')).toEqual(edited);
      }
      if (action === 'unlink') expect(files.has('B.json')).toBe(false);
      else {
        const current = (await readLayout('B')).layout;
        if (action === 'modify')
          expect(current.sticky[0].command).toBe('writer');
        else expect(current).toEqual(replacement);
      }
      expect(recoveryFile()).toEqual(original);
      expect(descriptors.size).toBe(0);
    },
  );

  it.each(['replace', 'modify', 'unlink'])(
    'reports a late public change (%s) and retains the original and proposed edit',
    async (action) => {
      const { revision } = await readLayout('B');
      let published = false;
      let changed = false;
      hooks.afterLink.mockImplementationOnce(() => {
        published = true;
      });
      const supersede = () => {
        if (changed) return;
        if (action === 'modify')
          files.get('B.json').bytes = new TextEncoder().encode(
            JSON.stringify(replacement),
          );
        else replaceExternally('B.json');
        changed = true;
      };
      hooks.readContents.mockImplementation((path) => {
        if (action !== 'unlink' && published && path.endsWith('/original.json'))
          supersede();
      });
      hooks.beforeDelete.mockImplementation((path) => {
        if (action === 'unlink' && path.endsWith('/original.json')) supersede();
      });
      await expect(
        updateLayout('B', JSON.stringify(edited), revision),
      ).rejects.toThrow(/changed on disk.*original[.]json.*new[.]json/);
      expect(changed).toBe(true);
      expect((await readLayout('B')).layout).toEqual(replacement);
      expect(recoveryFile()).toEqual(original);
      expect(recoveryFile('new')).toEqual(edited);
      expect(descriptors.size).toBe(0);
    },
  );

  it.each([
    ['update', 'EOF', 'ctime'],
    ['delete', 'EOF', 'etag'],
    ['update', 'confirmation', 'etag'],
    ['delete', 'confirmation', 'ctime'],
  ])(
    'recovers writes after unlink during %s at %s with only a new %s',
    async (action, stage, metadata) => {
      const { revision } = await readLayout('B');
      const writer = files.get('B.json');
      const bytes = new TextEncoder().encode(
        new TextDecoder().decode(writer.bytes).replace('editor', 'writer'),
      );
      expect(bytes.length).toBe(writer.bytes.length);
      let removed = false;
      let changed = false;
      const write = () => {
        if (!removed || changed) return;
        writer.bytes = bytes;
        if (metadata === 'ctime') writer.changedNsec = 123001;
        else writer.etag = 'later';
        changed = true;
      };
      hooks.beforeDelete.mockImplementation((path) => {
        if (path.endsWith('/original.json')) removed = true;
      });
      hooks.readContents.mockImplementation((path, count) => {
        if (stage === 'EOF' && path.endsWith('/original.json') && count === 1)
          write();
      });
      hooks.beforeLookup.mockImplementation((path) => {
        if (stage === 'confirmation' && path === 'B.json') write();
      });
      if (action === 'delete') {
        await expect(deleteLayout('B', revision)).rejects.toThrow(
          'changed on disk',
        );
        expect((await readLayout('B')).layout.sticky[0].command).toBe('writer');
      } else {
        await expect(
          updateLayout('B', JSON.stringify(edited), revision),
        ).rejects.toThrow(/original[.]json.*new[.]json/);
        expect((await readLayout('B')).layout).toEqual(edited);
        expect(recoveryFile().sticky[0].command).toBe('writer');
        expect(recoveryFile('new')).toEqual(edited);
      }
      expect(changed).toBe(true);
      expect(descriptors.size).toBe(0);
    },
  );

  it.each([
    ['delete', 'prefix'],
    ['update', 'prefix'],
    ['delete', 'oversized'],
    ['update', 'oversized'],
    ['delete', 'equal size'],
    ['update', 'equal size'],
  ])(
    'retries a changing recovery source for %s (%s)',
    async (action, variant) => {
      const { revision } = await readLayout('B');
      const writer = files.get('B.json');
      const encoded = JSON.stringify(replacement);
      const final = new TextEncoder().encode(
        variant === 'oversized'
          ? encoded.padEnd(MAX_LAYOUT_BYTES + 10)
          : encoded,
      );
      hooks.beforeDelete.mockImplementation((path) => {
        if (files.get(path) !== writer) return;
        writer.bytes =
          variant === 'equal size' ? final.slice() : final.slice(0, -1);
        if (variant === 'equal size') writer.bytes[0] = 32;
      });
      // The original descriptor stays open after unlink. Its writer completes
      // the document after the first copy has read its last byte.
      hooks.afterCopy.mockImplementationOnce(() => {
        writer.bytes = final;
        if (variant === 'equal size') writer.changedNsec = 123001;
      });
      if (action === 'delete') {
        await expect(deleteLayout('B', revision)).rejects.toThrow(
          /changed on disk|1 MiB/,
        );
        const saved = files.get('B.json').bytes;
        expect(saved.length).toBe(final.length);
        expect(JSON.parse(new TextDecoder().decode(saved))).toEqual(
          replacement,
        );
        expect([...files.keys()]).toEqual(['B.json']);
      } else {
        await expect(
          updateLayout('B', JSON.stringify(edited), revision),
        ).rejects.toThrow(/original[.]json.*new[.]json/);
        expect((await readLayout('B')).layout).toEqual(edited);
        expect(recoveryFile()).toEqual(replacement);
        expect(recoveryFile('new')).toEqual(edited);
      }
      expect(hooks.afterCopy).toHaveBeenCalledTimes(2);
      expect(descriptors.size).toBe(0);
    },
  );

  it.each(['delete', 'update'])(
    'never publishes an unstable recovery copy during %s',
    async (action) => {
      const { revision } = await readLayout('B');
      const writer = files.get('B.json');
      hooks.beforeDelete.mockImplementation((path) => {
        if (files.get(path) === writer)
          writer.bytes = new TextEncoder().encode('{"name":');
      });
      hooks.afterCopy.mockImplementation(() => {
        writer.bytes = Uint8Array.from([...writer.bytes, 32]);
      });
      const operation =
        action === 'delete'
          ? deleteLayout('B', revision)
          : updateLayout('B', JSON.stringify(edited), revision);
      await expect(operation).rejects.toThrow(/original[.]json.*partial copy/);
      expect(hooks.afterCopy).toHaveBeenCalledTimes(2);
      if (action === 'delete') {
        expect(files.has('B.json')).toBe(false);
      } else {
        expect((await readLayout('B')).layout).toEqual(edited);
        expect(recoveryFile('new')).toEqual(edited);
      }
      expect(descriptors.size).toBe(0);
    },
  );

  it('checks the length of a successful recovery copy before using it', async () => {
    const { revision } = await readLayout('B');
    const writer = files.get('B.json');
    hooks.beforeDelete.mockImplementation((path) => {
      if (files.get(path) === writer)
        writer.bytes = new TextEncoder().encode(JSON.stringify(replacement));
    });
    hooks.afterCopy.mockImplementationOnce((target) => {
      files.get(target).bytes = writer.bytes.slice(0, 4);
    });
    await expect(deleteLayout('B', revision)).rejects.toThrow(
      'changed on disk',
    );
    expect((await readLayout('B')).layout).toEqual(replacement);
    expect(descriptors.size).toBe(0);
  });

  it('does not restore a partial copy as the public layout if recovery fails', async () => {
    const { revision } = await readLayout('B');
    hooks.beforeDelete.mockImplementation((path) => {
      if (path.endsWith('/original.json'))
        files.get(path).bytes = new TextEncoder().encode('changed');
    });
    hooks.beforeCopy.mockImplementation((path) => {
      putFile(path, new TextEncoder().encode('par'));
      throw new Error('disk full');
    });
    await expect(deleteLayout('B', revision)).rejects.toThrow(
      /partial copy.*disk full/,
    );
    expect(files.has('B.json')).toBe(false);
    expect(descriptors.size).toBe(0);
  });

  it('compares published bytes even when decoding would hide a change', async () => {
    const { revision } = await readLayout('B');
    hooks.afterLink.mockImplementationOnce((path) => {
      const file = files.get(path);
      file.bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...file.bytes]);
    });
    await expect(
      updateLayout('B', JSON.stringify(edited), revision),
    ).rejects.toThrow(/original[.]json.*new[.]json/);
    expect(recoveryFile()).toEqual(original);
    expect(recoveryFile('new')).toEqual(edited);
  });

  it('retains writes made through an open handle to the isolated original during publication', async () => {
    const { revision } = await readLayout('B');
    const handle = files.get('B.json');
    hooks.afterLink.mockImplementationOnce(() => {
      handle.bytes = new TextEncoder().encode(JSON.stringify(replacement));
    });
    await expect(
      updateLayout('B', JSON.stringify(edited), revision),
    ).rejects.toThrow(/original[.]json/);
    expect((await readLayout('B')).layout).toEqual(edited);
    expect(recoveryFile()).toEqual(replacement);
  });

  it('checks the contents as well as the inode after publication', async () => {
    const { revision } = await readLayout('B');
    hooks.afterLink.mockImplementationOnce((path) => {
      files.get(path).bytes = new TextEncoder().encode(
        JSON.stringify(replacement),
      );
    });
    await expect(
      updateLayout('B', JSON.stringify(edited), revision),
    ).rejects.toThrow('changed on disk');
    expect((await readLayout('B')).layout).toEqual(replacement);
    expect(recoveryFile()).toEqual(original);
  });

  it.each(['delete', 'update'])(
    'restores the file swapped before %s despite an identical ETag',
    async (action) => {
      const { revision } = await readLayout('B');
      hooks.beforeMove.mockImplementationOnce(replaceExternally);
      await expect(
        action === 'delete'
          ? deleteLayout('B', revision)
          : updateLayout('B', JSON.stringify(edited), revision),
      ).rejects.toThrow('changed on disk');
      expect((await readLayout('B')).layout).toEqual(replacement);
      expect([...files.keys()]).toEqual(['B.json']);
    },
  );

  it.each(['delete', 'update'])(
    'preserves every version if a file is recreated during %s',
    async (action) => {
      const { revision } = await readLayout('B');
      hooks.afterMove.mockImplementationOnce(replaceExternally);
      await expect(
        action === 'delete'
          ? deleteLayout('B', revision)
          : updateLayout('B', JSON.stringify(edited), revision),
      ).rejects.toThrow(/changed on disk.*original[.]json/);
      expect((await readLayout('B')).layout).toEqual(replacement);
      expect(recoveryFile()).toEqual(original);
      if (action === 'update') expect(recoveryFile('new')).toEqual(edited);
      else expect(files.size).toBe(2);
    },
  );

  it.each([
    ['delete', 'replace'],
    ['update', 'replace'],
    ['delete', 'unlink'],
    ['update', 'unlink'],
    ['delete', 'identical copy'],
    ['update', 'identical copy'],
    ['delete', 'symlink'],
    ['update', 'symlink'],
  ])(
    'keeps the private original when the restored path changes during %s (%s)',
    async (action, change) => {
      const { revision } = await readLayout('B');
      const isolated = files.get('B.json');
      // A change during isolation triggers rollback before publishing an edit.
      hooks.afterMove.mockImplementationOnce(() => {
        isolated.etag = 'changed';
      });
      let external;
      hooks.afterLink.mockImplementationOnce((target) => {
        // ln succeeded, but the extension has not resumed after wait_async.
        if (change === 'unlink') files.delete(target);
        else if (change === 'identical copy') {
          putFile(target, isolated.bytes.slice());
          files.get(target).etag = isolated.etag;
        } else if (change === 'symlink') {
          files.set(target, { type: 'symlink', id: 'link' });
        } else replaceExternally(target);
        external = files.get(target);
      });
      const pending =
        action === 'delete'
          ? deleteLayout('B', revision)
          : updateLayout('B', JSON.stringify(edited), revision);
      await expect(pending).rejects.toThrow(/changed on disk.*original[.]json/);
      expect(hooks.afterLink).toHaveBeenCalledExactlyOnceWith('B.json');
      expect(files.get('B.json')).toBe(external);
      expect([...files.values()]).toContain(isolated);
      expect(recoveryFile()).toEqual(original);
      if (action === 'update') expect(recoveryFile('new')).toEqual(edited);
      expect(descriptors.size).toBe(0);
    },
  );

  it('keeps the public original in place on a filesystem without hard links', async () => {
    const snapshot = await readLayout('B');
    hooks.denyLink.mockReturnValue(true);
    await expect(
      updateLayout('B', JSON.stringify(edited), snapshot.revision),
    ).rejects.toThrow('hard links');
    expect(hooks.beforeMove).not.toHaveBeenCalled();
    expect(await readLayout('B')).toEqual(snapshot);
    expect([...files.keys()]).toEqual(['B.json']);
  });

  it('restores the original if the final workspace check fails', async () => {
    const { revision } = await readLayout('B');
    const verify = () => {
      throw new Error('Reopen Remap');
    };
    await expect(
      updateLayout('B', JSON.stringify(edited), revision, verify),
    ).rejects.toThrow('Reopen Remap');
    expect(await readLayout('B')).toEqual({ layout: original, revision });
    expect([...files.keys()]).toEqual(['B.json']);
  });

  it('rejects redirecting an edit of A.json into B.json', async () => {
    files.set('A.json', files.get('B.json'));
    await expect(readLayout('A')).rejects.toThrow(
      'Layout name must match the file name: A',
    );
    await expect(
      updateLayout('A', JSON.stringify(original), 'initial'),
    ).rejects.toThrow('must match');
    expect((await readLayout('B')).layout).toEqual(original);
  });

  it.each(['edit', 'remap', 'delete'])(
    'refuses %s after replacement with identical bytes and ETag',
    async (action) => {
      const { revision } = await readLayout('B');
      const previous = files.get('B.json');
      putFile('B.json', previous.bytes.slice());
      const other = files.get('B.json');
      expect(other.etag).toBe(previous.etag);
      expect(other.id).not.toBe(previous.id);
      const checkDestinations = vi.fn();
      const operation =
        action === 'delete'
          ? deleteLayout('B', revision)
          : updateLayout(
              'B',
              JSON.stringify(edited),
              revision,
              action === 'remap' ? checkDestinations : undefined,
            );
      await expect(operation).rejects.toThrow('changed on disk');
      expect(checkDestinations).not.toHaveBeenCalled();
      expect(hooks.beforeMove).not.toHaveBeenCalled();
      expect(files.get('B.json')).toBe(other);
      expect((await readLayout('B')).revision).not.toBe(revision);
    },
  );

  it.each(['delete', 'update'])(
    'restores an identical replacement swapped during %s before isolation',
    async (action) => {
      const { revision } = await readLayout('B');
      let swapped;
      hooks.beforeMove.mockImplementationOnce((path) => {
        putFile(path, files.get(path).bytes.slice());
        swapped = files.get(path);
      });
      await expect(
        action === 'delete'
          ? deleteLayout('B', revision)
          : updateLayout('B', JSON.stringify(edited), revision),
      ).rejects.toThrow('changed on disk');
      expect(files.get('B.json')).toBe(swapped);
      expect((await readLayout('B')).layout).toEqual(original);
    },
  );

  it('rejects a changed payload even if both inode and ETag stay the same', async () => {
    const { revision } = await readLayout('B');
    const file = files.get('B.json');
    file.bytes = new TextEncoder().encode(
      new TextDecoder().decode(file.bytes).replace('editor', 'writer'),
    );
    await expect(deleteLayout('B', revision)).rejects.toThrow(
      'changed on disk',
    );
    expect((await readLayout('B')).layout.sticky[0].command).toBe('writer');
    expect(hooks.beforeMove).not.toHaveBeenCalled();
  });

  it('rejects stale edits even when the ETag is reused', async () => {
    const { revision } = await readLayout('B');
    const tag = files.get('B.json').etag;
    await updateLayout('B', JSON.stringify(edited), revision);
    expect(files.get('B.json').etag).toBe(tag);
    await expect(
      updateLayout('B', JSON.stringify(original), revision),
    ).rejects.toThrow('changed on disk');
    expect((await readLayout('B')).layout).toEqual(edited);
  });

  it('binds a delete confirmation to the listed bytes even if a replacement reuses the ETag', async () => {
    const { revision } = await readLayout('B');
    const tag = files.get('B.json').etag;
    await writeLayout(replacement, true);
    expect(files.get('B.json').etag).toBe(tag);
    await expect(deleteLayout('B', revision)).rejects.toThrow(
      'changed on disk',
    );
    await expect(deleteLayout('B', '')).rejects.toThrow('Refresh');
    const snapshot = await readLayout('B');
    expect(snapshot.layout).toEqual(replacement);
    expect(await deleteLayout('B', snapshot.revision)).toBe('B.json');
    expect(files.has('B.json')).toBe(false);
  });

  it('does not recreate a deleted layout or allow a missing revision', async () => {
    await expect(
      updateLayout('B', JSON.stringify(original), ''),
    ).rejects.toThrow('Reload');
    const { revision } = await readLayout('B');
    files.delete('B.json');
    await expect(
      updateLayout('B', JSON.stringify(original), revision),
    ).rejects.toThrow('Reload');
    expect(files.has('B.json')).toBe(false);
  });

  it('allows remapping a valid layout without captured windows', async () => {
    const empty = { name: 'B', workspaces: { Old: { windows: [] } } };
    await writeLayout(empty, true);
    const newLayout = { name: 'B', workspaces: { New: { windows: [] } } };
    await updateLayout(
      'B',
      JSON.stringify(newLayout),
      (await readLayout('B')).revision,
    );
    expect((await readLayout('B')).layout).toEqual(newLayout);
  });
});
