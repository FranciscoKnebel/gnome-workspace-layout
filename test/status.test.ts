import { expect, it } from 'vitest';
import { validateStatus } from '../src/shared/status.js';

it('allows monitors above or to the left of the primary display', () => {
  expect(
    validateStatus({
      monitors: [{ index: 0, x: -1920, y: -100, width: 1920, height: 1080 }],
      workspaces: [{ index: 0, name: 'Work', active: true }],
      activeWorkspaceIndex: 0,
      layoutsDir: '/layouts',
      schemaPath: '/schema',
    }),
  ).toEqual([]);
});
