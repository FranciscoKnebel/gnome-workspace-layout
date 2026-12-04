import { describe, expect, it } from 'vitest';
import {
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

  it('reports duplicate configured workspace names once', () => {
    expect(duplicateWorkspaceNames(['Work', 'Games', 'Work', 'Games'])).toEqual(
      ['Work', 'Games'],
    );
  });
});
