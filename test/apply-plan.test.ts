import { describe, expect, it } from 'vitest';
import { planApplication } from '../src/shared/apply-plan.js';
import type { LayoutWindow } from '../src/shared/layout.js';

describe('application plan', () => {
  const window: LayoutWindow = {
    command: 'editor',
    monitor: 0,
    position: 'left',
  };
  it('keeps the original order, resolves aliases once, and handles sticky windows last', () => {
    const unavailable = { ...window, monitor: 2 };
    const plan = planApplication(
      {
        name: 'Example',
        workspaces: {
          'Workspace 1': { windows: [window, unavailable] },
          Missing: { windows: [window] },
          Code: { windows: [window] },
        },
        sticky: [unavailable, window],
      },
      { workspaces: ['Code', 'Workspace 1'], monitors: [0] },
    );
    expect(plan).toEqual([
      {
        kind: 'workspace',
        workspaceName: 'Workspace 1',
        workspaceIndex: 1,
        window,
      },
      { kind: 'skip', error: 'Monitor 2 not found for editor' },
      { kind: 'skip', error: 'Workspace not found: Missing' },
      { kind: 'workspace', workspaceName: 'Code', workspaceIndex: 0, window },
      { kind: 'skip', error: 'Monitor 2 not found for editor' },
      { kind: 'sticky', window },
    ]);
  });

  it('reports a missing workspace only once and keeps full names for matching', () => {
    const prefix = 'W'.repeat(8192);
    const missing = prefix + ' missing';
    const available = prefix + ' available';
    const plan = planApplication(
      {
        name: 'Example',
        workspaces: {
          [missing]: {
            windows: Array.from({ length: 2050 }, () => ({ ...window })),
          },
          [available]: { windows: [window] },
        },
        sticky: [window],
      },
      { workspaces: [available], monitors: [0] },
    );
    expect(plan).toHaveLength(3);
    expect(plan[0]).toMatchObject({
      kind: 'skip',
      error: expect.stringContaining('2050 windows skipped'),
    });
    expect(JSON.stringify(plan[0]).length).toBeLessThan(256);
    expect(plan[1]).toEqual({
      kind: 'workspace',
      workspaceName: available,
      workspaceIndex: 0,
      window,
    });
    expect(plan[2]).toEqual({ kind: 'sticky', window });
  });

  it('leaves ambiguous targets out of the launch list', () => {
    const layout = {
      name: 'Example',
      workspaces: { Code: { windows: [window] } },
    };
    expect(
      planApplication(layout, { workspaces: ['Code', 'Code'], monitors: [0] }),
    ).toEqual([{ kind: 'skip', error: 'Workspace not found: Code' }]);
  });
});
