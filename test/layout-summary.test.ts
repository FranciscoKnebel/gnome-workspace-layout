import { describe, expect, it } from 'vitest';
import type { LayoutFile } from '../src/shared/layout.js';
import { remapLayoutWorkspaces } from '../src/shared/layout-transform.js';
import {
  summarizeLayout,
  validateLayoutSummary,
} from '../src/shared/layout-summary.js';
import {
  isOverviewResponse,
  overviewResult,
} from '../src/shared/dbus-responses.js';

const environment = {
  workspaces: ['Dev', 'Chat'],
  monitors: [0, 1],
};

describe('summarizeLayout', () => {
  it('keeps truncated invalid files visible without scanning entries again', () => {
    const windows = Array(32).fill(null);
    Object.defineProperty(windows, 30, {
      get() {
        throw new Error('summary scanned the invalid list');
      },
    });
    const summary = summarizeLayout(
      { name: 'Broken', workspaces: { Dev: { windows } } },
      environment,
      { name: 'Broken', revision: 'old' },
    );
    expect(summary).toMatchObject({
      name: 'Broken',
      valid: false,
      revision: 'old',
      windowCount: 0,
      workspaces: [],
    });
    expect(summary.errors.at(-1)).toContain('truncated');
  });

  it('counts windows, workspaces, sticky windows, and available targets', () => {
    const summary = summarizeLayout(
      {
        name: 'trabalho',
        workspaces: {
          Dev: {
            windows: [
              { command: 'editor', monitor: 0, position: 'left' },
              { command: 'terminal', monitor: 1, position: 'right' },
            ],
          },
          Chat: {
            windows: [{ command: 'chat', monitor: 0, position: 'full' }],
          },
        },
        sticky: [{ command: 'music', monitor: 1, position: 'bottom' }],
      },
      environment,
      { name: 'trabalho', path: '/layouts/trabalho.json', modifiedAt: 123 },
    );

    expect(summary).toMatchObject({
      name: 'trabalho',
      path: '/layouts/trabalho.json',
      windowCount: 4,
      workspaceCount: 2,
      stickyCount: 1,
      workspaces: ['Dev', 'Chat'],
      monitors: [0, 1],
      valid: true,
      errors: [],
      missingWorkspaces: [],
      missingMonitors: [],
      modifiedAt: 123,
    });
  });

  it('resolves a legacy workspace name just like apply', () => {
    const summary = summarizeLayout(
      {
        name: 'old',
        workspaces: {
          'Workspace 2': {
            windows: [{ command: 'chat', monitor: 0, position: 'full' }],
          },
        },
      },
      environment,
    );
    expect(summary.missingWorkspaces).toEqual([]);
  });

  it('reports missing workspaces and monitors without dropping the layout', () => {
    const summary = summarizeLayout(
      {
        name: 'antigo',
        workspaces: {
          'Old team': {
            windows: [{ command: 'editor', monitor: 2, position: 'left' }],
          },
          Dev: {
            windows: [{ command: 'terminal', monitor: 0, position: 'right' }],
          },
        },
      },
      environment,
    );

    expect(summary.valid).toBe(true);
    expect(summary.missingWorkspaces).toEqual(['Old team']);
    expect(summary.missingMonitors).toEqual([2]);
  });

  it('resolves legacy workspace keys exactly as apply does', () => {
    const summary = summarizeLayout(
      {
        name: 'old',
        workspaces: {
          'Workspace 2': { windows: [] },
          'Workspace 3': { windows: [] },
        },
      },
      environment,
    );
    expect(summary.missingWorkspaces).toEqual(['Workspace 3']);
  });

  it('rejects files that would redirect edits to another layout', () => {
    const summary = summarizeLayout(
      { name: 'B', workspaces: { Dev: { windows: [] } } },
      environment,
      { name: 'A', path: '/layouts/A.json' },
    );
    expect(summary.name).toBe('A');
    expect(summary.valid).toBe(false);
    expect(summary.errors).toEqual(['Layout name must match the file name: A']);
  });

  it('reports invalid workspace text without sending lossy names to native widgets', () => {
    const summary = summarizeLayout(
      {
        name: 'bad',
        workspaces: {
          Dev: { windows: [] },
          ['\ud800']: { windows: [] },
          ['A\0B']: { windows: [] },
        },
      },
      environment,
    );
    expect(summary.valid).toBe(false);
    expect(summary.errors.join(' ')).toContain('unpaired surrogates');
    expect(summary.workspaces).toEqual(['Dev']);
    expect(summary.missingWorkspaces).toEqual([]);
  });

  it('keeps invalid layouts visible with validation errors', () => {
    const summary = summarizeLayout(
      {
        name: '../escape',
        workspaces: {},
      },
      environment,
      { name: 'escape' },
    );

    expect(summary.valid).toBe(false);
    expect(summary.name).toBe('escape');
    expect(summary.errors).toContain(
      'name must not contain path separators or control characters',
    );
    expect(summary.errors).toContain(
      'layout must define at least one workspace or sticky window',
    );
  });

  it('tolerates non-layout JSON', () => {
    const summary = summarizeLayout(null, environment, { name: 'broken' });

    expect(summary).toMatchObject({
      name: 'broken',
      windowCount: 0,
      workspaceCount: 0,
      stickyCount: 0,
      workspaces: [],
      monitors: [],
      valid: false,
      missingWorkspaces: [],
      missingMonitors: [],
      modifiedAt: null,
    });
  });

  it('ignores malformed windows when building monitor requirements', () => {
    const summary = summarizeLayout(
      {
        name: 'broken',
        workspaces: {
          Dev: {
            windows: [
              { command: 'editor', monitor: 'zero', position: 'left' },
              { command: 'terminal', monitor: 1.5, position: 'right' },
              { command: 'chat', monitor: 1, position: 'full' },
            ],
          },
        },
        sticky: [{ monitor: 4, command: 'music', position: 'bottom' }],
      },
      environment,
    );

    expect(summary.monitors).toEqual([1, 4]);
    expect(summary.missingMonitors).toEqual([4]);
  });
});

describe('remapLayoutWorkspaces', () => {
  const asMapping = (entries: Record<string, string>): Map<string, string> =>
    new Map(Object.entries(entries));

  const layout: LayoutFile = {
    $schema: 'https://example.com/schema.json',
    name: 'trabalho',
    workspaces: {
      'Workspace 2': {
        windows: [{ command: 'editor', monitor: 0, position: 'left' }],
      },
      'Workspace 3': {
        windows: [{ command: 'chat', monitor: 1, position: 'right' }],
      },
      Dev: {
        windows: [{ command: 'terminal', monitor: 0, position: 'bottom' }],
      },
    },
    sticky: [{ command: 'music', monitor: 1, position: 'full' }],
  };

  it('renames missing workspaces and keeps other workspaces untouched', () => {
    const remapped = remapLayoutWorkspaces(
      layout,
      asMapping({
        'Workspace 2': 'Dawntech',
        'Workspace 3': 'G&G',
      }),
    );

    expect(remapped).toEqual({
      $schema: 'https://example.com/schema.json',
      name: 'trabalho',
      workspaces: {
        Dawntech: {
          windows: [{ command: 'editor', monitor: 0, position: 'left' }],
        },
        'G&G': {
          windows: [{ command: 'chat', monitor: 1, position: 'right' }],
        },
        Dev: {
          windows: [{ command: 'terminal', monitor: 0, position: 'bottom' }],
        },
      },
      sticky: [{ command: 'music', monitor: 1, position: 'full' }],
    });
  });

  it('merges windows when two sources map to the same workspace', () => {
    const remapped = remapLayoutWorkspaces(
      layout,
      asMapping({
        'Workspace 2': 'Principal',
        Dev: 'Principal',
      }),
    );

    expect(remapped.workspaces.Principal.windows).toEqual([
      { command: 'editor', monitor: 0, position: 'left' },
      { command: 'terminal', monitor: 0, position: 'bottom' },
    ]);
  });

  it('does not mutate the original layout', () => {
    const snapshot = structuredClone(layout);

    remapLayoutWorkspaces(layout, asMapping({ 'Workspace 2': 'Dawntech' }));

    expect(layout).toEqual(snapshot);
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'keeps an unmapped workspace named %s unchanged',
    (name) => {
      const source: LayoutFile = {
        name: 'trabalho',
        workspaces: {
          [name]: {
            windows: [{ command: 'editor', monitor: 0, position: 'left' }],
          },
        },
      };

      const remapped = remapLayoutWorkspaces(source, new Map());

      expect(Object.hasOwn(remapped.workspaces, name)).toBe(true);
      expect(Object.keys(remapped.workspaces)).toEqual([name]);
      expect(remapped.workspaces[name].windows).toEqual(
        source.workspaces[name].windows,
      );
      expect(Object.hasOwn(Object.prototype, 'windows')).toBe(false);
    },
  );

  it.each(['constructor', '__proto__', 'toString'])(
    'remaps a workspace to a target named %s',
    (name) => {
      const remapped = remapLayoutWorkspaces(layout, asMapping({ Dev: name }));

      expect(Object.hasOwn(remapped.workspaces, name)).toBe(true);
      expect(Object.keys(remapped.workspaces)).toEqual([
        'Workspace 2',
        'Workspace 3',
        name,
      ]);
      expect(remapped.workspaces[name].windows).toEqual([
        { command: 'terminal', monitor: 0, position: 'bottom' },
      ]);
      expect(Object.hasOwn(Object.prototype, 'windows')).toBe(false);
    },
  );

  it('merges prototype-like source names into one target', () => {
    const source = JSON.parse(
      JSON.stringify({
        name: 'trabalho',
        workspaces: {
          ['constructor']: {
            windows: [{ command: 'editor', monitor: 0, position: 'left' }],
          },
          ['__proto__']: {
            windows: [{ command: 'chat', monitor: 1, position: 'right' }],
          },
        },
      }),
    ) as LayoutFile;

    const remapped = remapLayoutWorkspaces(
      source,
      asMapping({
        ['constructor']: 'Principal',
        ['__proto__']: 'Principal',
      }),
    );

    expect(Object.keys(remapped.workspaces)).toEqual(['Principal']);
    expect(remapped.workspaces.Principal.windows).toEqual([
      { command: 'editor', monitor: 0, position: 'left' },
      { command: 'chat', monitor: 1, position: 'right' },
    ]);
    expect(Object.hasOwn(Object.prototype, 'windows')).toBe(false);
  });
});

describe('validateLayoutSummary', () => {
  const summary = summarizeLayout(
    {
      name: 'trabalho',
      workspaces: {
        Dev: {
          windows: [{ command: 'editor', monitor: 0, position: 'left' }],
        },
      },
    },
    environment,
    { name: 'trabalho', modifiedAt: 1700000000 },
  );

  it('accepts a generated summary', () => {
    expect(validateLayoutSummary(summary)).toEqual([]);
  });

  it('rejects a malformed modification time', () => {
    expect(
      validateLayoutSummary({ ...summary, modifiedAt: 'yesterday' }),
    ).toContain('layout summary.modifiedAt must be a number or null');
  });

  it('rejects a summary with the wrong workspace types', () => {
    expect(validateLayoutSummary({ ...summary, workspaces: [1, 2] })).toContain(
      'layout summary.workspaces must contain strings',
    );
  });
});

describe('isOverviewResponse', () => {
  it('rejects an overview with an invalid summary', () => {
    expect(
      isOverviewResponse({
        ok: true,
        errors: [],
        messages: [],
        kind: 'GetOverview',
        status: null,
        layouts: [{ name: 1 }],
      }),
    ).toBe(false);
  });
});

describe('isOverviewResponse round trip', () => {
  it('accepts a generated overview', () => {
    const summary = summarizeLayout(
      {
        name: 'trabalho',
        workspaces: {
          Dev: {
            windows: [{ command: 'editor', monitor: 0, position: 'left' }],
          },
        },
      },
      environment,
      { name: 'trabalho', modifiedAt: 1700000000 },
    );
    const response = overviewResult(
      {
        monitors: [{ index: 0, x: 0, y: 0, width: 1920, height: 1080 }],
        workspaces: [{ index: 0, name: 'Dev', active: true }],
        activeWorkspaceIndex: 0,
        layoutsDir: '/layouts',
        schemaPath: '/schema.json',
      },
      [summary],
    );

    expect(isOverviewResponse(response)).toBe(true);
  });
});
