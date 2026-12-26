import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  capturedWindowDetails,
  launchCommandForApp,
  getWindows,
  getWorkspaceNames,
  layoutExists,
  writeLayout,
} = vi.hoisted(() => ({
  capturedWindowDetails: vi.fn(),
  launchCommandForApp: vi.fn(),
  getWindows: vi.fn(),
  getWorkspaceNames: vi.fn(),
  layoutExists: vi.fn(),
  writeLayout: vi.fn(),
}));

vi.mock('../src/extension/desktop-entry.js', () => ({ launchCommandForApp }));

vi.mock('../src/extension/layout-store.js', () => ({
  layoutExists,
  writeLayout,
}));

vi.mock('../src/extension/paths.js', () => ({
  schemaUri: () => 'file:///schema/workspace-layout.schema.json',
}));

vi.mock('../src/extension/shell.js', () => ({
  capturedWindowDetails,
  getWindows,
  getMonitorRect: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
  getWorkspaceNames,
  isStickyWindow: (window) => Boolean(window.sticky),
}));

const { captureLayout, previewCapture, saveCapture } =
  await import('../src/extension/capture-service.js');

describe('captureLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    launchCommandForApp.mockResolvedValue('gnome-terminal');
    getWindows.mockReturnValue([]);
    getWorkspaceNames.mockReturnValue(['Workspace 1']);
  });

  it('checks filename bytes before looking up any files or windows', async () => {
    const preview = await previewCapture('🪟'.repeat(63), false, true);
    expect(preview.errors[0]).toContain('250 UTF-8 bytes');
    expect(layoutExists).not.toHaveBeenCalled();
    expect(getWindows).not.toHaveBeenCalled();
  });

  it('rejects a capture that amplifies one large desktop command across many windows', async () => {
    layoutExists.mockReturnValue(true);
    getWindows.mockReturnValue(
      Array.from({ length: 1024 }, () => ({ sticky: true })),
    );
    capturedWindowDetails.mockReturnValue({
      appId: 'sample.desktop',
      title: 'sample',
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 800, height: 600 },
    });
    launchCommandForApp.mockResolvedValue('sample ' + 'a'.repeat(153600));
    const result = await captureLayout('test', false, true);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('32 MiB');
    expect(launchCommandForApp).toHaveBeenCalledOnce();
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('collects all window state before I/O and resolves each app only once per preview', async () => {
    layoutExists.mockReturnValue(false);
    const windows = ['a.desktop', 'b.desktop', 'a.desktop'].map(
      (appId, index) => ({
        appId,
        title: 'Window ' + index,
        get_workspace: () => ({ index: () => 0 }),
      }),
    );
    getWindows.mockReturnValue(windows);
    capturedWindowDetails.mockImplementation(({ appId, title }) => ({
      appId,
      title,
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 900, height: 600 },
    }));
    launchCommandForApp.mockImplementation(async (appId) => {
      windows[2].title = 'Later title';
      windows[2].minimized = true;
      return 'open ' + appId;
    });
    const preview = await previewCapture('test', false, false);
    const captured = preview.layout.workspaces['Workspace 1'].windows;
    expect(captured.map(({ title }) => title)).toEqual([
      'Window 0',
      'Window 1',
      'Window 2',
    ]);
    expect(captured.map(({ command }) => command)).toEqual([
      'open a.desktop',
      'open b.desktop',
      'open a.desktop',
    ]);
    expect(launchCommandForApp).toHaveBeenCalledTimes(2);
    launchCommandForApp.mockResolvedValue('changed');
    const next = await previewCapture('test', true, false);
    expect(launchCommandForApp).toHaveBeenCalledTimes(4);
    expect(next.layout.workspaces['Workspace 1'].windows[2].command).toBe(
      'changed',
    );
  });

  it('cancels pending desktop lookup without saving or consulting the next app', async () => {
    layoutExists.mockReturnValue(false);
    getWindows.mockReturnValue([{ sticky: true }, { sticky: true }]);
    const details = {
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 900, height: 600 },
      title: 'Window',
    };
    capturedWindowDetails
      .mockReturnValueOnce({ ...details, appId: 'a.desktop' })
      .mockReturnValueOnce({ ...details, appId: 'b.desktop' });
    let cancelled = false;
    const request = { is_cancelled: () => cancelled };
    launchCommandForApp.mockImplementationOnce(async () => {
      cancelled = true;
      return 'ignored';
    });
    const response = await captureLayout('test', false, false, request);
    expect(response.errors.join(' ')).toMatch(/cancelled/);
    expect(launchCommandForApp).toHaveBeenCalledExactlyOnceWith(
      'a.desktop',
      request,
    );
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('rejects ambiguous capture names before replacing an existing file', async () => {
    getWorkspaceNames.mockReturnValue(['Dev', 'Dev']);
    layoutExists.mockReturnValue(true);
    const preview = await previewCapture('trabalho', false, true);
    expect(preview.errors[0]).toContain('Duplicate workspace names: Dev');
    expect(preview.layout).toBeUndefined();
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it.each([{ title: 123 }, { label: null }, { minimized: 'true' }])(
    'rejects malformed optional fields before replacing a file %j',
    async (fields) => {
      const layout = {
        name: 'trabalho',
        workspaces: {},
        sticky: [
          { command: 'editor', monitor: 0, position: 'full', ...fields },
        ],
      };
      expect((await saveCapture(JSON.stringify(layout), true)).ok).toBe(false);
      expect(writeLayout).not.toHaveBeenCalled();
    },
  );

  it.each([
    { name: '🪟'.repeat(63) },
    { name: '\ud800' },
    { name: 'file\udfff' },
    { command: 'editor\u0000 --profile work' },
    { command: 'editor\ud800' },
    { appId: 'editor.desktop\u0000suffix' },
    { timeoutMs: 4_294_967_296 },
  ])(
    'rejects unsafe JSON before a forced save touches any path %j',
    async ({ name = 'sample', ...fields }) => {
      const selected = {
        name,
        workspaces: {},
        sticky: [
          { command: 'editor', monitor: 0, position: 'full', ...fields },
        ],
      };
      const response = await saveCapture(JSON.stringify(selected), true);
      expect(response.ok).toBe(false);
      expect(layoutExists).not.toHaveBeenCalled();
      expect(writeLayout).not.toHaveBeenCalled();
    },
  );

  it('rejects an existing layout without force', async () => {
    layoutExists.mockReturnValue(true);

    expect(await captureLayout('trabalho', false, false)).toEqual({
      ok: false,
      errors: [
        'Layout already exists: trabalho. Use --force to replace it or choose another name.',
      ],
      messages: [],
    });
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('replaces an existing layout with force', async () => {
    layoutExists.mockReturnValue(true);
    writeLayout.mockReturnValue('/layouts/trabalho.json');
    getWindows.mockReturnValue([{ get_workspace: () => ({ index: () => 0 }) }]);
    capturedWindowDetails.mockReturnValue({
      appId: 'org.gnome.Terminal.desktop',
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Terminal',
      wmClass: 'org.gnome.Terminal',
    });

    expect(await captureLayout('trabalho', false, true)).toEqual({
      ok: true,
      errors: [],
      messages: ['Wrote /layouts/trabalho.json'],
    });
    expect(writeLayout).toHaveBeenCalledWith(
      {
        $schema: 'file:///schema/workspace-layout.schema.json',
        name: 'trabalho',
        workspaces: {
          'Workspace 1': {
            windows: [
              {
                appId: 'org.gnome.Terminal.desktop',
                command: 'gnome-terminal',
                label: 'Terminal',
                match: {
                  appId: 'org.gnome.Terminal.desktop',
                  wmClass: 'org.gnome.Terminal',
                },
                monitor: 0,
                position: 'full',
                title: 'Terminal',
              },
            ],
          },
        },
      },
      true,
      null,
    );
  });

  it('previews a valid capture without writing a layout', async () => {
    layoutExists.mockReturnValue(false);
    getWindows.mockReturnValue([{ get_workspace: () => ({ index: () => 0 }) }]);
    capturedWindowDetails.mockReturnValue({
      appId: 'org.gnome.Ptyxis.desktop',
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Terminal',
    });

    const preview = await previewCapture('trabalho', false, false);

    expect(preview.ok).toBe(true);
    expect(preview.layout.workspaces['Workspace 1'].windows).toHaveLength(1);
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it.each(['constructor', '__proto__', 'toString'])(
    'previews a capture in a workspace named %s',
    async (name) => {
      layoutExists.mockReturnValue(false);
      getWorkspaceNames.mockReturnValue([name]);
      getWindows.mockReturnValue([
        { get_workspace: () => ({ index: () => 0 }) },
      ]);
      capturedWindowDetails.mockReturnValue({
        appId: 'org.gnome.Ptyxis.desktop',
        monitorIndex: 0,
        rect: { x: 0, y: 0, width: 1920, height: 1080 },
        title: 'Terminal',
      });

      const preview = await previewCapture('trabalho', false, false);

      expect(preview.ok).toBe(true);
      expect(Object.hasOwn(preview.layout.workspaces, name)).toBe(true);
      expect(preview.layout.workspaces[name].windows).toHaveLength(1);
      expect(
        JSON.parse(JSON.stringify(preview.layout)).workspaces[name].windows,
      ).toHaveLength(1);
      expect(Object.hasOwn(Object.prototype, 'windows')).toBe(false);
      expect(writeLayout).not.toHaveBeenCalled();
    },
  );

  it('filters preview candidates and preserves minimized and sticky state', async () => {
    layoutExists.mockReturnValue(false);
    getWindows.mockReturnValue([
      { get_workspace: () => ({ index: () => 0 }) },
      { skip_taskbar: true },
      { minimized: true, sticky: true },
    ]);
    capturedWindowDetails.mockReturnValue({
      appId: 'org.gnome.Ptyxis.desktop',
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Terminal',
    });

    const visible = await previewCapture('trabalho', false, false);
    expect(visible.layout.workspaces['Workspace 1'].windows).toHaveLength(1);
    expect(visible.layout.sticky).toBeUndefined();

    const all = await previewCapture('trabalho', true, false);
    expect(all.ok).toBe(true);
    expect(all.layout.sticky).toHaveLength(1);
    expect(all.layout.sticky[0].minimized).toBe(true);
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('does not expose a replaceable preview when a forced capture is incomplete', async () => {
    layoutExists.mockReturnValue(true);
    getWindows.mockReturnValue([
      { get_workspace: () => ({ index: () => 0 }) },
      {},
    ]);
    capturedWindowDetails
      .mockReturnValueOnce({
        appId: 'org.gnome.Ptyxis.desktop',
        monitorIndex: 0,
        rect: { x: 0, y: 0, width: 1920, height: 1080 },
        title: 'Terminal',
      })
      .mockReturnValueOnce({
        monitorIndex: 0,
        rect: { x: 0, y: 0, width: 1920, height: 1080 },
        title: 'Unidentified window',
      });

    const preview = await previewCapture('trabalho', false, true);

    expect(preview.ok).toBe(false);
    expect(preview.layout).toBeUndefined();
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('rejects an oversized selection before parsing or replacing an existing file', async () => {
    const response = await saveCapture(' '.repeat(1024 * 1024 + 1), true);
    expect(response.ok).toBe(false);
    expect(response.errors.join(' ')).toContain('1 MiB');
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('saves a confirmed layout without recapturing live windows', async () => {
    layoutExists.mockReturnValue(false);
    writeLayout.mockReturnValue('/layouts/trabalho.json');
    const selected = {
      name: 'trabalho',
      workspaces: {},
      sticky: [
        { command: 'ptyxis --new-window', monitor: 0, position: 'left' },
      ],
    };

    expect(await saveCapture(JSON.stringify(selected), false)).toEqual({
      ok: true,
      errors: [],
      messages: ['Wrote /layouts/trabalho.json'],
    });
    expect(writeLayout).toHaveBeenCalledWith(selected, false, null);
    expect(getWindows).not.toHaveBeenCalled();
  });

  it('checks overwrite protection again when saving after a preview', async () => {
    const selected = JSON.stringify({
      name: 'trabalho',
      workspaces: {},
      sticky: [
        { command: 'ptyxis --new-window', monitor: 0, position: 'left' },
      ],
    });
    layoutExists.mockReturnValue(true);

    expect((await saveCapture(selected, false)).ok).toBe(false);
    expect(writeLayout).not.toHaveBeenCalled();

    expect((await saveCapture(selected, true)).ok).toBe(true);
    expect(writeLayout).toHaveBeenCalledTimes(1);
  });

  it.each([
    'not JSON',
    JSON.stringify({ name: 'trabalho', workspaces: {} }),
    JSON.stringify({ name: 'trabalho', workspaces: { Code: { windows: [] } } }),
    JSON.stringify({
      name: 'trabalho',
      workspaces: {},
      sticky: [{ monitor: 0 }],
    }),
  ])(
    'does not replace a layout with an invalid or empty selection: %s',
    async (selected) => {
      layoutExists.mockReturnValue(true);

      expect((await saveCapture(selected, true)).ok).toBe(false);
      expect(writeLayout).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])('captures a new name with force=%s', async (force) => {
    layoutExists.mockReturnValue(false);
    writeLayout.mockReturnValue('/layouts/new.json');
    getWindows.mockReturnValue([{ get_workspace: () => ({ index: () => 0 }) }]);
    capturedWindowDetails.mockReturnValue({
      appId: 'org.gnome.Calculator.desktop',
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Calculator',
    });
    expect((await captureLayout('new', false, force)).ok).toBe(true);
    expect(writeLayout).toHaveBeenCalledOnce();
  });

  it('sends only the fresh capture for a forced replacement', async () => {
    layoutExists.mockReturnValue(true);
    writeLayout.mockReturnValue('/layouts/trabalho.json');
    getWindows.mockReturnValue([{ get_workspace: () => ({ index: () => 0 }) }]);
    capturedWindowDetails.mockReturnValue({
      appId: 'org.gnome.Calculator.desktop',
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Calculator',
    });
    expect((await captureLayout('trabalho', false, false)).ok).toBe(false);
    expect(writeLayout).not.toHaveBeenCalled();
    expect((await captureLayout('trabalho', false, true)).ok).toBe(true);
    const [stored, replace] = writeLayout.mock.calls[0];
    expect(replace).toBe(true);
    expect(stored.name).toBe('trabalho');
    expect(Object.keys(stored.workspaces)).toEqual(['Workspace 1']);
    expect(stored.sticky).toBeUndefined();
    expect(stored.workspaces['Workspace 1'].windows).toHaveLength(1);
    expect(writeLayout).toHaveBeenCalledOnce();
  });

  it.each([undefined, 'org.example.OnlyClass'])(
    'preserves the existing layout without an app ID (class %s)',
    async (wmClass) => {
      layoutExists.mockReturnValue(true);
      getWindows.mockReturnValue([{}]);
      capturedWindowDetails.mockReturnValue({
        wmClass,
        monitorIndex: 0,
        rect: { x: 0, y: 0, width: 1920, height: 1080 },
        title: 'Unidentified window',
      });

      expect(await captureLayout('trabalho', false, true)).toEqual({
        ok: false,
        errors: [
          'Skipped window without app id or command: Unidentified window',
        ],
        messages: [],
      });
      expect(launchCommandForApp).not.toHaveBeenCalled();
      expect(writeLayout).not.toHaveBeenCalled();
    },
  );

  it('writes a new layout after skipping an invalid window', async () => {
    layoutExists.mockReturnValue(false);
    writeLayout.mockReturnValue('/layouts/trabalho.json');
    getWindows.mockReturnValue([
      { get_workspace: () => ({ index: () => 0 }) },
      { get_workspace: () => ({ index: () => 0 }) },
    ]);
    capturedWindowDetails
      .mockReturnValueOnce({
        appId: 'org.gnome.Terminal.desktop',
        monitorIndex: 0,
        rect: { x: 0, y: 0, width: 1920, height: 1080 },
        title: 'Terminal',
        wmClass: 'org.gnome.Terminal',
      })
      .mockReturnValueOnce({
        monitorIndex: 0,
        rect: { x: 0, y: 0, width: 1920, height: 1080 },
        title: 'Unidentified window',
      });

    expect(await captureLayout('trabalho', false, false)).toEqual({
      ok: false,
      errors: ['Skipped window without app id or command: Unidentified window'],
      messages: ['Wrote /layouts/trabalho.json'],
    });
    expect(writeLayout).toHaveBeenCalledTimes(1);
    expect(writeLayout).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'trabalho' }),
      false,
      null,
    );
  });

  it('does not write a new layout when every window is invalid', async () => {
    layoutExists.mockReturnValue(false);
    getWindows.mockReturnValue([{}]);
    capturedWindowDetails.mockReturnValue({
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Unidentified window',
    });

    expect(await captureLayout('trabalho', false, false)).toEqual({
      ok: false,
      errors: [
        'Skipped window without app id or command: Unidentified window',
        'layout must define at least one workspace or sticky window',
      ],
      messages: [],
    });
    expect(writeLayout).not.toHaveBeenCalled();
  });
});
