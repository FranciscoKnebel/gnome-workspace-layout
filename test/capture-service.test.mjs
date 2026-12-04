import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  capturedWindowDetails,
  getWindows,
  getWorkspaceName,
  getWorkspaceNames,
  layoutExists,
  writeLayout,
} = vi.hoisted(() => ({
  capturedWindowDetails: vi.fn(),
  getWindows: vi.fn(),
  getWorkspaceName: vi.fn(),
  getWorkspaceNames: vi.fn(),
  layoutExists: vi.fn(),
  writeLayout: vi.fn(),
}));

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
  getWorkspaceName,
  getWorkspaceNames,
  isStickyWindow: () => false,
}));

const { captureLayout } = await import('../src/extension/capture-service.js');

describe('captureLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getWindows.mockReturnValue([]);
    getWorkspaceName.mockReturnValue('Workspace 1');
    getWorkspaceNames.mockReturnValue(['Workspace 1']);
  });

  it('rejects an existing layout without force', () => {
    layoutExists.mockReturnValue(true);

    expect(captureLayout('trabalho', false, false)).toEqual({
      ok: false,
      errors: [
        'Layout already exists: trabalho. Use --force to replace it or choose another name.',
      ],
      messages: [],
    });
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('rejects duplicate workspace names before capturing', () => {
    layoutExists.mockReturnValue(false);
    getWorkspaceNames.mockReturnValue(['Work', 'Work']);

    expect(captureLayout('trabalho', false, false)).toEqual({
      ok: false,
      errors: [
        'Duplicate workspace names: Work. Rename the workspaces so each name is unique before capturing.',
      ],
      messages: [],
    });
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('captures workspace names that collide with object properties', () => {
    layoutExists.mockReturnValue(false);
    writeLayout.mockReturnValue('/layouts/trabalho.json');
    getWorkspaceNames.mockReturnValue(['__proto__', 'constructor']);
    getWorkspaceName.mockImplementation((workspace) => workspace.name);
    getWindows.mockReturnValue([
      { get_workspace: () => ({ name: '__proto__' }) },
      { get_workspace: () => ({ name: 'constructor' }) },
    ]);
    capturedWindowDetails.mockReturnValue({
      command: 'gnome-terminal',
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Terminal',
      wmClass: 'org.gnome.Terminal',
    });

    expect(captureLayout('trabalho', false, false)).toEqual({
      ok: true,
      errors: [],
      messages: ['Wrote /layouts/trabalho.json'],
    });

    const layout = writeLayout.mock.calls[0][1];
    expect(
      Object.prototype.hasOwnProperty.call(layout.workspaces, '__proto__'),
    ).toBe(true);
    expect(
      Object.prototype.hasOwnProperty.call(layout.workspaces, 'constructor'),
    ).toBe(true);
    expect(layout.workspaces['__proto__'].windows).toHaveLength(1);
    expect(layout.workspaces.constructor.windows).toHaveLength(1);
  });

  it('replaces an existing layout with force', () => {
    layoutExists.mockReturnValue(true);
    writeLayout.mockReturnValue('/layouts/trabalho.json');
    getWindows.mockReturnValue([{ get_workspace: () => ({}) }]);
    capturedWindowDetails.mockReturnValue({
      command: 'gnome-terminal',
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Terminal',
      wmClass: 'org.gnome.Terminal',
    });

    expect(captureLayout('trabalho', false, true)).toEqual({
      ok: true,
      errors: [],
      messages: ['Wrote /layouts/trabalho.json'],
    });
    expect(writeLayout).toHaveBeenCalledWith('trabalho', {
      $schema: 'file:///schema/workspace-layout.schema.json',
      name: 'trabalho',
      workspaces: {
        'Workspace 1': {
          windows: [
            {
              command: 'gnome-terminal',
              label: 'Terminal',
              match: { wmClass: 'org.gnome.Terminal' },
              monitor: 0,
              position: 'full',
              title: 'Terminal',
            },
          ],
        },
      },
    });
  });

  it('preserves an existing layout when a forced capture is incomplete', () => {
    layoutExists.mockReturnValue(true);
    getWindows.mockReturnValue([{}]);
    capturedWindowDetails.mockReturnValue({
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Unidentified window',
    });

    expect(captureLayout('trabalho', false, true)).toEqual({
      ok: false,
      errors: ['Skipped window without app id or command: Unidentified window'],
      messages: [],
    });
    expect(writeLayout).not.toHaveBeenCalled();
  });

  it('writes a new layout after skipping an invalid window', () => {
    layoutExists.mockReturnValue(false);
    writeLayout.mockReturnValue('/layouts/trabalho.json');
    getWindows.mockReturnValue([
      { get_workspace: () => ({}) },
      { get_workspace: () => ({}) },
    ]);
    capturedWindowDetails
      .mockReturnValueOnce({
        command: 'gnome-terminal',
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

    expect(captureLayout('trabalho', false, false)).toEqual({
      ok: false,
      errors: ['Skipped window without app id or command: Unidentified window'],
      messages: ['Wrote /layouts/trabalho.json'],
    });
    expect(writeLayout).toHaveBeenCalledTimes(1);
  });

  it('does not write a new layout when every window is invalid', () => {
    layoutExists.mockReturnValue(false);
    getWindows.mockReturnValue([{}]);
    capturedWindowDetails.mockReturnValue({
      monitorIndex: 0,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      title: 'Unidentified window',
    });

    expect(captureLayout('trabalho', false, false)).toEqual({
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
