import { describe, expect, it } from 'vitest';
import {
  assertRemapWorkspaces,
  duplicateWorkspaceNames,
  findWorkspaceIndex,
  legacyWorkspaceName,
} from '../src/shared/workspace-names.js';

describe('workspace names', () => {
  it('builds the English fallback name used by older layouts', () => {
    expect(legacyWorkspaceName(0)).toBe('Workspace 1');
    expect(legacyWorkspaceName(3)).toBe('Workspace 4');
  });

  it('matches configured GNOME workspace names', () => {
    expect(
      findWorkspaceIndex(['Principal', 'Dawntech', 'G&G'], 'Dawntech'),
    ).toBe(1);
  });

  it('keeps accepting legacy fallback names', () => {
    expect(
      findWorkspaceIndex(['Principal', 'Dawntech', 'G&G'], 'Workspace 2'),
    ).toBe(1);
  });

  it('prefers configured names over earlier legacy aliases', () => {
    expect(findWorkspaceIndex(['Work', 'Workspace 1'], 'Workspace 1')).toBe(1);
  });

  it('rejects unrelated workspace names', () => {
    expect(findWorkspaceIndex(['Principal', 'Dawntech'], 'Games')).toBeNull();
  });

  it('does not pick the first of multiple equally named workspaces', () => {
    expect(findWorkspaceIndex(['Dev', 'Dev'], 'Dev')).toBeNull();
    expect(
      findWorkspaceIndex(['Workspace 1', 'Workspace 1'], 'Workspace 1'),
    ).toBeNull();
  });

  it('reports duplicate configured workspace names once', () => {
    expect(duplicateWorkspaceNames(['Work', 'Games', 'Work', 'Games'])).toEqual(
      ['Work', 'Games'],
    );
  });
});

describe('remap workspace snapshot', () => {
  const expected = ['Dev', 'Web'];

  it('allows the same unique destinations', () => {
    expect(() => assertRemapWorkspaces(expected, [...expected])).not.toThrow();
  });
  it('rejects a destination that became ambiguous after opening the dialog', () => {
    expect(() => assertRemapWorkspaces(expected, ['Dev', 'Dev'])).toThrow(
      'Duplicate workspace names: Dev',
    );
  });
  it.each([['Web'], ['Web', 'Dev'], ['Docs', 'Web'], ['Dev', 'Web', 'Mail']])(
    'rejects a changed workspace list beginning with %s',
    (...current) => {
      expect(() => assertRemapWorkspaces(expected, current)).toThrow(
        'Reopen Remap',
      );
    },
  );
});
