import { describe, expect, it } from 'vitest';
import {
  legacyWorkspaceName,
  workspaceMatchesName,
} from '../src/shared/workspace-names.js';

describe('workspace names', () => {
  it('builds the English fallback name used by older layouts', () => {
    expect(legacyWorkspaceName(0)).toBe('Workspace 1');
    expect(legacyWorkspaceName(3)).toBe('Workspace 4');
  });

  it('matches the configured GNOME workspace name', () => {
    expect(workspaceMatchesName('Dawntech', 1, 'Dawntech')).toBe(true);
  });

  it('keeps accepting legacy fallback names', () => {
    expect(workspaceMatchesName('Dawntech', 1, 'Workspace 2')).toBe(true);
  });

  it('rejects unrelated workspace names', () => {
    expect(workspaceMatchesName('Dawntech', 1, 'Principal')).toBe(false);
  });
});
